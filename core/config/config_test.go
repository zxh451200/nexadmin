package config

import "testing"

func TestValidSchedule(t *testing.T) {
	cases := map[string]bool{
		"":         true, // 空串表示未设置
		"00:00":    true,
		"23:59":    true,
		"08:30":    true,
		"8:30":     false, // 必须补零成两位小时
		"24:00":    false,
		"12:60":    false,
		"12:00:00": false,
		"abc":      false,
	}
	for s, want := range cases {
		if got := ValidSchedule(s); got != want {
			t.Errorf("ValidSchedule(%q) = %v, want %v", s, got, want)
		}
	}
}

func TestExpandEnv(t *testing.T) {
	t.Setenv("NEXADMIN_TEST_DB_PASS", "p@ss:123")
	got := ExpandEnv("pwd=${NEXADMIN_TEST_DB_PASS}&missing=${NEXADMIN_TEST_NOT_SET_XYZ}")
	if got != "pwd=p@ss:123&missing=" {
		t.Fatalf("ExpandEnv = %q", got)
	}
	// 只认 ${NAME} 形式，不带花括号的写法保持原样。
	if got := ExpandEnv("$NEXADMIN_TEST_DB_PASS ${1BAD}"); got != "$NEXADMIN_TEST_DB_PASS ${1BAD}" {
		t.Fatalf("unexpected non-brace expansion: %q", got)
	}
}

func TestValidateTrustedProxies(t *testing.T) {
	if err := ValidateTrustedProxies([]string{"127.0.0.1", " 10.0.0.0/8 ", "fd00::/8"}); err != nil {
		t.Fatalf("valid proxies rejected: %v", err)
	}
	for _, bad := range []string{"10.0.0.0/33", "not-an-ip", ""} {
		if err := ValidateTrustedProxies([]string{bad}); err == nil {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}
}

func TestRateLimitRuleDisabledOrUnknownReturnsZero(t *testing.T) {
	rl := RateLimit{Enabled: false, Login: Rule{Limit: 5}}
	if r := rl.Rule("login"); r.Limit != 0 {
		t.Fatalf("disabled rate limit must return zero rule, got %+v", r)
	}
	rl.Enabled = true
	if r := rl.Rule("login"); r.Limit != 5 {
		t.Fatalf("enabled login rule = %+v", r)
	}
	if r := rl.Rule("does_not_exist"); r.Limit != 0 {
		t.Fatalf("unknown rule name must return zero rule, got %+v", r)
	}
}
