package ctl

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"nexadmin/core/config"
)

// Ctl 是 start / stop / restart / status 的执行者。
type Ctl struct {
	Cfg *config.Config
	Exe string    // start 用哪个二进制拉起后台进程（通常是 os.Executable()）
	Out io.Writer // 给用户看的输出

	client      *http.Client
	waitTimeout time.Duration // 仅测试缩短等待；零值 = 默认 20 秒
}

// New 创建 Ctl。
func New(cfg *config.Config, exe string, out io.Writer) *Ctl {
	return &Ctl{
		Cfg: cfg, Exe: exe, Out: out,
		// 只访问本机回环，不走系统代理。
		client: &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{Proxy: nil}},
	}
}

func (c *Ctl) pidPath() string { return PidPath(c.Cfg.DataDir) }

// ConsoleLog 是后台进程的控制台输出（含未初始化时的向导地址与令牌），权限 0600。
func (c *Ctl) ConsoleLog() string { return filepath.Join("logs", "nexadmin.out") }

// State 是服务当前状态。
type State struct {
	Running     bool
	Initialized bool
	Port        int
	Pid         *PidFile // 没有 pid 文件时为 nil（例如前台运行）
}

// State 通过本机 /api/v1/system/status 判断是否在运行、是否已初始化；pid 文件只提供 pid 和端口。
func (c *Ctl) State() State {
	st := State{Port: c.Cfg.Server.Port}
	if p, err := ReadPid(c.pidPath()); err == nil {
		st.Pid, st.Port = &p, p.Port
	}
	st.Running, st.Initialized = c.probe(st.Port)
	return st
}

func (c *Ctl) base(port int) string { return fmt.Sprintf("http://127.0.0.1:%d", port) }

func (c *Ctl) probe(port int) (running, initialized bool) {
	resp, err := c.client.Get(c.base(port) + "/api/v1/system/status")
	if err != nil {
		return false, false
	}
	defer resp.Body.Close()
	var body struct {
		Data struct {
			Initialized bool `json:"initialized"`
		} `json:"data"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(resp.Body).Decode(&body) != nil {
		return false, false
	}
	return true, body.Data.Initialized
}

func (c *Ctl) waitLimit() time.Duration {
	if c.waitTimeout > 0 {
		return c.waitTimeout
	}
	return 20 * time.Second
}

// childProcess 把 cmd.Wait 的退出结果保存在 proc.err 并关闭 done，等待方可以重复查询退出状态，
// 不会像单向通道那样被读走一次后其它分支再读就永久阻塞。
type childProcess struct {
	done chan struct{}
	err  error
}

func startChild(cmd *exec.Cmd) *childProcess {
	p := &childProcess{done: make(chan struct{})}
	go func() {
		p.err = cmd.Wait()
		close(p.done)
	}()
	return p
}

func (p *childProcess) exited() bool {
	select {
	case <-p.done:
		return true
	default:
		return false
	}
}

func (p *childProcess) wait() error {
	<-p.done
	return p.err
}

func (c *Ctl) waitUntil(timeout time.Duration, port int, wantUp bool, proc *childProcess) error {
	deadline := time.Now().Add(timeout)
	var exited <-chan struct{}
	if proc != nil {
		exited = proc.done
	}
	for time.Now().Before(deadline) {
		if up, _ := c.probe(port); up == wantUp {
			return nil
		}
		select {
		case <-exited:
			if wantUp {
				return fmt.Errorf("进程已退出（%v），详见 %s", proc.err, c.ConsoleLog())
			}
		case <-time.After(200 * time.Millisecond):
		}
	}
	return fmt.Errorf("等待 %s 超时", map[bool]string{true: "服务启动", false: "服务退出"}[wantUp])
}

// Start 后台启动：写 pid 文件（含关停令牌），日志进 logs/。已在运行则什么都不做。
func (c *Ctl) Start() error {
	if st := c.State(); st.Running {
		fmt.Fprintf(c.Out, "已在运行（端口 %d）\n", st.Port)
		return nil
	}
	if err := os.MkdirAll("logs", 0o755); err != nil {
		return err
	}
	logf, err := os.OpenFile(c.ConsoleLog(), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer logf.Close()

	token := NewToken()
	cmd := exec.Command(c.Exe)
	cmd.Env = append(os.Environ(), TokenEnv+"="+token)
	cmd.Stdout, cmd.Stderr = logf, logf
	detach(cmd)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动失败: %w", err)
	}
	port := c.Cfg.Server.Port
	if err := WritePid(c.pidPath(), PidFile{PID: cmd.Process.Pid, Port: port, Token: token, Started: time.Now()}); err != nil {
		_ = cmd.Process.Kill()
		return err
	}
	proc := startChild(cmd)
	if err := c.waitUntil(c.waitLimit(), port, true, proc); err != nil {
		if !proc.exited() {
			_ = cmd.Process.Kill()
			_ = proc.wait()
		}
		_ = os.Remove(c.pidPath())
		return err
	}
	fmt.Fprintf(c.Out, "已启动（pid %d，端口 %d），日志: logs/\n", cmd.Process.Pid, port)
	if st := c.State(); !st.Initialized {
		fmt.Fprintf(c.Out, "系统尚未初始化\n  向导地址:   http://localhost:%d/admin/setup\n  初始化令牌: %s\n", port, SetupToken(c.ConsoleLog()))
	}
	return nil
}

// Stop 通过回环地址上带令牌的关停接口优雅退出，不依赖信号（Windows 与 Linux 一致）。
func (c *Ctl) Stop() error {
	p, err := ReadPid(c.pidPath())
	if err != nil {
		if up, _ := c.probe(c.Cfg.Server.Port); up {
			return fmt.Errorf("服务在运行，但不是由 start 启动的（没有 pid 文件），请到它所在的终端按 Ctrl+C 停止")
		}
		fmt.Fprintln(c.Out, "未运行")
		return nil
	}
	if up, _ := c.probe(p.Port); !up {
		_ = os.Remove(c.pidPath())
		fmt.Fprintln(c.Out, "未运行（已清理过期的 pid 文件）")
		return nil
	}
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, c.base(p.Port)+ShutdownPath, nil)
	req.Header.Set(ShutdownHeader, p.Token)
	resp, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("调用关停接口失败: %w", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		// 404 = 端口上的进程没注册关停路由（前台直跑没令牌，或旧版二进制）——
		// pid 文件是上一代托管进程的过期身份，按真实形态提示，不能说成「令牌不符」。
		return fmt.Errorf("端口 %d 上的进程没有关停接口：它不是 start 托管的（前台直跑或旧版二进制），pid 文件已过期；请到它的终端按 Ctrl+C，或按 PID 结束后再试", p.Port)
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("关停被拒绝（HTTP %d），pid 文件里的令牌与运行中的进程不符", resp.StatusCode)
	}
	if err := c.waitUntil(c.waitLimit(), p.Port, false, nil); err != nil {
		return err
	}
	_ = os.Remove(c.pidPath())
	fmt.Fprintf(c.Out, "已停止（pid %d）\n", p.PID)
	return nil
}

// Restart = Stop + Start。
func (c *Ctl) Restart() error {
	if err := c.Stop(); err != nil {
		return err
	}
	return c.Start()
}

// ScheduleRestart 由独立进程执行重启，避免关停宿主时一并终止重启任务。
func (c *Ctl) ScheduleRestart() error { return c.scheduleRestart(exec.Command) }

func (c *Ctl) CheckRestart() error {
	p, err := ReadPid(c.pidPath())
	if err != nil {
		return fmt.Errorf("当前服务不是由 start 托管，请手动重启: %w", err)
	}
	if p.PID != os.Getpid() || p.Port != c.Cfg.Server.Port || !TokenOK(p.Token, os.Getenv(TokenEnv)) {
		return fmt.Errorf("pid 文件与当前服务身份不一致，拒绝自动重启")
	}
	return nil
}

func (c *Ctl) scheduleRestart(command func(string, ...string) *exec.Cmd) error {
	if err := c.CheckRestart(); err != nil {
		return err
	}
	if err := os.MkdirAll("logs", 0o755); err != nil {
		return err
	}
	logPath := filepath.Join("logs", "nexadmin-restart.out")
	logf, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer logf.Close()
	cmd := command(c.Exe, "restart")
	cmd.Stdout, cmd.Stderr = logf, logf
	detach(cmd)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动重启进程失败: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	fmt.Fprintf(c.Out, "已交给独立进程重启；启动结果见 %s\n", logPath)
	return nil
}

// Status 打印运行状态、pid、监听地址、是否已初始化。
func (c *Ctl) Status() error {
	st := c.State()
	if !st.Running {
		fmt.Fprintln(c.Out, "状态:     已停止")
		return nil
	}
	pid := "未知（非 start 启动）"
	if st.Pid != nil {
		pid = fmt.Sprint(st.Pid.PID)
	}
	fmt.Fprintf(c.Out, "状态:     运行中\npid:      %s\n监听地址: :%d（http://127.0.0.1:%d）\n已初始化: %s\n", pid, st.Port, st.Port, map[bool]string{true: "是", false: "否"}[st.Initialized])
	return nil
}

// SetupToken 从控制台输出文件里取最近一次打印的初始化令牌；读不到返回提示文字。
func SetupToken(consoleLog string) string {
	f, err := os.Open(consoleLog)
	if err != nil {
		return "(读不到 " + consoleLog + ")"
	}
	defer f.Close()
	if fi, err := f.Stat(); err == nil && fi.Size() > 64<<10 {
		_, _ = f.Seek(fi.Size()-64<<10, io.SeekStart) // 令牌在最近的启动横幅里，只看文件末尾
	}
	token := ""
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if _, v, ok := strings.Cut(sc.Text(), "初始化令牌:"); ok {
			token = strings.TrimSpace(v)
		}
	}
	if token == "" {
		return "(控制台输出里没有找到，见 " + consoleLog + ")"
	}
	return token
}
