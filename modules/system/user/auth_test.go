package user

import (
	"testing"

	"nexadmin/core/tenant"
	"nexadmin/pkg/idgen"
)

func TestPackageMenuRestricted(t *testing.T) {
	cases := []struct {
		name string
		info *tenant.Info
		want bool
	}{
		{"未安装租户插件或租户不存在", nil, false},
		{"套餐显式不限制菜单", &tenant.Info{MenuUnrestricted: true}, false},
		{"不限制菜单且带菜单ID仍放行", &tenant.Info{MenuUnrestricted: true, MenuIDs: []idgen.ID{1}}, false},
		{"空菜单必须 fail-closed 收窄", &tenant.Info{MenuUnrestricted: false}, true},
		{"勾选菜单按菜单收窄", &tenant.Info{MenuUnrestricted: false, MenuIDs: []idgen.ID{1}}, true},
	}
	for _, c := range cases {
		if got := packageMenuRestricted(c.info); got != c.want {
			t.Errorf("%s: packageMenuRestricted=%v, want %v", c.name, got, c.want)
		}
	}
}
