package tenant

import (
	"testing"
	"time"

	"nexadmin/pkg/idgen"
)

func TestStateAt(t *testing.T) {
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		name string
		info *Info
		at   time.Time
		want State
	}{
		{"nil 不受管", nil, base, StateActive},
		{"永不过期", &Info{}, base.AddDate(10, 0, 0), StateActive},
		{"未到期", &Info{ExpireAt: base.Add(time.Hour)}, base, StateActive},
		{"刚好到期仍有效", &Info{ExpireAt: base}, base, StateActive},
		{"已过期无宽限", &Info{ExpireAt: base}, base.Add(time.Hour), StateExpired},
		{"宽限期内放行", &Info{ExpireAt: base, GraceDays: 3}, base.Add(48 * time.Hour), StateGrace},
		{"宽限期满拒绝", &Info{ExpireAt: base, GraceDays: 3}, base.Add(72*time.Hour + time.Second), StateExpired},
		{"已停用优先", &Info{Status: StatusSuspended, ExpireAt: base.Add(time.Hour)}, base, StateSuspended},
		{"状态过期优先", &Info{Status: StatusExpired, GraceDays: 30}, base, StateExpired},
	}
	for _, c := range cases {
		if got := c.info.StateAt(c.at); got != c.want {
			t.Errorf("%s: StateAt = %v, want %v", c.name, got, c.want)
		}
	}
	if !StateActive.Allowed() || !StateGrace.Allowed() || StateExpired.Allowed() || StateSuspended.Allowed() {
		t.Error("Allowed 判定不符")
	}
}

func TestDaysLeft(t *testing.T) {
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	if _, ok := (&Info{}).DaysLeft(base); ok {
		t.Error("零值 ExpireAt 应返回 ok=false")
	}
	if _, ok := (*Info)(nil).DaysLeft(base); ok {
		t.Error("nil Info 应返回 ok=false")
	}
	cases := []struct {
		at   time.Time
		want int
	}{
		{base, 0},
		{base.Add(-time.Hour), 1},              // 不足一天向上取整
		{base.Add(-24 * time.Hour), 1},         // 整一天
		{base.Add(-25 * time.Hour), 2},         // 一天多 → 两天
		{base.Add(24 * time.Hour), -1},         // 已过期
		{base.Add(-365 * 24 * time.Hour), 365}, // 一年
	}
	info := &Info{ExpireAt: base}
	for _, c := range cases {
		got, ok := info.DaysLeft(c.at)
		if !ok || got != c.want {
			t.Errorf("DaysLeft(%v) = %d,%v want %d", c.at, got, ok, c.want)
		}
	}
}

func TestExpireSoon(t *testing.T) {
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	info := &Info{ExpireAt: base, WarnDays: 15}
	if _, ok := info.ExpireSoon(base.Add(-10 * 24 * time.Hour)); !ok {
		t.Error("剩 10 天、提醒窗口 15 天应提醒")
	}
	if _, ok := info.ExpireSoon(base.Add(-20 * 24 * time.Hour)); ok {
		t.Error("剩 20 天超出提醒窗口不应提醒")
	}
	if _, ok := (&Info{ExpireAt: base}).ExpireSoon(base); ok {
		t.Error("WarnDays=0 表示关闭提醒")
	}
	if _, ok := (&Info{Status: StatusSuspended, ExpireAt: base, WarnDays: 15}).ExpireSoon(base.Add(-time.Hour)); ok {
		t.Error("停用租户不提醒")
	}
	// 宽限期内仍提醒（天数 ≤ 0）
	grace := &Info{ExpireAt: base, GraceDays: 3, WarnDays: 15}
	if n, ok := grace.ExpireSoon(base.Add(24 * time.Hour)); !ok || n != -1 {
		t.Errorf("宽限期内应提醒且天数为负: %d %v", n, ok)
	}
}

func TestPlatformPerm(t *testing.T) {
	for _, p := range []string{"dashboard:view", "profile:update", "about:list", "message:list", "job:list", "tenantSelf:profile"} {
		if !PlatformPerm(p) {
			t.Errorf("%q 应属平台级权限", p)
		}
	}
	for _, p := range []string{"user:list", "role:update", "dashboardx:view", ""} {
		if PlatformPerm(p) {
			t.Errorf("%q 不应属平台级权限", p)
		}
	}
}

func TestAllowedPermsAndIntersect(t *testing.T) {
	menu, btn, other := idgen.ID(101), idgen.ID(102), idgen.ID(103)
	nodes := []MenuNode{
		{ID: menu, Type: "menu", Perm: "user:list"},
		{ID: btn, ParentID: menu, Type: "button", Perm: "user:create"},
		{ID: other, Type: "menu", Perm: "role:list"},
		{ID: idgen.ID(104), Type: "dir", Perm: ""},
		{ID: idgen.ID(105), Type: "menu", Perm: "dashboard:view"},
	}
	allowed := AllowedPerms([]idgen.ID{menu}, nodes)
	if !allowed["user:list"] || !allowed["user:create"] || !allowed["dashboard:view"] {
		t.Errorf("套餐允许集不符: %v", allowed)
	}
	if allowed["role:list"] {
		t.Error("未勾选菜单的权限不应允许")
	}

	got := IntersectPerms([]string{"*"}, allowed)
	if len(got) != 3 {
		t.Errorf("* 应展开为 allowed 全部权限: %v", got)
	}
	got = IntersectPerms([]string{"user:*"}, allowed)
	if len(got) != 2 || got[0] != "user:create" || got[1] != "user:list" {
		t.Errorf("前缀通配应只保留匹配权限: %v", got)
	}
	got = IntersectPerms([]string{"role:list", "user:list"}, allowed)
	if len(got) != 1 || got[0] != "user:list" {
		t.Errorf("交集不符: %v", got)
	}
	if got := IntersectPerms(nil, allowed); len(got) != 0 {
		t.Errorf("空输入应返回空: %v", got)
	}
}
