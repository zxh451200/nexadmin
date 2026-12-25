package openapi

import (
	"strings"
	"testing"
)

func TestCanonicalQuerySortsKeysAndValues(t *testing.T) {
	got, err := CanonicalQuery("b=2&a=hello world&b=1")
	if err != nil {
		t.Fatal(err)
	}
	want := "a=hello+world&b=1&b=2"
	if got != want {
		t.Fatalf("CanonicalQuery = %q, want %q", got, want)
	}
	if got, err := CanonicalQuery(""); err != nil || got != "" {
		t.Fatalf("empty query = %q, %v", got, err)
	}
}

func TestSignAndVerifySignature(t *testing.T) {
	secret, method, path, rawQuery := "s3cr3t", "post", "/api/v1/users", "page=1&size=20"
	body := []byte(`{"name":"张三"}`)
	ts, nonce := "1766000000", "abc123"

	sig, err := Sign(secret, method, path, rawQuery, body, ts, nonce)
	if err != nil {
		t.Fatal(err)
	}
	if !VerifySignature(secret, method, path, rawQuery, body, ts, nonce, sig) {
		t.Fatal("valid signature rejected")
	}
	// hex 解码不区分大小写，客户端传大写 hex 也应通过。
	if !VerifySignature(secret, "POST", path, "size=20&page=1", body, ts, nonce, strings.ToUpper(sig)) {
		t.Fatal("query order or hex case must not affect signature")
	}

	cases := []struct {
		name, secret, method, path, query string
		body                              []byte
	}{
		{"wrong secret", "other", method, path, rawQuery, body},
		{"changed method", secret, "GET", path, rawQuery, body},
		{"changed path", secret, method, "/api/v1/roles", rawQuery, body},
		{"changed query", secret, method, path, "page=2&size=20", body},
		{"changed body", secret, method, path, rawQuery, []byte(`{"name":"李四"}`)},
	}
	for _, tc := range cases {
		if VerifySignature(tc.secret, tc.method, tc.path, tc.query, tc.body, ts, nonce, sig) {
			t.Errorf("%s: signature should not match", tc.name)
		}
	}
	// 非 hex 输入直接拒绝，不 panic。
	if VerifySignature(secret, method, path, rawQuery, body, ts, nonce, "zz-not-hex") {
		t.Fatal("non-hex signature must be rejected")
	}
}

func TestParseAllowEntryAndIPAllowed(t *testing.T) {
	entry, ok := ParseAllowEntry(" 192.168.1.7/24 ")
	if !ok || entry != "192.168.1.0/24" {
		t.Fatalf("ParseAllowEntry CIDR = %q, %v", entry, ok)
	}
	for _, bad := range []string{"", "999.1.1.1", "10.0.0.0/33", "host.example.com"} {
		if _, ok := ParseAllowEntry(bad); ok {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}

	allow := []string{"10.0.0.0/8", "1.2.3.4"}
	if !IPAllowed(nil, "anything") {
		t.Fatal("empty allow list means unrestricted")
	}
	for _, ip := range []string{"10.1.2.3", "1.2.3.4", "1.2.3.4:8080", "::ffff:1.2.3.4"} {
		if !IPAllowed(allow, ip) {
			t.Errorf("%s should be allowed", ip)
		}
	}
	for _, ip := range []string{"11.0.0.1", "1.2.3.5", "not-an-ip", ""} {
		if IPAllowed(allow, ip) {
			t.Errorf("%s should not be allowed", ip)
		}
	}
}

func TestPATTokenFormat(t *testing.T) {
	plain, hash, prefix := NewPATToken()
	if !IsPATFormat(plain) {
		t.Fatalf("NewPATToken produced non-conforming token %q", plain)
	}
	if HashToken(plain) != hash || prefix != plain[:8] {
		t.Fatal("hash and prefix must match plain token")
	}
	for _, bad := range []string{"nxp_short", strings.ToUpper(TokenPrefix) + RandString(32), TokenPrefix + RandString(31) + "-"} {
		if IsPATFormat(bad) {
			t.Fatalf("%q should not pass PAT format check", bad)
		}
	}
}

// 令牌能不能碰某个接口按「段边界」判断：/authors 不是 /auth，但路径穿越归一化后仍是 /auth。
func TestTokenAndAppCallableBoundaries(t *testing.T) {
	patNo := []string{"auth/login", "/auth/login", "../auth/login", "profile/tokens", "profile/tokens/123", "oauth/authorize", "openapi/audits"}
	for _, rel := range patNo {
		if TokenCallable(rel) {
			t.Errorf("PAT must not call %q", rel)
		}
	}
	for _, rel := range []string{"users", "authors", "profile/tokens_info", "roles/list"} {
		if !TokenCallable(rel) {
			t.Errorf("PAT should be able to call %q", rel)
		}
	}
	appNo := []string{"profile/me", "openapi/apps/1", "settings/site", "plugins", "sso/config"}
	for _, rel := range appNo {
		if AppCallable(rel) {
			t.Errorf("App token must not call %q", rel)
		}
	}
	if !AppCallable("openapi/apps_public") || !AppCallable("users/list") {
		t.Fatal("normal business endpoints must be callable by app tokens")
	}
}

func TestValidateRateLimit(t *testing.T) {
	if err := ValidateRateLimit(0, 60); err != nil {
		t.Fatalf("zero limit means unlimited, got %v", err)
	}
	if err := ValidateRateLimit(MaxRateLimit+1, 60); err == nil || err.Key != "openapi.rate_limit_invalid" {
		t.Fatalf("expected rate_limit_invalid, got %v", err)
	}
	if err := ValidateRateLimit(10, 0); err == nil || err.Key != "openapi.rate_window_invalid" {
		t.Fatalf("expected rate_window_invalid, got %v", err)
	}
	if err := ValidateRateLimit(10, MaxRateWindowSec+1); err == nil {
		t.Fatal("window above max must be rejected")
	}
}
