package ctl

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"nexadmin/core/config"
)

// fakeLook 模拟本机装了哪些命令行工具。
func fakeLook(have ...string) LookPath {
	return func(name string) (string, error) {
		if slices.Contains(have, name) {
			return "/usr/bin/" + name, nil
		}
		return "", errors.New("not found")
	}
}

type fakeState struct{ st State }

func (f fakeState) State() State { return f.st }

func TestValidateConn(t *testing.T) {
	ok := config.Database{Type: "mysql", Host: "db.local", Port: 3306, User: "nex_admin", Name: "my.db"}
	if err := ValidateConn(ok); err != nil {
		t.Fatalf("合法连接参数被拒: %v", err)
	}
	for _, host := range []string{"127.0.0.1", "::1", "db%2Finstance", "a+b-c.example"} {
		c := ok
		c.Host = host
		if err := ValidateConn(c); err != nil {
			t.Errorf("host %q 应通过: %v", host, err)
		}
	}

	// 这三个值会被拼进 mysqldump / pg_dump 的命令行：不能被当成选项，也不能夹带 shell 语法
	injection := []struct{ name, host, user, db string }{
		{"host 以横线开头", "-h=evil", "u", "d"},
		{"user 以横线开头", "db", "--password=x", "d"},
		{"库名以横线开头", "db", "u", "-e"},
		{"host 带空格", "db local", "u", "d"},
		{"host 带分号", "db;rm -rf", "u", "d"},
		{"host 带反引号", "db`id`", "u", "d"},
		{"host 带命令替换", "$(id)", "u", "d"},
		{"host 带路径分隔符", "a/b", "u", "d"},
		{"host 为空", "", "u", "d"},
		{"host 超长", strings.Repeat("a", 129), "u", "d"},
	}
	for _, c := range injection {
		bad := ok
		bad.Host, bad.User, bad.Name = c.host, c.user, c.db
		if err := ValidateConn(bad); err == nil {
			t.Errorf("%s: 应拒绝", c.name)
		}
	}
	for _, port := range []int{0, -1, 65536} {
		bad := ok
		bad.Port = port
		if err := ValidateConn(bad); err == nil {
			t.Errorf("port %d 应拒绝", port)
		}
	}
}

func TestEngine(t *testing.T) {
	for in, want := range map[string]string{"mariadb": "mariadb", "postgres": "postgres", "postgresql": "postgres", "mysql": "mysql"} {
		if got := Engine(config.Database{Type: in}); got != want {
			t.Errorf("Engine(%q) = %q，想要 %q", in, got, want)
		}
	}
}

// 备份/恢复靠拼命令行调用 mysqldump / pg_dump：参数顺序要和注入防护一起钉住，密码只能走环境变量。
func TestDumpAndRestoreTool(t *testing.T) {
	pg := config.Database{Type: "postgresql", Host: "db.local", Port: 5432, User: "nexadmin", Password: "pg-secret", Name: "app_db"}
	my := config.Database{Type: "mariadb", Host: "10.0.0.2", Port: 3306, User: "u", Password: "my-secret", Name: "app"}

	d, err := DumpTool(pg, fakeLook("pg_dump"))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"-h", "db.local", "-p", "5432", "-U", "nexadmin", "-w", "--clean", "--if-exists", "--no-owner", "app_db"}; !slices.Equal(d.Args, want) {
		t.Errorf("pg_dump 参数 = %v，想要 %v", d.Args, want)
	}
	if d.Name != "pg_dump" || d.Secret != "pg-secret" || !slices.Equal(d.Env, []string{"PGPASSWORD=pg-secret"}) {
		t.Errorf("pg_dump 工具 = %+v", d)
	}
	if strings.Contains(d.String(), "pg-secret") {
		t.Errorf("String() 用来写日志，不能带出密码: %s", d.String())
	}

	d, err = DumpTool(my, fakeLook("mariadb-dump")) // 本机没有 mysqldump 时退回 mariadb-dump
	if err != nil {
		t.Fatal(err)
	}
	if d.Name != "mariadb-dump" || !slices.Equal(d.Env, []string{"MYSQL_PWD=my-secret"}) || !slices.Contains(d.Args, "--single-transaction") || d.Args[len(d.Args)-1] != "app" {
		t.Errorf("mariadb-dump 工具 = %+v", d)
	}

	r, err := RestoreTool(pg, fakeLook("psql"))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"-h", "db.local", "-p", "5432", "-U", "nexadmin", "-w", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", "app_db"}; !slices.Equal(r.Args, want) {
		t.Errorf("psql 参数 = %v，想要 %v", r.Args, want)
	}
	r, err = RestoreTool(my, fakeLook("mariadb", "mysql"))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"-h", "10.0.0.2", "-P", "3306", "-u", "u", "--default-character-set=utf8mb4", "app"}; r.Name != "mysql" || !slices.Equal(r.Args, want) {
		t.Errorf("mysql 导入工具 = %+v", r)
	}

	// 本机没装工具：返回 *ToolMissingError，名字都列出来方便装
	for _, c := range []struct {
		name string
		call func() error
		want []string
	}{
		{"pg_dump", func() error { _, err := DumpTool(pg, fakeLook()); return err }, []string{"pg_dump"}},
		{"mysqldump", func() error { _, err := DumpTool(my, fakeLook()); return err }, []string{"mysqldump", "mariadb-dump"}},
		{"psql", func() error { _, err := RestoreTool(pg, fakeLook()); return err }, []string{"psql"}},
		{"mysql", func() error { _, err := RestoreTool(my, fakeLook()); return err }, []string{"mysql", "mariadb"}},
	} {
		err := c.call()
		var missing *ToolMissingError
		if !errors.As(err, &missing) || !slices.Equal(missing.Names, c.want) {
			t.Errorf("找不到 %s: 得到 %v", c.name, err)
			continue
		}
		for _, n := range c.want {
			if !strings.Contains(err.Error(), n) {
				t.Errorf("错误信息应提示安装 %s: %v", n, err)
			}
		}
	}

	// 连接参数不安全时直接拒绝，不去找工具
	called := false
	spy := LookPath(func(string) (string, error) { called = true; return "/usr/bin/x", nil })
	unsafe := config.Database{Type: "mysql", Host: "-evil", Port: 3306, User: "u", Password: "p", Name: "d"}
	if _, err := DumpTool(unsafe, spy); err == nil || called {
		t.Errorf("DumpTool 应拒绝带选项字符的主机名: err=%v, 查过工具=%v", err, called)
	}
	if _, err := RestoreTool(unsafe, spy); err == nil || called {
		t.Errorf("RestoreTool 应拒绝带选项字符的主机名: err=%v, 查过工具=%v", err, called)
	}
}

func TestToolSpecStringAndRedact(t *testing.T) {
	tool := ToolSpec{Name: "mysqldump", Args: []string{"-h", "db", "app"}, Env: []string{"MYSQL_PWD=hunter2"}, Secret: "hunter2"}
	if s := tool.String(); s != "mysqldump -h db app" {
		t.Errorf("String() = %q", s)
	}
	if got := tool.redact("  mysqldump: error: access denied for 'hunter2'  "); strings.Contains(got, "hunter2") || got != "mysqldump: error: access denied for '***'" {
		t.Errorf("redact = %q", got)
	}
	if got := (ToolSpec{}).redact("  plain  "); got != "plain" {
		t.Errorf("没有密码时只去两端空白，得到 %q", got)
	}

	// 工具的报错可能很长：只留前 max 字节，但写入方看到的长度不能变（否则工具以为写全了）
	var buf bytes.Buffer
	l := &limitedBuffer{b: &buf, max: 4}
	if n, err := l.Write([]byte("abcdef")); n != 6 || err != nil || buf.String() != "abcd" {
		t.Errorf("limitedBuffer: n=%d err=%v buf=%q", n, err, buf.String())
	}
	if n, _ := l.Write([]byte("gh")); n != 2 || buf.String() != "abcd" {
		t.Errorf("limitedBuffer 写满后还应报告真实长度: n=%d buf=%q", n, buf.String())
	}
	cw := &countWriter{}
	if n, _ := cw.Write([]byte("abc")); n != 3 || cw.n != 3 {
		t.Errorf("countWriter: n=%d count=%d", n, cw.n)
	}
}

// 备份页的文件名来自 URL 参数：这里挡住路径穿越和奇奇怪怪的名字。
func TestSafeBackupNameAndPath(t *testing.T) {
	for _, name := range []string{
		"nexadmin-mysql-v1.0.0-20260101-000000.sql.gz", "A.sql.gz", "a_b-1.2.sql.gz",
	} {
		if !SafeBackupName(name) {
			t.Errorf("%q 应是合法文件名", name)
		}
		if p, err := BackupPath("/var/backups", name); err != nil || p != filepath.Join("/var/backups", name) {
			t.Errorf("BackupPath(%q) = %q, %v", name, p, err)
		}
	}
	for _, name := range []string{
		"../x.sql.gz", "..\\x.sql.gz", "a/b.sql.gz", "a\\b.sql.gz", "/x.sql.gz",
		"x.sql.gz/..", "a..b.sql.gz", ".sql.gz", "_x.sql.gz", "-x.sql.gz",
		"x.sql", "x.gz", "x.sql.gz ", " x.sql.gz", "x.sql.gz:", strings.Repeat("a", 160) + ".sql.gz",
	} {
		if SafeBackupName(name) {
			t.Errorf("%q 应判为不合法", name)
		}
		if _, err := BackupPath("/var/backups", name); err == nil {
			t.Errorf("BackupPath(%q) 应报错", name)
		}
	}
}

func TestBackupFileNameStamp(t *testing.T) {
	for _, c := range []struct{ version, want string }{
		{"1.2.3", "nexadmin-mysql-v1.2.3-20260101-000000.sql.gz"},
		{"", "nexadmin-mysql-vdev-20260101-000000.sql.gz"},
		{"1..2", "nexadmin-mysql-v1.2-20260101-000000.sql.gz"},
		{"../../etc", "nexadmin-mysql-vetc-20260101-000000.sql.gz"},
		{"1.0.0-beta+build.7", "nexadmin-mysql-v1.0.0-beta-build.7-20260101-000000.sql.gz"},
	} {
		got := BackupFileNameStamp("mysql", c.version, "20260101-000000")
		if got != c.want {
			t.Errorf("BackupFileNameStamp(%q) = %q，想要 %q", c.version, got, c.want)
		}
		if !SafeBackupName(got) {
			t.Errorf("生成的文件名必须能被 SafeBackupName 接受: %q", got)
		}
	}
}

func TestSidecarAndSHA256(t *testing.T) {
	path := filepath.Join(t.TempDir(), "backup.sql.gz")
	if err := os.WriteFile(path, []byte("hello\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	const hello = "5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"
	sum, err := FileSHA256(path)
	if err != nil || sum != hello {
		t.Fatalf("FileSHA256 = %q, %v", sum, err)
	}

	if SidecarPath(path) != path+".sha256" {
		t.Errorf("SidecarPath = %q", SidecarPath(path))
	}
	if err := WriteSidecar(path, sum); err != nil {
		t.Fatal(err)
	}
	if got, err := ReadSidecar(path); err != nil || got != sum {
		t.Errorf("ReadSidecar = %q, %v", got, err)
	}
	if err := VerifySHA256(path, "  "+strings.ToUpper(sum)+"\n"); err != nil {
		t.Errorf("期望值大小写和两端空白不应影响校验: %v", err)
	}
	if err := VerifySHA256(path, strings.Repeat("0", 64)); err == nil {
		t.Error("校验和不一致应报错")
	}
	if _, err := ReadSidecar(path + ".missing"); err == nil {
		t.Error("旁路文件不存在应报错")
	}
	if err := os.WriteFile(SidecarPath(path), []byte("not-a-checksum\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadSidecar(path); err == nil {
		t.Error("旁路文件格式不对应报错")
	}
}

func TestPidFileAndTokens(t *testing.T) {
	path := PidPath(t.TempDir())
	if filepath.Base(path) != "nexadmin.pid" || filepath.Base(filepath.Dir(path)) != "run" {
		t.Errorf("PidPath = %q", path)
	}
	if _, err := ReadPid(path); !os.IsNotExist(err) {
		t.Fatalf("pid 文件不存在应返回 os.IsNotExist，得到 %v", err)
	}

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("{}"), 0o644); err != nil { // 已存在且权限过宽：写完要收紧
		t.Fatal(err)
	}
	want := PidFile{PID: 4242, Port: 8080, Token: "shutdown-token"}
	if err := WritePid(path, want); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Stat(path); err != nil || st.Mode().Perm() != 0o600 {
		t.Errorf("pid 文件里有关停令牌，权限应为 0600: %v, %v", st, err)
	}
	if got, err := ReadPid(path); err != nil || got.PID != 4242 || got.Port != 8080 || got.Token != "shutdown-token" {
		t.Errorf("ReadPid = %+v, %v", got, err)
	}
	if err := os.WriteFile(path, []byte("not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadPid(path); err == nil {
		t.Error("pid 文件损坏应报错")
	}

	// 关停接口靠这个比较令牌：没配置令牌一律不通过
	if TokenOK("", "") || TokenOK("want", "got") || TokenOK("want", "") {
		t.Error("TokenOK 对空令牌或不一致的令牌不应通过")
	}
	if !TokenOK("same", "same") {
		t.Error("TokenOK 对相同令牌应通过")
	}
	if a, b := NewToken(), NewToken(); len(a) != 32 || a == b {
		t.Errorf("NewToken 应是 128 位且每次不同: %q, %q", a, b)
	}

	for addr, want := range map[string]bool{
		"127.0.0.1:5000": true, "127.5.4.3:1": true, "[::1]:5000": true,
		"10.0.0.1:5000": false, "192.168.1.1:5000": false, "127.0.0.1": false, "localhost:5000": false, "": false,
	} {
		if got := IsLoopback(addr); got != want {
			t.Errorf("IsLoopback(%q) = %v", addr, got)
		}
	}
}

// 恢复整包备份时，目标路径和包内文件名都不能带出目录，也不能经过符号链接。
func TestCheckedPath(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir()) // macOS 的临时目录本身经过符号链接
	if err != nil {
		t.Fatal(err)
	}
	if got, err := checkedPath(base, false); err != nil || got != base {
		t.Fatalf("已存在的目录应通过: %q, %v", got, err)
	}
	if got, err := checkedPath(filepath.Join(base, "new"), true); err != nil || got != filepath.Join(base, "new") {
		t.Errorf("newDir=true 时最后一级可以不存在: %q, %v", got, err)
	}
	if _, err := checkedPath(base, true); err == nil {
		t.Error("newDir=true 时目标已存在应报错")
	}
	if _, err := checkedPath(filepath.Join(base, "missing", "child"), true); err == nil {
		t.Error("中间一级不存在应报错")
	}
	for _, p := range []string{"", "..", filepath.Join(base, "..", "elsewhere"), base + "/a/../b", base + `\..\b`} {
		if _, err := checkedPath(p, false); err == nil {
			t.Errorf("%q 含上级目录引用，应报错", p)
		}
	}

	real := filepath.Join(base, "real")
	if err := os.MkdirAll(real, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(base, "file.txt")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := checkedPath(filepath.Join(file, "child"), false); err == nil {
		t.Error("路径中间出现普通文件应报错")
	}
	if runtime.GOOS != "windows" {
		link := filepath.Join(base, "link")
		if err := os.Symlink(real, link); err != nil {
			t.Fatal(err)
		}
		for _, p := range []string{link, filepath.Join(link, "x")} {
			if _, err := checkedPath(p, false); err == nil || !strings.Contains(err.Error(), "symlink") {
				t.Errorf("%q 经过符号链接应报错，得到 %v", p, err)
			}
		}
	}
}

func TestRegularBundleFile(t *testing.T) {
	dir := t.TempDir()
	put := func(name string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	good := []string{"manifest.json", "nexadmin-mysql-v1-x.sql.gz", "nexadmin-mysql-v1-x.sql.gz.sha256"}
	for _, name := range good {
		put(name)
	}
	for _, name := range good {
		if p, err := regularBundleFile(dir, name); err != nil || p != filepath.Join(dir, name) {
			t.Errorf("%s: 得到 %q, %v", name, p, err)
		}
	}
	if err := os.MkdirAll(filepath.Join(dir, "dir.sql.gz"), 0o755); err != nil {
		t.Fatal(err)
	}
	bad := []string{"dir.sql.gz", "../manifest.json", "sub/manifest.json", "notes.txt", "manifest.json.sha256", "missing.sql.gz"}
	if runtime.GOOS != "windows" {
		if err := os.Symlink(put("target.sql.gz"), filepath.Join(dir, "link.sql.gz")); err != nil {
			t.Fatal(err)
		}
		bad = append(bad, "link.sql.gz")
	}
	for _, name := range bad {
		if _, err := regularBundleFile(dir, name); err == nil {
			t.Errorf("%s: 应报错", name)
		}
	}
}

// 恢复备份前要求服务已停：进程还在，或者只剩一个没清掉的 pid 文件，都算没停。
func TestBundleServiceStopped(t *testing.T) {
	pid := PidFile{PID: 4242}
	for _, c := range []struct {
		name string
		st   State
		want bool
	}{
		{"已停且没有 pid 文件", State{}, true},
		{"还在运行", State{Running: true, Pid: &pid}, false},
		{"没在运行但留着 pid 文件", State{Pid: &pid}, false},
	} {
		if got := bundleServiceStopped(fakeState{c.st}); got != c.want {
			t.Errorf("%s: bundleServiceStopped = %v", c.name, got)
		}
	}
}

// 恢复出厂是破坏性操作，清单是操作者唯一能看的依据：每种情况都得把关键数字和去向写出来。
func TestReinitPlanPrint(t *testing.T) {
	p := &Plan{
		Running: true, PID: 4242,
		DB:         DBInfo{Engine: "mysql", Host: "db.local", Port: 3306, Name: "app", Tables: []string{"a", "b", "c"}, Rows: 123456, Bytes: 5 << 20},
		CacheKeys:  -1,
		Uploads:    Dir{Path: "data/uploads", Files: 3, Bytes: 2048},
		BackupTool: "mysqldump", BackupDir: "/var/backups", Stamp: "20260101-000000",
	}
	var buf bytes.Buffer
	p.Print(&buf, "data/.initialized")
	for _, want := range []string{"pid 4242", "mysql://db.local:3306/app", "3 张表", "约 12.3 万行", "5.0 MB", "内存缓存", "3 个文件", "2.0 KB",
		"data/.initialized", "config/config.yaml", "将用 mysqldump 备份到 /var/backups/", "不会被删除"} {
		if !strings.Contains(buf.String(), want) {
			t.Errorf("清单缺少 %q:\n%s", want, buf.String())
		}
	}

	buf.Reset()
	p.PrintQuiet(&buf)
	for _, want := range []string{"将清空 app（3 张表 / 5.0 MB）、内存缓存、上传 3 个文件、初始化标记", "将用 mysqldump 先备份", "远程 S3 / OSS 不删"} {
		if !strings.Contains(buf.String(), want) {
			t.Errorf("摘要缺少 %q:\n%s", want, buf.String())
		}
	}

	p.CacheKeys = 42
	p.BackupTool = ""
	buf.Reset()
	p.Print(&buf, "data/.initialized")
	if out := buf.String(); !strings.Contains(out, "nex:*") || !strings.Contains(out, "42 个 key") || !strings.Contains(out, "未备份") {
		t.Errorf("redis 缓存 + 本机没有导出工具的清单不对:\n%s", out)
	}
	buf.Reset()
	p.PrintQuiet(&buf)
	if out := buf.String(); !strings.Contains(out, "nex:* 42 个 key") || !strings.Contains(out, "不备份") {
		t.Errorf("摘要不对:\n%s", out)
	}

	p.BackupTool, p.BackupFile = "mysqldump", "/var/backups/done.sql.gz"
	buf.Reset()
	p.Print(&buf, "data/.initialized")
	if !strings.Contains(buf.String(), "已用 mysqldump 备份到 /var/backups/done.sql.gz") {
		t.Errorf("已经备份过的清单应写明备份文件:\n%s", buf.String())
	}
	buf.Reset()
	p.PrintQuiet(&buf)
	if !strings.Contains(buf.String(), "已用 mysqldump 备份到 /var/backups/done.sql.gz") {
		t.Errorf("摘要应写明备份文件:\n%s", buf.String())
	}
}

func TestReinitHelpers(t *testing.T) {
	for in, want := range map[int64]string{0: "0 B", 1023: "1023 B", 1024: "1.0 KB", 1536: "1.5 KB", 1 << 20: "1.0 MB", 3<<20 + 600<<10: "3.6 MB", 1 << 30: "1.0 GB"} {
		if got := humanBytes(in); got != want {
			t.Errorf("humanBytes(%d) = %q，想要 %q", in, got, want)
		}
	}
	for in, want := range map[int64]string{0: "约 0 行", 9999: "约 9999 行", 10000: "约 1.0 万行", 123456: "约 12.3 万行"} {
		if got := humanRows(in); got != want {
			t.Errorf("humanRows(%d) = %q，想要 %q", in, got, want)
		}
	}
	for in, want := range map[string]string{"/var/backups": "/var/backups", "backup": "./backup", "./backup": "./backup", "a//b/": "./a/b"} {
		if got := displayDir(in); got != want {
			t.Errorf("displayDir(%q) = %q，想要 %q", in, got, want)
		}
	}

	// 清表时表名来自库里，要按引擎规则加引号
	if got := quoteIdent("postgres", `a"b`); got != `"a""b"` {
		t.Errorf("quoteIdent(postgres) = %q", got)
	}
	if got := quoteIdent("mysql", "a`b"); got != "`a``b`" {
		t.Errorf("quoteIdent(mysql) = %q", got)
	}

	base := t.TempDir()
	if err := os.MkdirAll(filepath.Join(base, "uploads"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, size := range map[string]int{"a.sql.gz": 3, "b.sql.gz": 5} {
		if err := os.WriteFile(filepath.Join(base, "uploads", name), make([]byte, size), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(base, "uploads", "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if d, err := scanDir(filepath.Join(base, "uploads")); err != nil || d.Files != 2 || d.Bytes != 8 {
		t.Errorf("scanDir = %+v, %v", d, err)
	}
	if d, err := scanDir(filepath.Join(base, "missing")); err != nil || d.Files != 0 || d.Bytes != 0 || d.Path != filepath.Join(base, "missing") {
		t.Errorf("没有上传目录应算 0 个文件: %+v, %v", d, err)
	}
}

// 用 sh 冒充 mysqldump / mysql，走一遍真正的导出导入：产物是 gzip、校验和写在旁路文件、
// 失败不留半成品、报错里不出现密码。
func TestDumpGzipAndRestoreGzip(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("依赖 sh")
	}
	dir := filepath.Join(t.TempDir(), "backup")
	const sql = "CREATE TABLE t (id int);\n"

	path := filepath.Join(dir, "ok.sql.gz")
	res, err := DumpGzip(context.Background(), ToolSpec{Name: "sh", Args: []string{"-c", "printf 'CREATE TABLE t (id int);\\n'"}, Secret: "top-secret"}, path)
	if err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(gz)
	f.Close()
	if string(body) != sql {
		t.Errorf("备份内容 = %q", body)
	}
	if st, _ := os.Stat(path); st.Mode().Perm() != 0o600 {
		t.Errorf("备份文件权限应为 0600，得到 %v", st.Mode().Perm())
	}
	sum, err := FileSHA256(path)
	if err != nil || sum != res.SHA256 || res.Path != path || res.Size == 0 {
		t.Errorf("DumpResult = %+v, FileSHA256 = %q, %v", res, sum, err)
	}
	if side, err := ReadSidecar(path); err != nil || side != sum {
		t.Errorf("旁路文件 = %q, %v；文件实际为 %q", side, err, sum)
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Error("成功后不应留下 .tmp")
	}

	failed := filepath.Join(dir, "fail.sql.gz")
	_, err = DumpGzip(context.Background(), ToolSpec{Name: "sh", Args: []string{"-c", "echo 'login failed for top-secret user' >&2; exit 3"}, Secret: "top-secret"}, failed)
	if err == nil {
		t.Fatal("导出命令失败应返回错误")
	}
	if strings.Contains(err.Error(), "top-secret") || !strings.Contains(err.Error(), "***") {
		t.Errorf("导出失败的信息不能带出密码: %v", err)
	}
	for _, leftover := range []string{failed, failed + ".tmp"} {
		if _, err := os.Stat(leftover); !os.IsNotExist(err) {
			t.Errorf("失败后不应留下 %s", leftover)
		}
	}

	if _, err := DumpGzip(context.Background(), ToolSpec{Name: "sh", Args: []string{"-c", ":"}}, filepath.Join(dir, "empty.sql.gz")); err == nil || !strings.Contains(err.Error(), "导出内容为空") {
		t.Errorf("导出内容为空应报错，得到 %v", err)
	}

	// 导入：gzip 解开后原样交给命令的标准输入
	out := filepath.Join(dir, "restored.sql")
	if err := RestoreGzip(context.Background(), ToolSpec{Name: "sh", Args: []string{"-c", `cat > "$1"`, "sh", out}}, path); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(out); string(b) != sql {
		t.Errorf("导入命令收到的内容 = %q", b)
	}
	if err := RestoreGzip(context.Background(), ToolSpec{Name: "sh", Args: []string{"-c", "cat"}}, out); err == nil || !strings.Contains(err.Error(), "不是有效的 gzip 文件") {
		t.Errorf("非 gzip 文件应报错，得到 %v", err)
	}
	if err := RestoreGzip(context.Background(), ToolSpec{Name: "sh", Args: []string{"-c", "cat >/dev/null; echo bad top-secret >&2; exit 1"}, Secret: "top-secret"}, path); err == nil || strings.Contains(err.Error(), "top-secret") {
		t.Errorf("导入失败的信息不能带出密码: %v", err)
	}
}
