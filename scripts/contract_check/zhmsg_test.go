package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeGoFile(t *testing.T, root, rel, content string) {
	t.Helper()
	p := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// F 类：响应里直接写中文字面量要被抓到；Wrap 里的日志细节、注释、测试文件、CLI 目录不算。
func TestCheckZhMsgs(t *testing.T) {
	root := t.TempDir()
	writeGoFile(t, root, "modules/x/a.go", `package x

func f(c *gin.Context) {
	response.BadRequest("x.bad", "中文参数")
	response.NotFound("x.none").WithMsg("中文提示")
	response.BadRequest("x.wrap").Wrap(fmt.Errorf("内部中文细节"))
	// response.NotFound("x.comment", "注释里的中文")
	response.BadRequest("x.ok")
	i18n.NewDetail("中文当 key")
	response.BadRequest("x.detail", i18n.NewDetail("x.some_key"))
}
`)
	writeGoFile(t, root, "modules/x/a_test.go", `package x

func TestF(t *testing.T) { response.BadRequest("x.t", "测试中文") }
`)
	writeGoFile(t, root, "cmd/cli/main.go", `package main

func main() { response.BadRequest("x.cli", "命令行中文") }
`)
	writeGoFile(t, root, "plugins/pay/mock.go", `package pay

func f() { response.NotFound("x.mock").WithMsg("mock: 渠道侧没有这笔授权") }
`)

	issues, scanned, err := checkZhMsgs(root)
	if err != nil {
		t.Fatalf("checkZhMsgs: %v", err)
	}
	if scanned != 1 { // 只扫 a.go：测试文件、cmd、豁免的 mock.go 都不扫
		t.Fatalf("扫描文件数 = %d, want 1", scanned)
	}
	if len(issues) != 3 {
		for _, is := range issues {
			t.Logf("%s %s %q", is.Loc, is.Call, is.Text)
		}
		t.Fatalf("问题数 = %d, want 3", len(issues))
	}
	want := []struct{ call, text string }{
		{"response.BadRequest", "中文参数"},
		{"WithMsg", "中文提示"},
		{"i18n.NewDetail", "中文当 key"},
	}
	for i, w := range want {
		if issues[i].Call != w.call || issues[i].Text != w.text {
			t.Errorf("第 %d 项 = %s %q, want %s %q", i, issues[i].Call, issues[i].Text, w.call, w.text)
		}
	}
	// 按文件与行号稳定排序
	for i := 1; i < len(issues); i++ {
		if issues[i-1].File > issues[i].File || (issues[i-1].File == issues[i].File && issues[i-1].Line > issues[i].Line) {
			t.Errorf("结果未按位置排序: %v", issues)
			break
		}
	}
	if !strings.HasSuffix(issues[0].File, "a.go") || issues[0].Line != 4 {
		t.Errorf("首项位置不符: %v", issues[0].Loc)
	}
}
