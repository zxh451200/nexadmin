package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNewSkipExcludesLocalArtifacts(t *testing.T) {
	for _, c := range []struct {
		rel   string
		isDir bool
	}{
		{".DS_Store", false},
		{"web/.DS_Store", false},
		{".idea", true},
		{".idea/workspace.xml", false},
		{".workbuddy-ai", true},
		{".workbuddy-ai/memory/2026-01-01.md", false},
		{".vscode/settings.json", false},
		{"cmd/Thumbs.db", false},
	} {
		if !newSkip(c.rel, c.isDir, false) {
			t.Errorf("newSkip(%q, isDir=%v) = false, want true", c.rel, c.isDir)
		}
	}
	for _, c := range []struct {
		rel   string
		isDir bool
	}{
		{"cmd/main.go", false},
		{"web/src/App.tsx", false},
		{"docs/guide.md", false},
	} {
		if newSkip(c.rel, c.isDir, false) {
			t.Errorf("newSkip(%q, isDir=%v) = true, want false", c.rel, c.isDir)
		}
	}
}

func TestWritePackZipDeterministic(t *testing.T) {
	makeRoot := func(t *testing.T, modTime time.Time) string {
		t.Helper()
		root := t.TempDir()
		files := map[string]string{
			"README.md":     "# demo\n",
			"cmd/app.go":    "package main\n",
			"cmd/.DS_Store": "junk",
			".idea/x.xml":   "junk",
		}
		for rel, data := range files {
			p := filepath.Join(root, filepath.FromSlash(rel))
			if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte(data), 0644); err != nil {
				t.Fatal(err)
			}
			if err := os.Chtimes(p, modTime, modTime); err != nil {
				t.Fatal(err)
			}
		}
		return root
	}
	root1 := makeRoot(t, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	root2 := makeRoot(t, time.Date(2026, 12, 30, 23, 0, 0, 0, time.UTC))
	var buf1, buf2 bytes.Buffer
	if _, _, err := writePackZip(&buf1, root1, "nexadmin-1.0.0"); err != nil {
		t.Fatalf("writePackZip(1) error = %v", err)
	}
	if _, _, err := writePackZip(&buf2, root2, "nexadmin-1.0.0"); err != nil {
		t.Fatalf("writePackZip(2) error = %v", err)
	}
	if !bytes.Equal(buf1.Bytes(), buf2.Bytes()) {
		t.Fatal("same source with different mtimes produced different zip bytes")
	}
	zr, err := zip.NewReader(bytes.NewReader(buf1.Bytes()), int64(buf1.Len()))
	if err != nil {
		t.Fatalf("zip.NewReader: %v", err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
		if !f.Modified.Equal(packZipEpoch) {
			t.Errorf("entry %s Modified = %v, want epoch %v", f.Name, f.Modified, packZipEpoch)
		}
	}
	if len(names) != 2 || !names["nexadmin-1.0.0/README.md"] || !names["nexadmin-1.0.0/cmd/app.go"] {
		t.Fatalf("unexpected zip entries: %v", names)
	}
}

func TestUpCleanPath(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"web/src/main.tsx", "web/src/main.tsx"},
		{"./config/config.yaml", "config/config.yaml"},
		{"a/./b/c/", "a/b/c/"},
		{"a//b/c", "a/b/c"},
		{`web\src\index.tsx`, "web/src/index.tsx"},
	} {
		got, err := upCleanPath(c.in)
		if err != nil || got != c.want {
			t.Errorf("upCleanPath(%q) = %q, %v; want %q", c.in, got, err, c.want)
		}
	}
	for _, in := range []string{
		"", ".", "./", "/abs/path", "a/../b", "C:/evil",
		"dir/foo:bar", "dir/CON", "dir/NUL.txt", "COM1", "LPT9.log",
		"dir/bad?.txt", "dir/trailing.",
	} {
		if got, err := upCleanPath(in); err == nil {
			t.Errorf("upCleanPath(%q) = %q, want error", in, got)
		}
	}
}

func TestRecoverUpgradeRestoresAndVerifiesHash(t *testing.T) {
	root := t.TempDir()
	work := filepath.Join(root, ".nexadmin-recovery-test")
	if err := os.MkdirAll(work, 0700); err != nil {
		t.Fatal(err)
	}
	// 升级前的备份 + 升级后的项目文件
	oldPath := filepath.Join(work, "old-0")
	if err := os.WriteFile(oldPath, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "config"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "config", "app.yaml"), []byte("upgraded"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "new.txt"), []byte("created by upgrade"), 0644); err != nil {
		t.Fatal(err)
	}
	sum, err := upHashFile(oldPath)
	if err != nil {
		t.Fatal(err)
	}
	entries := []upTxnEntry{
		{Path: "config/app.yaml", Existed: true, Mode: 0644, Old: oldPath, OldSHA256: sum},
		{Path: "new.txt", Existed: false},
	}
	raw, err := json.MarshalIndent(entries, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(work, upJournalFile), raw, 0600); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := recoverUpgrade(work, &out); err != nil {
		t.Fatalf("recoverUpgrade() error = %v", err)
	}
	got, err := os.ReadFile(filepath.Join(root, "config", "app.yaml"))
	if err != nil || string(got) != "original" {
		t.Fatalf("restored file = %q, %v; want original", got, err)
	}
	if _, err := os.Stat(filepath.Join(root, "new.txt")); !os.IsNotExist(err) {
		t.Fatalf("new.txt should be removed, stat err = %v", err)
	}
	if _, err := os.Stat(work); !os.IsNotExist(err) {
		t.Fatalf("recovery dir should be cleaned up, stat err = %v", err)
	}

	// 哈希不匹配时必须报错且保留恢复材料
	work2 := filepath.Join(root, ".nexadmin-recovery-tampered")
	if err := os.MkdirAll(work2, 0700); err != nil {
		t.Fatal(err)
	}
	badOld := filepath.Join(work2, "old-0")
	if err := os.WriteFile(badOld, []byte("tampered"), 0600); err != nil {
		t.Fatal(err)
	}
	entries[0].Old = badOld
	raw2, err := json.Marshal(entries)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(work2, upJournalFile), raw2, 0600); err != nil {
		t.Fatal(err)
	}
	if err := recoverUpgrade(work2, io.Discard); err == nil || !strings.Contains(err.Error(), "哈希不匹配") {
		t.Fatalf("recoverUpgrade(tampered) error = %v, want hash mismatch", err)
	}
	if _, err := os.Stat(work2); err != nil {
		t.Fatalf("recovery dir should be kept on failure: %v", err)
	}
}

func TestUpgradeRecoverCommandArgs(t *testing.T) {
	var out bytes.Buffer
	if err := cmdUpgradeRecover(nil, &out); err == nil {
		t.Fatal("cmdUpgradeRecover(nil) should fail")
	}
	if err := cmdUpgradeRecover([]string{"-h"}, &out); err == nil {
		t.Fatal("cmdUpgradeRecover(-h) should fail")
	}
	// 验证 CLI 分发确实路由到 recover（而不是被 upgrade --from 的参数校验拦下）
	if err := run([]string{"upgrade", "recover", filepath.Join(t.TempDir(), "missing")}, &out); err == nil || !strings.Contains(err.Error(), "恢复目录不存在") {
		t.Fatalf("run(upgrade recover ...) error = %v, want missing recovery dir error", err)
	}
}

func TestValidateCarryPlugins(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "plugins", "demo"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "plugins", "demo", "plugin.yaml"), []byte("id: demo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := carryPlugins(newOptions{}); len(got) != 0 {
		t.Fatalf("default carryPlugins = %v, want empty", got)
	}
	if got := carryPlugins(newOptions{Plugins: []string{"demo", "demo"}}); len(got) != 1 || got[0] != "demo" {
		t.Fatalf("dedup carryPlugins = %v, want [demo]", got)
	}
	if err := validateCarryPlugins(root, newOptions{Plugins: []string{"demo"}}); err != nil {
		t.Fatalf("existing plugin rejected: %v", err)
	}
	if err := validateCarryPlugins(root, newOptions{Plugins: []string{"totp"}}); err == nil {
		t.Fatal("missing plugin accepted")
	}
	if err := validateCarryPlugins(root, newOptions{Plugins: []string{"../evil"}}); err == nil {
		t.Fatal("illegal plugin name accepted")
	}
}
