package migrate

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// 迁移发现：scope 按声明顺序、scope 内按文件名排序；只收 .sql；
// mariadb 没有专属目录时回退 mysql；Required 决定目录缺失是报错还是跳过。
func TestDiscoverOrderAndFallback(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "mysql", "002_b.sql"), "SELECT 2;")
	writeFile(t, filepath.Join(root, "mysql", "001_a.sql"), "SELECT 1;")
	writeFile(t, filepath.Join(root, "mysql", "notes.txt"), "ignored")
	writeFile(t, filepath.Join(root, "mysql", "sub", "003_c.sql"), "SELECT 3;")

	bizRoot := t.TempDir()
	writeFile(t, filepath.Join(bizRoot, "mysql", "001_biz.sql"), "SELECT 'biz';")

	sources := []Source{
		{Scope: ScopeFramework, Root: root, Required: true},
		{Scope: ScopeBusiness, Root: bizRoot, Required: false},
	}
	files, err := Discover("mysql", sources)
	if err != nil {
		t.Fatalf("Discover: %v", err)
	}
	var names []string
	for _, f := range files {
		names = append(names, f.Scope+"/"+f.Name)
	}
	want := []string{"framework/001_a.sql", "framework/002_b.sql", "business/001_biz.sql"}
	if strings.Join(names, ",") != strings.Join(want, ",") {
		t.Fatalf("发现顺序 = %v, want %v", names, want)
	}
	if files[0].Checksum != Checksum("SELECT 1;") || files[0].SQL != "SELECT 1;" {
		t.Fatalf("校验值/内容不符: %+v", files[0])
	}

	// mariadb 无专属目录 → 回退 mysql
	files, err = Discover("mariadb", sources)
	if err != nil || len(files) != 3 {
		t.Fatalf("mariadb 回退 mysql 失败: %v %d", err, len(files))
	}
	// 有专属目录时优先用专属目录
	writeFile(t, filepath.Join(root, "mariadb", "001_maria.sql"), "SELECT 'm';")
	files, err = Discover("mariadb", sources)
	if err != nil || len(files) != 2 || files[0].Name != "001_maria.sql" {
		t.Fatalf("mariadb 专属目录未生效: %v %+v", err, files)
	}
}

func TestDiscoverRequiredMissing(t *testing.T) {
	empty := t.TempDir()
	if _, err := Discover("mysql", []Source{{Scope: ScopeFramework, Root: empty, Required: true}}); err == nil {
		t.Fatal("Required 目录缺失应报错")
	}
	files, err := Discover("mysql", []Source{{Scope: ScopeBusiness, Root: empty, Required: false}})
	if err != nil || len(files) != 0 {
		t.Fatalf("非 Required 目录缺失应跳过: %v %d", err, len(files))
	}
}

func TestChecksumNormalizesNewlines(t *testing.T) {
	if Checksum("a\r\nb") != Checksum("a\nb") {
		t.Fatal("CRLF 与 LF 的校验值应一致")
	}
	if Checksum("a\nb") == Checksum("a\nb ") {
		t.Fatal("内容变化应改变校验值")
	}
}

func TestSplitForEngine(t *testing.T) {
	cases := []struct {
		name   string
		engine string
		sql    string
		want   []string
	}{
		{"两条普通语句", "mysql", "SELECT 1; SELECT 2;", []string{"SELECT 1", "SELECT 2"}},
		{"行注释与块注释被剔除", "mysql", "-- 注释\nSELECT 1; /* 块注释 */ SELECT 2;", []string{"SELECT 1", "SELECT 2"}},
		{"MySQL # 注释", "mysql", "# 注释\nSELECT 1;", []string{"SELECT 1"}},
		{"引号内分号不切", "mysql", "INSERT INTO t VALUES ('a;b');", []string{"INSERT INTO t VALUES ('a;b')"}},
		{"MySQL 可执行注释保留", "mysql", "/*!50000 SELECT 1 */;", []string{"/*!50000 SELECT 1 */"}},
		{"Postgres dollar quote 内分号不切", "postgres",
			"INSERT INTO t VALUES ($$a;b$$);",
			[]string{"INSERT INTO t VALUES ($$a;b$$)"}},
		{"Postgres 嵌套块注释", "postgres", "/* a /* b */ c */ SELECT 1;", []string{"SELECT 1"}},
		{"Postgres 双引号标识符", "postgres", `CREATE TABLE "a;b" (id int);`, []string{`CREATE TABLE "a;b" (id int)`}},
		{"末尾无分号", "mysql", "SELECT 1", []string{"SELECT 1"}},
		{"空文件", "mysql", "  \n -- nothing\n", nil},
	}
	for _, c := range cases {
		got, err := SplitForEngine(c.engine, c.sql)
		if err != nil {
			t.Errorf("%s: 意外失败 %v", c.name, err)
			continue
		}
		if strings.Join(got, "|") != strings.Join(c.want, "|") {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestSplitForEngineRejects(t *testing.T) {
	cases := []struct {
		name   string
		engine string
		sql    string
		want   string
	}{
		{"DELIMITER 指令", "mysql", "DELIMITER $$\nSELECT 1$$\nDELIMITER ;", "DELIMITER"},
		{"存储过程体", "mysql", "CREATE PROCEDURE p() BEGIN SELECT 1; END;", "存储过程"},
		{"不支持的引擎", "sqlite", "SELECT 1;", "不支持的 SQL 分词引擎"},
		{"未闭合的单引号", "mysql", "SELECT 'abc", "未闭合"},
		{"未闭合的块注释", "mysql", "SELECT 1; /* x", "未闭合"},
		{"未闭合的 dollar quote", "postgres", "SELECT $$abc", "未闭合"},
	}
	for _, c := range cases {
		_, err := SplitForEngine(c.engine, c.sql)
		if err == nil {
			t.Errorf("%s: 应当拒绝", c.name)
			continue
		}
		if !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: 错误信息应含 %q，实得 %q", c.name, c.want, err.Error())
		}
	}
}

// Split 是无引擎旧入口：失败时返回 nil 而不是错误。
func TestSplitLegacyReturnsNilOnError(t *testing.T) {
	if got := Split("SELECT 1;"); len(got) != 1 || got[0] != "SELECT 1" {
		t.Fatalf("Split = %q", got)
	}
	if got := Split("DELIMITER $$"); got != nil {
		t.Fatalf("出错时 Split 应返回 nil，实得 %q", got)
	}
}
