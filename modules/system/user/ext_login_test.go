package user

import (
	"testing"

	"nexadmin/core/auth"
)

func TestProfilePatchOnlyTouchesProfileFields(t *testing.T) {
	u := &User{Username: "local-name", Nickname: "旧昵称", Email: "old@example.com", Phone: "13800000000"}
	u.TenantID = 1
	patch, warnings := profilePatch(u, auth.ExternalIdentity{
		Username: "idp-name",
		Nickname: "新昵称",
		Email:    "NEW@Example.com",
		Phone:    "13900000000",
	})
	if len(warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", warnings)
	}
	if patch["nickname"] != "新昵称" || patch["email"] != "new@example.com" || patch["phone"] != "13900000000" {
		t.Fatalf("unexpected patch: %v", patch)
	}
	for _, k := range []string{"username", "status", "role", "password"} {
		if _, ok := patch[k]; ok {
			t.Fatalf("profile sync must not write %q", k)
		}
	}
}

func TestExternalProviderBinding(t *testing.T) {
	cases := []struct {
		name     string
		method   string
		key      string
		provider string
		legacy   string
		ok       bool
	}{
		{"空键按登录方式绑定", "ldap", "", "ldap", "", true},
		{"ldap 插件回填的方式名视为无来源作用域", "ldap", "ldap", "ldap", "", true},
		{"目录作用域保留来源键", "ldap", "ldap-42", "ldap-42", "", true},
		{"旧 ldap 用户键", "ldap", "ldapu-42", "ldapu-42", "ldap", true},
		{"旧 cas 用户键", "cas", "cas-42", "cas-42", "cas", true},
		{"跨方式旧键拒绝", "ldap", "cas-42", "", "", false},
		{"非法自定义键拒绝", "ldap", "custom", "", "", false},
		{"旧键格式非法拒绝", "ldap", "ldapu-abc", "", "", false},
	}
	for _, c := range cases {
		provider, legacy, ok := externalProviderBinding(c.method, c.key)
		if provider != c.provider || legacy != c.legacy || ok != c.ok {
			t.Errorf("%s: externalProviderBinding(%q,%q) = %q,%q,%v; want %q,%q,%v",
				c.name, c.method, c.key, provider, legacy, ok, c.provider, c.legacy, c.ok)
		}
	}
}

func TestProfilePatchIgnoresEmptyAndInvalidValues(t *testing.T) {
	u := &User{Nickname: "本地昵称", Email: "keep@example.com", Phone: "13800000000"}
	patch, warnings := profilePatch(u, auth.ExternalIdentity{Email: "not-an-email", Phone: "abc"})
	if len(patch) != 0 {
		t.Fatalf("empty/invalid values must not produce a patch: %v", patch)
	}
	if len(warnings) != 2 {
		t.Fatalf("want warnings for email and phone, got %v", warnings)
	}
	// 断言里没给的属性不覆盖本地值（空值不是删除）。
	patch, warnings = profilePatch(u, auth.ExternalIdentity{Nickname: "  ", Email: "", Phone: ""})
	if len(patch) != 0 || len(warnings) != 0 {
		t.Fatalf("empty identity must be a no-op, patch=%v warnings=%v", patch, warnings)
	}
}
