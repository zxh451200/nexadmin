package plugin

import (
	"strings"
	"testing"
)

// 一份最小合法清单，测试里按需拼上要校验的字段。
const baseManifest = "id: demo\nname: 演示\nversion: 1.0.0\nedition: free\n"

func TestParseManifestNormalizesRootParent(t *testing.T) {
	m, err := ParseManifest([]byte(baseManifest + `menus:
  - type: menu
    title: 首页
    path: /demo
    perm: demo:list
    parent: /
`))
	if err != nil {
		t.Fatal(err)
	}
	if m.Menus[0].Parent != "" {
		t.Fatalf("parent: / 应归一化为空，实得 %q", m.Menus[0].Parent)
	}
	if m.Menus[0].Code() != "demo:list" {
		t.Fatalf("菜单键应取权限码，实得 %q", m.Menus[0].Code())
	}
}

func TestParseManifestRejectsBadFields(t *testing.T) {
	cases := []struct {
		name string
		yaml string
		want string
	}{
		{"id 非法", "id: Bad_ID\nname: 演示\nversion: 1.0.0\nedition: free\n", "id"},
		{"name 为空", "id: demo\nversion: 1.0.0\nedition: free\n", "name"},
		{"版本非 SemVer", "id: demo\nname: 演示\nversion: abc\nedition: free\n", "SemVer"},
		{"edition 非法", "id: demo\nname: 演示\nversion: 1.0.0\nedition: enterprise\n", "edition"},
		{"未知字段", baseManifest + "unknown_key: 1\n", "解析失败"},
		{"权限码前缀不符", baseManifest + "menus:\n  - type: menu\n    title: 首页\n    path: /demo\n    perm: other:list\n", "权限码"},
		{"菜单缺 path", baseManifest + "menus:\n  - type: menu\n    title: 首页\n    perm: demo:list\n", "path"},
		{"重复菜单键", baseManifest + "menus:\n  - type: button\n    title: a\n    perm: demo:add\n  - type: button\n    title: b\n    perm: demo:add\n", "重复"},
	}
	for _, c := range cases {
		if _, err := ParseManifest([]byte(c.yaml)); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: err = %v, want 含 %q", c.name, err, c.want)
		}
	}
}
