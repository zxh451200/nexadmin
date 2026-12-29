package ctl

import (
	"bytes"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"nexadmin/core/config"
)

func freeLocalPort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	return port
}

func writeTestScript(t *testing.T, body string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "child.sh")
	if err := os.WriteFile(p, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func testCtl(t *testing.T, script string) *Ctl {
	t.Helper()
	t.Chdir(t.TempDir())
	cfg := &config.Config{}
	cfg.DataDir = "data"
	cfg.Server.Port = freeLocalPort(t)
	c := New(cfg, script, &bytes.Buffer{})
	c.waitTimeout = 2 * time.Second
	return c
}

// 子进程启动后立刻退出：waitUntil 读走退出结果后，Start 的错误收尾不能再等第二次导致死锁。
func TestStartFastExitDoesNotDeadlock(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("依赖 sh 脚本")
	}
	c := testCtl(t, writeTestScript(t, "exit 7"))
	errCh := make(chan error, 1)
	go func() { errCh <- c.Start() }()
	select {
	case err := <-errCh:
		if err == nil || !strings.Contains(err.Error(), "进程已退出") {
			t.Fatalf("期望“进程已退出”错误，得到 %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("Start 在子进程快速退出后阻塞（dead 结果被重复等待）")
	}
	if _, err := os.Stat(c.pidPath()); !os.IsNotExist(err) {
		t.Errorf("启动失败后应清理 pid 文件，stat err=%v", err)
	}
}

// 超时后仍在运行：必须杀掉进程并回收，不能阻塞等待子进程自行退出。
func TestStartTimeoutKillsChild(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("依赖 sh 脚本")
	}
	c := testCtl(t, writeTestScript(t, "exec sleep 30"))
	c.waitTimeout = 150 * time.Millisecond
	start := time.Now()
	err := c.Start()
	if err == nil || !strings.Contains(err.Error(), "超时") {
		t.Fatalf("期望启动超时错误，得到 %v", err)
	}
	if elapsed := time.Since(start); elapsed > 3*time.Second {
		t.Fatalf("超时后 Start 仍阻塞了 %v", elapsed)
	}
	if _, err := os.Stat(c.pidPath()); !os.IsNotExist(err) {
		t.Errorf("启动超时后应清理 pid 文件，stat err=%v", err)
	}
}
