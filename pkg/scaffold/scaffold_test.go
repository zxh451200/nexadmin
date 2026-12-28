package scaffold

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestUpdateModulesFileIdempotent(t *testing.T) {
	src := []byte("package modules\n\nimport (\n" + ModulesMarkBegin + "\n" + ModulesMarkEnd + "\n)\n")
	out, changed, err := UpdateModulesFile(src, "example.com/app/internal/modules/order")
	if err != nil || !changed {
		t.Fatalf("first update: changed=%v err=%v", changed, err)
	}
	if !strings.Contains(string(out), "\t_ \"example.com/app/internal/modules/order\"") {
		t.Fatalf("import not inserted:\n%s", out)
	}
	again, changed, err := UpdateModulesFile(out, "example.com/app/internal/modules/order")
	if err != nil || changed || string(again) != string(out) {
		t.Fatalf("second update should be a no-op: changed=%v err=%v", changed, err)
	}
	if _, _, err := UpdateModulesFile([]byte("package modules\n"), "x/y"); !errors.Is(err, ErrNoMarkers) {
		t.Errorf("expected ErrNoMarkers, got %v", err)
	}
}

func TestEnsureMainImport(t *testing.T) {
	src := []byte("package main\n\nimport (\n\t\"fmt\"\n)\n\nfunc main() { _ = fmt.Sprint }\n")
	out, changed, err := EnsureMainImport(src, "example.com/app/internal/modules")
	if err != nil || !changed {
		t.Fatalf("ensure: changed=%v err=%v", changed, err)
	}
	if !strings.Contains(string(out), `_ "example.com/app/internal/modules"`) {
		t.Fatalf("import not inserted:\n%s", out)
	}
	if _, changed, _ := EnsureMainImport(out, "example.com/app/internal/modules"); changed {
		t.Error("second ensure should be a no-op")
	}
}

func TestNextMigrationNumber(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "migrations", "business", "postgres")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "003_biz_x.sql"), []byte("--"), 0o644); err != nil {
		t.Fatal(err)
	}
	n, err := NextMigrationNumber(root)
	if err != nil || n != 4 {
		t.Fatalf("NextMigrationNumber = %d, %v; want 4", n, err)
	}
	if got := MigrationFile(4, "order"); got != "004_order.sql" {
		t.Errorf("MigrationFile = %q", got)
	}
}
