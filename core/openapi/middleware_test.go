package openapi

import "testing"

// 令牌 / 开放应用不能调用的路径是防提权的安全边界，规则改了要能立刻被这里拦住。
func TestTokenCallable(t *testing.T) {
	for _, p := range []string{
		"/auth/login", "/auth/refresh", "/profile/tokens", "/profile/tokens/1",
		"/oauth/authorize", "/mcp/confirmations", "/openapi/audits",
		"/users/../auth/login", // 路径穿越要按清理后的路径判定
	} {
		if TokenCallable(p) {
			t.Errorf("%q 不应允许个人访问令牌调用", p)
		}
	}
	for _, p := range []string{"/users", "/users/1", "/orders/list", "/authx"} {
		if !TokenCallable(p) {
			t.Errorf("%q 应允许个人访问令牌调用", p)
		}
	}
}

func TestAppCallable(t *testing.T) {
	for _, p := range []string{
		"/auth/login", "/profile", "/profile/tokens", "/ws/ticket",
		"/openapi/apps", "/openapi/apps/1", "/sso/start", "/settings", "/configs",
		"/plugins/install", "/recycle", "/online-users", "/audit",
		"/users/../openapi/apps",
	} {
		if AppCallable(p) {
			t.Errorf("%q 不应允许开放应用调用", p)
		}
	}
	for _, p := range []string{"/users", "/orders/1", "/customers/list"} {
		if !AppCallable(p) {
			t.Errorf("%q 应允许开放应用调用", p)
		}
	}
}
