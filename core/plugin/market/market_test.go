package market

import (
	"archive/zip"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"nexadmin/core/plugin"
)

// writeFile 在 root 下写一个文件，顺带建目录。
func writeFile(t *testing.T, root, rel, content string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readProjectFile(t *testing.T, root, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatalf("读取 %s: %v", rel, err)
	}
	return string(b)
}

// newProject 造一个最小派生项目：只含恢复事务会碰到的几个文件。
func newProject(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	for rel, content := range map[string]string{
		"go.mod":                "module demo\n\ngo 1.26\n",
		"plugins/plugins.go":    "package plugins\n",
		"cmd/server/main.go":    "package main\n\nfunc main() {}\n",
		"web/package.json":      "{\n  \"name\": \"demo-web\"\n}\n",
		"web/package-lock.json": "{\n  \"name\": \"demo-web\"\n}\n",
	} {
		writeFile(t, root, rel, content)
	}
	return root
}

// ---- plugins.go 的空导入块 ----

const samplePluginsGo = `package plugins

import (
	// nexadmin:plugins:begin
	_ "example.com/demo/plugins/cron"
	// nexadmin:plugins:end
)
`

func TestUpdatePluginsFile(t *testing.T) {
	out, err := updatePluginsFile([]byte(samplePluginsGo), "example.com/demo/plugins/codegen", true)
	if err != nil {
		t.Fatal(err)
	}
	want := `package plugins

import (
	// nexadmin:plugins:begin
	_ "example.com/demo/plugins/codegen"
	_ "example.com/demo/plugins/cron"
	// nexadmin:plugins:end
)
`
	if string(out) != want {
		t.Errorf("加入后的 plugins.go =\n%s\n想要\n%s", out, want)
	}
	if again, err := updatePluginsFile(out, "example.com/demo/plugins/codegen", true); err != nil || string(again) != want {
		t.Errorf("重复加入不应产生重复导入: %v\n%s", err, again)
	}

	// 移除最后一个：块空了，标记回到顶格（gofmt 稳定）
	out, err = updatePluginsFile([]byte(samplePluginsGo), "example.com/demo/plugins/cron", false)
	if err != nil {
		t.Fatal(err)
	}
	if want := "package plugins\n\nimport (\n// nexadmin:plugins:begin\n// nexadmin:plugins:end\n)\n"; string(out) != want {
		t.Errorf("移除后的 plugins.go =\n%s\n想要\n%s", out, want)
	}

	// 标记行多缩进两格也认；块外的内容原样保留
	loose := strings.ReplaceAll(samplePluginsGo, "\t// nexadmin:plugins:", "\t  // nexadmin:plugins:")
	if out, err = updatePluginsFile([]byte(loose), "example.com/demo/plugins/a", true); err != nil || !strings.HasPrefix(string(out), "package plugins\n\nimport (\n") ||
		!strings.Contains(string(out), "_ \"example.com/demo/plugins/a\"\n") || !strings.HasSuffix(string(out), ")\n") {
		t.Errorf("标记行缩进不同或块外内容应保留: %v\n%s", err, out)
	}

	for _, c := range []struct{ name, src string }{
		{"缺结束标记", strings.ReplaceAll(samplePluginsGo, markEnd, "")},
		{"缺起始标记", strings.ReplaceAll(samplePluginsGo, markBegin, "")},
		{"标记顺序颠倒", "package plugins\n\nimport (\n\t" + markEnd + "\n\t" + markBegin + "\n)\n"},
		{"起始标记重复", strings.ReplaceAll(samplePluginsGo, markBegin, markBegin+"\n\t"+markBegin)},
	} {
		if _, err := updatePluginsFile([]byte(c.src), "example.com/demo/plugins/a", true); err == nil {
			t.Errorf("%s: 应报错", c.name)
		}
	}
}

// ---- zip 解压 ----

type zipEntry struct {
	name string
	data string
	mode fs.FileMode // 0 = 普通文件
}

func writeZip(t *testing.T, path string, entries ...zipEntry) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	zw := zip.NewWriter(f)
	for _, e := range entries {
		h := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		if e.mode != 0 {
			h.SetMode(e.mode)
		}
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if e.mode == 0 || e.mode.IsRegular() {
			if _, err := w.Write([]byte(e.data)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestSafeJoinRejectsADSAndReservedNames(t *testing.T) {
	base := t.TempDir()
	for _, name := range []string{
		"dir/foo:bar", "a:b", "CON", "dir/NUL.txt", "dir/com1.log", "dir/LPT9",
		"dir/bad?.txt", "dir/x.", ".",
	} {
		if got, err := safeJoin(base, name); err == nil {
			t.Errorf("safeJoin(%q) = %q, 应拒绝", name, got)
		}
	}
	for name, want := range map[string]string{
		"./plugin.yaml": "plugin.yaml",
		"a/./b.txt":     filepath.Join("a", "b.txt"),
		"backend/":      "backend",
	} {
		got, err := safeJoin(base, name)
		if err != nil || got != filepath.Join(base, want) {
			t.Errorf("safeJoin(%q) = %q, %v; want %q", name, got, err, want)
		}
	}
}

func TestExtractZipCleansUpHalfWrittenFileAndHandlesConflicts(t *testing.T) {
	base := t.TempDir()
	zipPath := filepath.Join(base, "big.zip")
	writeZip(t, zipPath, zipEntry{name: "big.txt", data: strings.Repeat("x", 64)})
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = zr.Close() }()
	target := filepath.Join(base, "out", "big.txt")
	if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := extractFile(zr.File[0], target, 4); err == nil {
		t.Fatal("extractFile over budget should fail")
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("half-written file should be removed, stat err = %v", err)
	}

	// 重复条目给出明确错误
	dup := filepath.Join(base, "dup.zip")
	writeZip(t, dup, zipEntry{name: "a.txt", data: "first"}, zipEntry{name: "a.txt", data: "second"})
	if err := ExtractZip(dup, filepath.Join(base, "dup")); err == nil || !strings.Contains(err.Error(), "重复条目") {
		t.Fatalf("ExtractZip(dup) error = %v, want duplicate entry error", err)
	}

	// 目录条目与已有普通文件冲突时明确报错
	conflict := filepath.Join(base, "conflict.zip")
	writeZip(t, conflict, zipEntry{name: "backend/", mode: fs.ModeDir | 0o755})
	conflictDest := filepath.Join(base, "conflict")
	if err := os.MkdirAll(conflictDest, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(conflictDest, "backend"), []byte("file"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := ExtractZip(conflict, conflictDest); err == nil || !strings.Contains(err.Error(), "冲突") {
		t.Fatalf("ExtractZip(dir conflict) error = %v, want conflict error", err)
	}
}

func TestWriteFileAtomic(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "plugins.go")
	if err := os.WriteFile(path, []byte("original"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := writeFileAtomic(path, []byte("updated"), 0644); err != nil {
		t.Fatalf("writeFileAtomic error = %v", err)
	}
	if got := readProjectFile(t, dir, "plugins.go"); got != "updated" {
		t.Fatalf("content = %q, want updated", got)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "plugins.go" {
		t.Fatalf("temporary files left behind: %v", entries)
	}
}

func TestSafeJoin(t *testing.T) {
	base := t.TempDir()
	for name, want := range map[string]string{
		"a.txt":            "a.txt",
		"backend/main.go":  filepath.Join("backend", "main.go"),
		`web\src\index.ts`: filepath.Join("web", "src", "index.ts"),
	} {
		got, err := safeJoin(base, name)
		if err != nil || got != filepath.Join(base, want) {
			t.Errorf("safeJoin(%q) = %q, %v", name, got, err)
		}
	}
	for _, name := range []string{"", "/etc/passwd", "C:/evil.txt", "c:\\evil.txt", "..", "../evil.txt", "a/../../evil.txt", "a\x00b"} {
		if _, err := safeJoin(base, name); err == nil {
			t.Errorf("safeJoin(%q) 应拒绝", name)
		}
	}
}

// 插件包来自市场下载，条目名不可信：越界路径、符号链接一律拒绝，且目标目录之外不能多出任何文件。
func TestExtractZip(t *testing.T) {
	base := t.TempDir()
	good := filepath.Join(base, "good.zip")
	writeZip(t, good,
		zipEntry{name: "plugin.yaml", data: "id: cron\n"},
		zipEntry{name: "backend/", mode: fs.ModeDir | 0o755},
		zipEntry{name: "backend/main.go", data: "package main\n"},
		zipEntry{name: "web/src/index.tsx", data: "export {}\n"},
	)
	dest := filepath.Join(base, "good")
	if err := ExtractZip(good, dest); err != nil {
		t.Fatal(err)
	}
	for file, want := range map[string]string{"plugin.yaml": "id: cron\n", "backend/main.go": "package main\n", "web/src/index.tsx": "export {}\n"} {
		if got := readProjectFile(t, dest, file); got != want {
			t.Errorf("%s = %q，想要 %q", file, got, want)
		}
	}

	for _, c := range []struct {
		name  string
		entry zipEntry
	}{
		{"上级目录", zipEntry{name: "../evil.txt", data: "x"}},
		{"反斜杠的上级目录", zipEntry{name: `..\evil.txt`, data: "x"}},
		{"绝对路径", zipEntry{name: filepath.Join(base, "evil-abs.txt"), data: "x"}},
		{"盘符", zipEntry{name: `C:\evil.txt`, data: "x"}},
		{"中间夹着上级目录", zipEntry{name: "a/../../evil.txt", data: "x"}},
		{"符号链接", zipEntry{name: "link", mode: fs.ModeSymlink | 0o777, data: "/etc"}},
	} {
		zp := filepath.Join(base, "bad.zip")
		writeZip(t, zp, c.entry)
		if err := ExtractZip(zp, filepath.Join(base, "out")); err == nil {
			t.Errorf("%s: 应拒绝 %q", c.name, c.entry.name)
		}
	}
	for _, escaped := range []string{filepath.Join(base, "evil.txt"), filepath.Join(base, "evil-abs.txt")} {
		if _, err := os.Stat(escaped); err == nil {
			t.Errorf("压缩包把文件写到了目标目录之外: %s", escaped)
			_ = os.Remove(escaped)
		}
	}

	// 同名条目出现两次：第二个不能悄悄覆盖第一个
	dup := filepath.Join(base, "dup.zip")
	writeZip(t, dup, zipEntry{name: "a.txt", data: "first"}, zipEntry{name: "a.txt", data: "second"})
	if err := ExtractZip(dup, filepath.Join(base, "dup")); err == nil {
		t.Error("同名条目重复应报错")
	}
}

func TestModulePath(t *testing.T) {
	for _, c := range []struct {
		name, gomod, want string
		bad               bool
	}{
		{"普通", "module demo\n\ngo 1.26\n", "demo", false},
		{"带引号", "module \"demo\"\n", "demo", false},
		{"CRLF", "module demo\r\n", "demo", false},
		{"注释行不算", "// module not-this\nmodule demo\n", "demo", false},
		{"没有 module 行", "go 1.26\n", "", true},
	} {
		root := t.TempDir()
		if c.gomod != "" {
			writeFile(t, root, "go.mod", c.gomod)
		}
		got, err := modulePath(root)
		if c.bad {
			if err == nil {
				t.Errorf("%s: 应报错", c.name)
			}
		} else if err != nil || got != c.want {
			t.Errorf("%s: modulePath = %q, %v", c.name, got, err)
		}
	}
}

// ---- 完整性校验与签名 ----

func TestChecksumHelpers(t *testing.T) {
	sum := strings.Repeat("ab", 32)
	for _, s := range []string{sum, strings.ToUpper(sum), "  " + sum + "\n"} {
		if !ValidChecksum(s) {
			t.Errorf("ValidChecksum(%q) 应为真", s)
		}
	}
	for _, s := range []string{"", sum[:63], sum + "a", strings.Repeat("gg", 32), strings.Repeat("ab", 16)} {
		if ValidChecksum(s) {
			t.Errorf("ValidChecksum(%q) 应为假", s)
		}
	}
	if got, err := NormalizeChecksum(" " + strings.ToUpper(sum) + " "); err != nil || got != sum {
		t.Errorf("NormalizeChecksum = %q, %v", got, err)
	}
	if _, err := NormalizeChecksum("nope"); err == nil || !strings.Contains(err.Error(), "nope") {
		t.Errorf("NormalizeChecksum 的错误应带上原值方便排查: %v", err)
	}

	// sha256sum、BSD shasum、带注释、二进制模式（*）几种写法都认；只有 MD5 的当没有记录
	for _, text := range []string{
		sum, sum + "  cron.zip", sum + " *cron.zip", "# comment\n" + sum + "  cron.zip\n",
		"SHA256 (cron.zip) = " + sum + "\n", strings.ToUpper(sum) + "  cron.zip",
	} {
		if got, err := ParseChecksumFile(text); err != nil || got != sum {
			t.Errorf("ParseChecksumFile(%q) = %q, %v", text, got, err)
		}
	}
	for _, text := range []string{"", "# only a comment\n", "d41d8cd98f00b204e9800998ecf8427e  cron.zip", "checksum missing"} {
		if _, err := ParseChecksumFile(text); err == nil {
			t.Errorf("ParseChecksumFile(%q) 应报错", text)
		}
	}

	for raw, want := range map[string]string{
		"https://site.example/plugins/cron/download":     "https://site.example/plugins/cron/download.sha256",
		"https://site.example/plugins/cron/download?x=1": "https://site.example/plugins/cron/download.sha256?x=1",
		"https://site.example/files/cron.zip":            "",
		"cron.zip":                                       "",
		"":                                               "",
	} {
		if got := sidecarChecksumURL(raw); got != want {
			t.Errorf("sidecarChecksumURL(%q) = %q，想要 %q", raw, got, want)
		}
	}

	for v, want := range map[string]bool{"1": true, "t": true, "true": true, "y": true, "yes": true, "on": true, " TRUE ": true,
		"": false, "0": false, "false": false, "no": false, "off": false, "maybe": false} {
		t.Setenv(EnvRequireChecksum, v)
		if got := RequireChecksum(); got != want {
			t.Errorf("RequireChecksum(%q) = %v", v, got)
		}
	}

	// 语言包没加载时（CLI、单测）也要是一句人话，参数都在，底层错误能被 errors.Is 追到
	cause := errors.New("dial tcp: i/o timeout")
	e := &IntegrityError{Key: keyChecksumUnavailable, Args: []any{"cron", "https://x/cron.zip.sha256", cause}, Cause: cause}
	if msg := e.Error(); !strings.Contains(msg, "cron") || !strings.Contains(msg, "https://x/cron.zip.sha256") || !strings.Contains(msg, "dial tcp: i/o timeout") {
		t.Errorf("IntegrityError 文案 = %q", msg)
	}
	if !errors.Is(e, cause) {
		t.Error("errors.Is 应能追到底层错误")
	}
	if msg := (&IntegrityError{Key: "no.such.key"}).Error(); msg != "no.such.key" {
		t.Errorf("没有兜底模板的 key 原样返回，得到 %q", msg)
	}
}

func TestSignAndVerifyFile(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "cron.zip")
	if err := os.WriteFile(path, []byte("plugin bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	sig, err := SignFile(path, priv)
	if err != nil {
		t.Fatal(err)
	}
	if err := VerifyFile(path, sig, pub); err != nil {
		t.Fatalf("正确的签名应通过: %v", err)
	}
	otherPub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	if err := VerifyFile(path, sig, otherPub); err == nil {
		t.Error("公钥不对应报错")
	}
	if err := os.WriteFile(path, []byte("plugin bytes, tampered"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := VerifyFile(path, sig, pub); err == nil || !strings.Contains(err.Error(), "签名不匹配") {
		t.Errorf("内容被改应报签名不匹配: %v", err)
	}

	if got, err := DecodePublicKey(EncodePublicKey(pub)); err != nil || !ed25519.PublicKey.Equal(got, pub) {
		t.Errorf("公钥编解码不对称: %x, %v", got, err)
	}
	if got, err := DecodeSignature(" " + EncodeSignature(sig) + "\n"); err != nil || string(got) != string(sig) {
		t.Errorf("签名编解码不对称: %x, %v", got, err)
	}
	for _, s := range []string{"", "not base64!", EncodeSignature(sig)} {
		if _, err := DecodePublicKey(s); err == nil {
			t.Errorf("DecodePublicKey(%q) 应报错", s)
		}
	}
	for _, s := range []string{"", "####", EncodePublicKey(pub)} {
		if _, err := DecodeSignature(s); err == nil {
			t.Errorf("DecodeSignature(%q) 应报错", s)
		}
	}
}

// ---- 市场目录 ----

func TestCatalogValidation(t *testing.T) {
	sum := strings.Repeat("ab", 32)
	root := t.TempDir()
	if entries, err := LoadCatalog(root); err != nil || entries != nil {
		t.Errorf("目录文件不存在应返回空目录: %v, %v", entries, err)
	}

	writeFile(t, root, catalogFile, `plugins:
  - id: cron
    name: 定时任务
    edition: free
    version: 1.0.0
    repo: nexadmin/cron
    screenshots:
      - https://cdn.example/cron-1.png
      - /static/cron-2.png
    versions:
      - version: 0.9.0
        date: 2026-01-02
        ref: v0.9.0
        checksum: `+sum+`
  - id: kb
    name: 知识库
    edition: pro
    version: 2.1.0
    url: https://mirror.example/kb.zip
    i18n:
      en-US:
        name: Knowledge Base
`)
	entries, err := LoadCatalog(root)
	if err != nil {
		t.Fatalf("合法目录被拒: %v", err)
	}
	if len(entries) != 2 || entries[0].ID != "cron" || entries[0].Edition != plugin.Free || entries[0].Repo != "nexadmin/cron" ||
		len(entries[0].Screenshots) != 2 || entries[1].Edition != plugin.Pro || entries[1].URL != "https://mirror.example/kb.zip" ||
		entries[1].I18n["en-US"].Name != "Knowledge Base" {
		t.Errorf("解析结果不对: %+v", entries)
	}

	head := "plugins:\n  - id: cron\n    name: x\n    edition: free\n    version: 1.0.0\n    repo: nexadmin/cron\n"
	for _, c := range []struct{ name, extra string }{
		{"id 含大写", "  - id: Cron\n    edition: free\n    version: 1\n    repo: a/b\n"},
		{"id 重复", "  - id: cron\n    edition: free\n    version: 1\n    repo: a/b\n"},
		{"repo 不是 owner/name", "  - id: other\n    edition: free\n    version: 1\n    repo: not-a-repo\n"},
		{"repo 与 url 同时填", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    url: https://x/y.zip\n"},
		{"url 不是 http(s)", "  - id: other\n    edition: free\n    version: 1\n    url: ftp://x/y.zip\n"},
		{"checksum 不是 SHA-256", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    checksum: abc\n"},
		{"edition 不认识", "  - id: other\n    edition: enterprise\n    version: 1\n    repo: a/b\n"},
		{"截图是协议相对地址", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    screenshots: [\"//evil.example/x.png\"]\n"},
		{"译文语言 code 非法", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    i18n:\n      en_US:\n        name: X\n"},
		{"版本号非法", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    versions:\n      - version: \"v 1\"\n"},
		{"版本号重复", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    versions:\n      - version: a\n      - version: a\n"},
		{"版本 ref 含上级目录", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    versions:\n      - version: a\n        ref: ../x\n"},
		{"版本日期格式不对", "  - id: other\n    edition: free\n    version: 1\n    repo: a/b\n    versions:\n      - version: a\n        date: 2026/01/01\n"},
	} {
		writeFile(t, root, catalogFile, head+c.extra)
		if _, err := LoadCatalog(root); err == nil {
			t.Errorf("%s: 应报错", c.name)
		}
	}

	// 坏 yaml
	writeFile(t, root, catalogFile, "plugins: [unclosed\n")
	if _, err := LoadCatalog(root); err == nil {
		t.Error("不是合法 yaml 应报错")
	}
}

func TestCatalogLookup(t *testing.T) {
	for ref, want := range map[string]bool{"v1.0.0": true, "main": true, "releases/1.0": true, "": false, "/abs": false, "../x": false, "a/../b": false, "a b": false} {
		if got := validRef(ref); got != want {
			t.Errorf("validRef(%q) = %v", ref, got)
		}
	}
	for u, want := range map[string]bool{
		"https://cdn.example/a.png": true, "http://cdn.example/a.png": true, "/static/a.png": true,
		"//evil.example/a.png": false, "/static/a b.png": false, "/": false, "javascript:alert(1)": false, "data:image/png;base64,AAAA": false,
	} {
		if got := validScreenshot(u); got != want {
			t.Errorf("validScreenshot(%q) = %v", u, got)
		}
	}

	entryLevel, versionLevel := strings.Repeat("aa", 32), strings.Repeat("bb", 32)
	e := Entry{ID: "cron", Version: "1.0.0", Repo: "o/r", Checksum: entryLevel, ChecksumURL: "https://x/cron.sha256",
		Versions: []Version{{Version: "0.9.0", Ref: "v0.9.0", Checksum: versionLevel}, {Version: "0.8.0"}}}
	if got, ok := FindEntry([]Entry{e}, "cron"); !ok || got.ID != "cron" {
		t.Error("FindEntry 应找到 cron")
	}
	if _, ok := FindEntry([]Entry{e}, "kb"); ok {
		t.Error("FindEntry 不该找到 kb")
	}
	for _, v := range []string{"", "1.0.0"} {
		if got, ok := EntryForVersion(e, v); !ok || got.Version != "1.0.0" || got.Ref != "" {
			t.Errorf("EntryForVersion(%q) = %+v, %v", v, got, ok)
		}
	}
	// 旧版本：ref 必须配置；版本级校验值优先于条目级，条目级校验文件不再适用
	if got, ok := EntryForVersion(e, "0.9.0"); !ok || got.Version != "0.9.0" || got.Ref != "v0.9.0" || got.Checksum != versionLevel || got.ChecksumURL != "" {
		t.Errorf("EntryForVersion(0.9.0) = %+v, %v", got, ok)
	}
	for _, v := range []string{"0.8.0", "7.0.0"} {
		if _, ok := EntryForVersion(e, v); ok {
			t.Errorf("EntryForVersion(%q) 不应可下载", v)
		}
	}

	out, err := RenderDocsJSON([]Entry{{ID: "cron", Name: "定时任务", Version: "1.0.0", Edition: plugin.Free, Price: "免费"}})
	if err != nil || !strings.HasSuffix(string(out), "\n") || !strings.Contains(string(out), "\n  {\n    \"id\": \"cron\"") || !strings.Contains(string(out), "\"price\": \"免费\"") {
		t.Errorf("RenderDocsJSON = %s, %v", out, err)
	}
	if empty, err := RenderDocsJSON(nil); err != nil || string(empty) != "[]\n" {
		t.Errorf("空目录应导出 []\\n: %q, %v", empty, err)
	}
}

// ---- 下载源 ----

func TestDownloadSourceRules(t *testing.T) {
	for raw, want := range map[string]bool{
		"https://mirror.example/cron.zip": true,
		"http://127.0.0.1:8080/cron.zip":  true,
		"http://localhost/cron.zip":       true,
		"http://[::1]/cron.zip":           true,
		"http://mirror.example/cron.zip":  false,
		"ftp://mirror.example/cron.zip":   false,
		"cron.zip":                        false,
	} {
		err := requireSecureURL(raw)
		if (err == nil) != want {
			t.Errorf("requireSecureURL(%q) = %v", raw, err)
		}
	}

	if got, err := resolveSourceURL(Entry{URL: "https://mirror.example/cron.zip", Repo: "ignored/repo"}); err != nil || got != "https://mirror.example/cron.zip" {
		t.Errorf("直链优先: %q, %v", got, err)
	}
	if got, err := resolveSourceURL(Entry{Repo: "nexadmin/cron"}); err != nil || got != GitHubBaseURL+"/repos/nexadmin/cron/zipball" {
		t.Errorf("默认分支: %q, %v", got, err)
	}
	if got, err := resolveSourceURL(Entry{Repo: "nexadmin/cron", Ref: "v1.0.0"}); err != nil || got != GitHubBaseURL+"/repos/nexadmin/cron/zipball/v1.0.0" {
		t.Errorf("指定 ref: %q, %v", got, err)
	}
	if _, err := resolveSourceURL(Entry{}); err == nil {
		t.Error("repo 和 url 都没有应报错")
	}
}

// 授权文件、依赖目录、环境文件绝不进发行包。
func TestPackageSkip(t *testing.T) {
	for rel, want := range map[string]bool{
		".git/config": true, "web/node_modules/x/index.js": true, "__MACOSX/x": true, "backend/__MACOSX/x": true,
		".DS_Store": true, "web/.DS_Store": true, ".env": true, "web/.env.production": true, "cron.lic": true, "backend/x.lic": true,
		"plugin.yaml": false, "backend/main.go": false, "web/src/index.tsx": false, "LICENSE": false, ".envrc": false, "licenses.txt": false,
	} {
		if got := packageSkip(rel); got != want {
			t.Errorf("packageSkip(%q) = %v", rel, got)
		}
	}
}

func TestRecoveryPathAndSHA(t *testing.T) {
	for rel, want := range map[string]bool{"go.mod": true, "plugins/cron": true, "web/dist": true, "a/../b": true,
		"": false, ".": false, "..": false, "../x": false, "/etc/passwd": false} {
		if got := validRecoveryPath(rel); got != want {
			t.Errorf("validRecoveryPath(%q) = %v", rel, got)
		}
	}
	if runtime.GOOS == "windows" && validRecoveryPath(`C:\x`) {
		t.Error("Windows 下带盘符的是绝对路径，应拒绝")
	}
	for sum, want := range map[string]bool{strings.Repeat("ab", 32): true, strings.ToUpper(strings.Repeat("ab", 32)): true,
		strings.Repeat("ab", 31): false, strings.Repeat("ab", 33): false, strings.Repeat("zz", 32): false, "": false} {
		if got := validSHA(sum); got != want {
			t.Errorf("validSHA(%q) = %v", sum, got)
		}
	}
	if !sameExecutablePath("/a/./b", "/a/b") || sameExecutablePath("/a/b", "/a/c") {
		t.Error("sameExecutablePath 只在清理后相等时为真")
	}
}

// ---- 源码变更的恢复事务 ----

func TestCheckSourcePath(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, root, "go.mod", "module demo\n")
	if err := os.MkdirAll(filepath.Join(root, "plugins"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{"go.mod", "plugins", "plugins/plugins.go", "not/created/yet"} {
		if err := checkSourcePath(root, rel); err != nil {
			t.Errorf("%s: 应通过: %v", rel, err)
		}
	}
	if err := checkSourcePath(root, "../outside"); err == nil {
		t.Error("路径越出项目根目录应报错")
	}
	if err := checkSourcePath(root, "go.mod/child"); err == nil {
		t.Error("普通文件下面不该再有路径")
	}
	if runtime.GOOS != "windows" {
		if err := os.Symlink(filepath.Join(root, "plugins"), filepath.Join(root, "link")); err != nil {
			t.Fatal(err)
		}
		for _, rel := range []string{"link", "link/plugins.go"} {
			if err := checkSourcePath(root, rel); err == nil {
				t.Errorf("%s: 经过符号链接应报错", rel)
			}
		}
	}
}

// 变更失败（编译不过、进程被打断）后，源码、依赖清单、新建的插件目录都要回到变更前。
func TestChangeSourcesRollbackOnFailure(t *testing.T) {
	root := newProject(t)
	before := map[string]string{"go.mod": readProjectFile(t, root, "go.mod"), "plugins/plugins.go": readProjectFile(t, root, "plugins/plugins.go")}

	boom := errors.New("go build failed")
	err := ChangeSources(root, "cron", func() error {
		writeFile(t, root, "go.mod", "module demo\n\nrequire evil v1.0.0\n")
		writeFile(t, root, "go.sum", "evil v1.0.0 h1:bad\n")
		writeFile(t, root, "plugins/cron/plugin.yaml", "id: cron\n")
		writeFile(t, root, "web/src/plugins/cron/index.ts", "export {}\n")
		return boom
	})
	if !errors.Is(err, boom) || !strings.Contains(err.Error(), "已恢复") {
		t.Fatalf("失败时应带上原因并说明已恢复: %v", err)
	}
	for rel, want := range before {
		if got := readProjectFile(t, root, rel); got != want {
			t.Errorf("%s 没有恢复: %q", rel, got)
		}
	}
	for _, rel := range []string{"go.sum", "plugins/cron", "web/src/plugins/cron"} {
		if _, err := os.Lstat(filepath.Join(root, filepath.FromSlash(rel))); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("变更新建的 %s 应被移除", rel)
		}
	}
	list, err := RecoveryList(root)
	if err != nil || len(list) != 1 || list[0].Phase != recoveryRestored || list[0].Error != boom.Error() {
		t.Errorf("应留下一条已恢复的记录: %+v, %v", list, err)
	}
	if err := CheckRecovery(root); err != nil {
		t.Errorf("恢复之后项目应能继续使用: %v", err)
	}

	if err := ChangeSources(root, "../cron", func() error { t.Error("非法 id 不应执行变更"); return nil }); err == nil {
		t.Error("非法插件 id 应报错")
	}
}

// 变更成功后改动保留；运维可以显式回退最近一笔成功的事务。
func TestChangeSourcesCommitAndExplicitRollback(t *testing.T) {
	root := newProject(t)
	original := readProjectFile(t, root, "go.mod")
	err := ChangeSources(root, "cron", func() error {
		writeFile(t, root, "go.mod", "module demo\n\nrequire example.com/cron v1.0.0\n")
		writeFile(t, root, "plugins/cron/plugin.yaml", "id: cron\n")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := readProjectFile(t, root, "go.mod"); !strings.Contains(got, "example.com/cron") {
		t.Errorf("成功后改动应保留，go.mod = %q", got)
	}
	if got := readProjectFile(t, root, "plugins/cron/plugin.yaml"); got != "id: cron\n" {
		t.Errorf("成功后插件源码应保留: %q", got)
	}
	list, err := RecoveryList(root)
	if err != nil || len(list) != 1 || list[0].Phase != recoveryReady || list[0].Error != "" {
		t.Errorf("成功后应留下一条 ready 记录: %+v, %v", list, err)
	}
	if err := CheckRecovery(root); err != nil {
		t.Errorf("成功后项目应能继续使用: %v", err)
	}

	if err := RollbackRecovery(root, false); err == nil {
		t.Error("显式回退必须带 --yes")
	}
	if err := RollbackRecovery(root, true); err != nil {
		t.Fatalf("回退成功事务: %v", err)
	}
	if got := readProjectFile(t, root, "go.mod"); got != original {
		t.Errorf("回退后 go.mod = %q，想要 %q", got, original)
	}
	if _, err := os.Lstat(filepath.Join(root, "plugins", "cron")); !errors.Is(err, os.ErrNotExist) {
		t.Error("回退后插件源码应移除")
	}
	if list, err := RecoveryList(root); err != nil || len(list) != 1 || list[0].Phase != recoveryRestored {
		t.Errorf("回退后记录应为 restored: %+v, %v", list, err)
	}
	if err := SupersedeRecovery(root, false); err == nil {
		t.Error("接受现场必须带 --yes")
	}
}

// 进程在事务提交前崩溃会留下 prepared 记录：此后所有插件变更都被挡住，直到运维回退。
func TestUnresolvedRecoveryBlocksChanges(t *testing.T) {
	root := newProject(t)
	if _, err := beginRecovery(root, []string{"go.mod"}); err != nil { // 模拟提交前崩溃
		t.Fatal(err)
	}
	if err := CheckRecovery(root); err == nil || !strings.Contains(err.Error(), "插件恢复尚未完成") {
		t.Errorf("未解决的记录应被 CheckRecovery 报出来: %v", err)
	}

	ran := false
	if err := WithProjectLock(root, func() error { ran = true; return nil }); err == nil || ran {
		t.Errorf("普通变更应被挡住: ran=%v, err=%v", ran, err)
	}
	if err := ChangeProject(root, func() error { ran = true; return nil }); err == nil || ran {
		t.Errorf("ChangeProject 应被挡住: ran=%v, err=%v", ran, err)
	}
	if err := SupersedeRecovery(root, true); err == nil {
		t.Error("有未解决事务时不能接受现场")
	}
	if err := WithRecoveryLock(root, func() error { ran = true; return nil }); err != nil || !ran {
		t.Errorf("恢复用的锁不能被未解决记录挡住，否则没法修: ran=%v, err=%v", ran, err)
	}

	if err := RollbackRecovery(root, false); err == nil {
		t.Error("回退必须带 --yes")
	}
	if err := RollbackRecovery(root, true); err != nil {
		t.Fatalf("回退未解决事务: %v", err)
	}
	if err := CheckRecovery(root); err != nil {
		t.Errorf("回退后应解除拦截: %v", err)
	}
	if list, err := RecoveryList(root); err != nil || len(list) != 1 || list[0].Phase != recoveryRestored {
		t.Errorf("记录应为 restored: %+v, %v", list, err)
	}
	if err := ChangeProject(root, func() error { return nil }); err != nil {
		t.Errorf("解除之后应能继续变更: %v", err)
	}
	if err := SupersedeRecovery(t.TempDir(), true); err == nil {
		t.Error("没有已完成事务时没有可接受的现场")
	}
}

// 同一项目的插件变更必须串行：后来的变更等前一个做完；锁文件权限 0600。
func TestProjectLockSerializes(t *testing.T) {
	root := newProject(t)
	boom := errors.New("change failed")
	if err := WithProjectLock(root, func() error { return boom }); !errors.Is(err, boom) {
		t.Errorf("变更的错误应原样返回: %v", err)
	}
	if st, err := os.Stat(filepath.Join(root, projectLockFile)); err != nil || st.Mode().Perm() != 0o600 {
		t.Errorf("锁文件应存在且权限 0600: %v", err)
	}

	started, release := make(chan struct{}), make(chan struct{})
	first := make(chan error, 1)
	go func() {
		first <- WithProjectLock(root, func() error { close(started); <-release; return nil })
	}()
	<-started

	second := make(chan error, 1)
	go func() { second <- WithProjectLock(root, func() error { return nil }) }()
	select {
	case err := <-second:
		t.Fatalf("前一个变更还没结束，后一个不该拿到锁: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	close(release)
	if err := <-first; err != nil {
		t.Fatal(err)
	}
	if err := <-second; err != nil {
		t.Errorf("前一个结束后后一个应能拿到锁: %v", err)
	}
}

func TestCheckEnvironment(t *testing.T) {
	// ready 造一个依赖齐全的项目，每个用例拆掉其中一项。
	ready := func() string {
		root := newProject(t)
		writeFile(t, root, "web/node_modules/vite/package.json", "{}")
		writeFile(t, root, "web/node_modules/typescript/package.json", "{}")
		return root
	}
	haveAll := func(name string) (string, error) { return "/usr/bin/" + name, nil }
	noGo := func(name string) (string, error) {
		if name == "go" {
			return "", errors.New("not found")
		}
		return "/usr/bin/" + name, nil
	}
	yes, no := func() bool { return true }, func() bool { return false }

	if env := checkEnvironment(ready(), haveAll, yes); !env.Ready || !env.CanRestart || len(env.Issues) != 0 {
		t.Errorf("依赖齐全时应就绪: %+v", env)
	}
	for _, c := range []struct {
		name    string
		breakIt func(root string)
		want    string
	}{
		{"缺源码", func(root string) { _ = os.Remove(filepath.Join(root, "cmd", "server", "main.go")) }, "source"},
		{"缺依赖", func(root string) {
			_ = os.Remove(filepath.Join(root, "web", "node_modules", "typescript", "package.json"))
		}, "dependencies"},
	} {
		root := ready()
		c.breakIt(root)
		if env := checkEnvironment(root, haveAll, yes); env.Ready || !contains(env.Issues, c.want) {
			t.Errorf("%s: %+v", c.name, env)
		}
	}
	if env := checkEnvironment(ready(), noGo, yes); env.Ready || !contains(env.Issues, "go") {
		t.Errorf("缺 go: %+v", env)
	}
	if env := checkEnvironment(ready(), haveAll, no); env.Ready || env.CanRestart || !contains(env.Issues, "restart") {
		t.Errorf("不可重启: %+v", env)
	}
}

func contains(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}
