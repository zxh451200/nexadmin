package codegen

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodegenValidationCacheReusesResult(t *testing.T) {
	s := &Service{}
	calls := 0
	run := func() error {
		calls++
		return errors.New("compile boom")
	}
	if err := s.cachedCompile("k1", run); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("first call err = %v", err)
	}
	if err := s.cachedCompile("k1", run); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("cached call err = %v", err)
	}
	if calls != 1 {
		t.Fatalf("same key should compile once, got %d calls", calls)
	}
	_ = s.cachedCompile("k2", run)
	if calls != 2 {
		t.Fatalf("different key should compile again, got %d calls", calls)
	}
}

func TestCodegenValidationCacheEvictsOldest(t *testing.T) {
	s := &Service{valCache: map[string]validationCacheEntry{}}
	// 先塞满上限，再写一条触发淘汰：最老的那条应被挤掉，缓存大小不超过上限。
	for i := 0; i < validationCacheMax; i++ {
		_ = s.cachedCompile(string(rune('a'+i%26))+string(rune('0'+i/26)), func() error { return nil })
	}
	_ = s.cachedCompile("overflow", func() error { return nil })
	if len(s.valCache) > validationCacheMax {
		t.Fatalf("cache size = %d, want <= %d", len(s.valCache), validationCacheMax)
	}
	if _, ok := s.valCache["overflow"]; !ok {
		t.Fatal("newest entry should stay in cache")
	}
}

func TestRollbackInstallRestoresAndRemoves(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "go.mod"), []byte("module example.com/demo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEXADMIN_ROOT", root)
	modules := filepath.Join(root, "internal", "modules", "modules.go")
	if err := os.MkdirAll(filepath.Dir(modules), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(modules, []byte("old-modules\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	plan := &InstallPlan{
		Root: root,
		Files: []InstallFile{
			{Path: "internal/modules/demo/a.go", Action: "new", GeneratedHash: contentHash("gen-a"), Content: "gen-a"},
			{Path: "internal/modules/modules.go", Action: "overwrite", CurrentHash: contentHash("old-modules\n"), GeneratedHash: contentHash("new-modules\n"), Content: "new-modules\n"},
		},
	}
	if err := commitInstall(plan); err != nil {
		t.Fatalf("commitInstall: %v", err)
	}
	if plan.BackupDir == "" {
		t.Fatal("expected backup dir after install")
	}
	got, err := os.ReadFile(modules)
	if err != nil || string(got) != "new-modules\n" {
		t.Fatalf("modules.go after install = %q, err = %v", got, err)
	}

	res, err := (&Service{}).RollbackInstall(context.Background(), plan.BackupDir)
	if err != nil {
		t.Fatalf("RollbackInstall: %v", err)
	}
	if len(res.Removed) != 1 || res.Removed[0] != "internal/modules/demo/a.go" {
		t.Fatalf("removed = %v", res.Removed)
	}
	if len(res.Restored) != 1 || res.Restored[0] != "internal/modules/modules.go" {
		t.Fatalf("restored = %v", res.Restored)
	}
	if _, err := os.Stat(filepath.Join(root, "internal", "modules", "demo", "a.go")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("new file should be removed, stat err = %v", err)
	}
	got, err = os.ReadFile(modules)
	if err != nil || string(got) != "old-modules\n" {
		t.Fatalf("modules.go after rollback = %q, err = %v", got, err)
	}
}

func TestRollbackInstallSkipsFilesModifiedAfterInstall(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "go.mod"), []byte("module example.com/demo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEXADMIN_ROOT", root)
	plan := &InstallPlan{
		Root:  root,
		Files: []InstallFile{{Path: "internal/modules/demo/a.go", Action: "new", GeneratedHash: contentHash("gen-a"), Content: "gen-a"}},
	}
	if err := commitInstall(plan); err != nil {
		t.Fatalf("commitInstall: %v", err)
	}
	target := filepath.Join(root, "internal", "modules", "demo", "a.go")
	if err := os.WriteFile(target, []byte("user edited"), 0o644); err != nil {
		t.Fatal(err)
	}
	res, err := (&Service{}).RollbackInstall(context.Background(), plan.BackupDir)
	if err != nil {
		t.Fatalf("RollbackInstall: %v", err)
	}
	if len(res.Skipped) != 1 || len(res.Removed) != 0 {
		t.Fatalf("res = %+v", res)
	}
	if got, err := os.ReadFile(target); err != nil || string(got) != "user edited" {
		t.Fatalf("modified file must be kept, got %q err = %v", got, err)
	}
}

func TestRollbackInstallRejectsForeignBackupDir(t *testing.T) {
	if _, err := validBackupDir("/etc"); err == nil {
		t.Fatal("expected /etc to be rejected")
	}
	dir := t.TempDir() // 不带 nexadmin-codegen-backup- 前缀
	if _, err := validBackupDir(dir); err == nil {
		t.Fatal("expected unprefixed temp dir to be rejected")
	}
	if _, err := validBackupDir("relative/path"); err == nil {
		t.Fatal("expected relative path to be rejected")
	}
}
