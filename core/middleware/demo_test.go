package middleware

import "testing"

func TestDemoRegistryAllowed(t *testing.T) {
	r := NewDemoRegistry(
		"POST /api/v1/auth/login",
		"post /api/v1/orders/", // 方法小写、带尾斜杠都要能匹配
		"POST /api/v1/pay/*",   // 前缀放行
		"",                     // 空条目、缺路径条目忽略
		"DELETE",
	)
	cases := []struct {
		method, path string
		want         bool
	}{
		{"POST", "/api/v1/auth/login", true},
		{"post", "/api/v1/auth/login", true},
		{"GET", "/api/v1/auth/login", false}, // 只读由 DemoMode 放行，这里不看方法以外的语义
		{"POST", "/api/v1/orders", true},
		{"POST", "/api/v1/orders/1", false},
		{"POST", "/api/v1/pay/refund", true},
		{"POST", "/api/v1/payments", false}, // 前缀不能误伤同前缀开头的其它路径
		{"DELETE", "/api/v1/users/1", false},
	}
	for _, c := range cases {
		if got := r.Allowed(c.method, c.path); got != c.want {
			t.Errorf("Allowed(%s %s) = %v, want %v", c.method, c.path, got, c.want)
		}
	}
	// nil 注册表（未装配演示模式）一律不放行
	var nilReg *DemoRegistry
	if nilReg.Allowed("POST", "/api/v1/auth/login") {
		t.Error("nil 注册表不应放行任何写请求")
	}
}
