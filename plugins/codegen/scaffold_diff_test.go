package codegen

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodegenDefineIDFieldAndSubTable(t *testing.T) {
	def := TableDef{
		Name: "order", Tenant: true, Migration: "002",
		Fields: []FieldDef{
			{Name: "title", Kind: KindString, Length: 80, Required: true},
			{Name: "customer_id", Kind: KindID, Required: false},
		},
	}
	td, err := def.normalize()
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	sql := td.migrationSQL("mysql")
	if !strings.Contains(sql, "customer_id BIGINT NOT NULL") {
		t.Errorf("id field should map to BIGINT NOT NULL, got:\n%s", sql)
	}
	a, err := analyze(td.table, td.rawColumns())
	if err != nil {
		t.Fatalf("analyze: %v", err)
	}
	sub, err := buildSubSpec(a, "customer_id", nil, "Order")
	if err != nil {
		t.Fatalf("buildSubSpec: %v", err)
	}
	if sub.FK != "customer_id" || sub.Table != "biz_order" {
		t.Errorf("unexpected sub spec: %+v", sub)
	}
	// id 字段名必须以 _id 结尾
	bad := TableDef{Name: "x", Migration: "001", Fields: []FieldDef{{Name: "owner", Kind: KindID}}}
	if _, err := bad.normalize(); err == nil {
		t.Fatal("expected id field without _id suffix to be rejected")
	}
}

func TestNextMigrationNumberReadsAllEngines(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "migrations", "business", "mysql")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"001_biz_a.sql", "007_biz_b.sql", "readme.md"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("--"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if got := nextMigration(root, 0); got != "008" {
		t.Errorf("nextMigration = %q, want 008", got)
	}
	if got := nextMigration(root, 10); got != "011" {
		t.Errorf("nextMigration(after=10) = %q, want 011", got)
	}
}

func TestUnifiedDiff(t *testing.T) {
	old := "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\n"
	next := "line1\nline2\nline3\nline4\nline5\nline6\nline7\nchanged\nline9\n"
	d := unifiedDiff("internal/modules/modules.go", old, next)
	if !strings.Contains(d, "--- a/internal/modules/modules.go") || !strings.Contains(d, "+++ b/internal/modules/modules.go") {
		t.Fatalf("missing diff header:\n%s", d)
	}
	if !strings.Contains(d, "-line8") || !strings.Contains(d, "+changed") || !strings.Contains(d, "+line9") {
		t.Errorf("diff missing expected changes:\n%s", d)
	}
	if unifiedDiff("x", old, old) != "" {
		t.Error("identical content should produce empty diff")
	}
}
