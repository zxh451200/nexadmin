package security

import (
	"errors"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"

	"go.uber.org/zap"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

func requireSecurityErrorKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("expected error key %q, got %q", key, re.Key)
	}
}

func TestNormalizeCIDRAndParseClientIP(t *testing.T) {
	valid := map[string]string{
		" 192.168.1.7 ":       "192.168.1.7/32",
		"192.168.1.7/24":      "192.168.1.0/24",
		"2001:db8::1":         "2001:db8::1/128",
		"2001:db8::1/64":      "2001:db8::/64",
		"::ffff:10.0.0.1":     "10.0.0.1/32",
		"::ffff:10.0.0.0/120": "10.0.0.0/24",
		"0.0.0.0/0":           "0.0.0.0/0",
		"2001:0db8:0000::/48": "2001:db8::/48",
	}
	for in, want := range valid {
		p, err := normalizeCIDR(in)
		if err != nil || p.String() != want {
			t.Errorf("normalizeCIDR(%q) = %q, %v; want %q", in, p.String(), err, want)
		}
	}
	bad := []string{
		"", "   ", strings.Repeat("a", 65), "not-an-ip", "1.2.3.4/33",
		"fe80::1%eth0", "::ffff:0:0/80",
	}
	for _, in := range bad {
		if p, err := normalizeCIDR(in); err == nil {
			t.Errorf("normalizeCIDR(%q) unexpectedly succeeded: %s", in, p)
		}
	}

	for in, want := range map[string]string{
		" 1.2.3.4 ":      "1.2.3.4",
		"::ffff:1.2.3.4": "1.2.3.4",
		"fe80::1%eth0":   "fe80::1",
	} {
		got, ok := parseClientIP(in)
		if !ok || got.String() != want {
			t.Errorf("parseClientIP(%q) = %s, %v; want %s", in, got, ok, want)
		}
	}
	for _, in := range []string{"", "1.2.3.4:80", "localhost"} {
		if got, ok := parseClientIP(in); ok {
			t.Errorf("parseClientIP(%q) = %s, true; want false", in, got)
		}
	}
}

func mustRuleView(t *testing.T, action, scope, cidr string, enabled bool) ruleView {
	t.Helper()
	p, err := normalizeCIDR(cidr)
	if err != nil {
		t.Fatalf("normalizeCIDR(%q): %v", cidr, err)
	}
	return ruleView{Action: action, Scope: scope, Prefix: p, Enabled: enabled}
}

func TestDecideAndAllowLogin(t *testing.T) {
	ip10 := netip.MustParseAddr("10.0.0.5")
	ipPublic := netip.MustParseAddr("8.8.8.8")

	// 没有启用规则时放行。
	if !decide(nil, ScopeAll, ip10, true) {
		t.Fatal("no rules should allow")
	}
	// 只有 allow 规则：必须命中。
	allowOnly := []ruleView{mustRuleView(t, ActionAllow, ScopeAll, "10.0.0.0/24", true)}
	if !decide(allowOnly, ScopeAll, ip10, true) {
		t.Fatal("allow rule should match 10.0.0.5")
	}
	if decide(allowOnly, ScopeAll, ipPublic, true) {
		t.Fatal("allow rule should reject 8.8.8.8")
	}
	// deny 优先于 allow。
	both := append(append([]ruleView{}, allowOnly...), mustRuleView(t, ActionDeny, ScopeAll, "10.0.0.5", true))
	if decide(both, ScopeAll, ip10, true) {
		t.Fatal("deny should win over allow")
	}
	// 停用规则不参与，作用范围不匹配的规则不参与。
	disabledDeny := []ruleView{
		mustRuleView(t, ActionAllow, ScopeAll, "10.0.0.0/24", true),
		mustRuleView(t, ActionDeny, ScopeAll, "10.0.0.5", false),
	}
	if !decide(disabledDeny, ScopeAll, ip10, true) {
		t.Fatal("disabled deny rule should be ignored")
	}
	superScope := []ruleView{mustRuleView(t, ActionAllow, ScopeSuper, "10.0.0.0/24", true)}
	if !decide(superScope, ScopeAll, ip10, true) {
		t.Fatal("super rule should not apply to all scope")
	}
	// 无法解析的 IP：没有 allow 规则则放行，有 allow 规则则拒绝。
	if !decide(nil, ScopeAll, netip.Addr{}, false) {
		t.Fatal("unknown ip with no rules should allow")
	}
	if decide(allowOnly, ScopeAll, netip.Addr{}, false) {
		t.Fatal("unknown ip with allow rules should deny")
	}

	rules := []ruleView{
		mustRuleView(t, ActionAllow, ScopeAll, "10.0.0.0/24", true),
		mustRuleView(t, ActionDeny, ScopeSuper, "10.0.0.5", true),
	}
	if !allowLogin(rules, "10.0.0.5", false) {
		t.Fatal("non-super should ignore super rules")
	}
	if allowLogin(rules, "10.0.0.5", true) {
		t.Fatal("super should be blocked by super deny rule")
	}
	if allowLogin(rules, "8.8.8.8", false) {
		t.Fatal("ip outside allow list should be rejected")
	}
}

func TestValidateRuleAndViewsOf(t *testing.T) {
	s := &Service{}
	got, err := s.validateRule(RuleForm{Action: ActionAllow, Scope: ScopeAll, CIDR: " 10.0.0.7 ", Remark: "office"})
	if err != nil || got != "10.0.0.7/32" {
		t.Fatalf("validateRule = %q, %v", got, err)
	}
	bad := []struct {
		form RuleForm
		key  string
	}{
		{RuleForm{Action: "block", Scope: ScopeAll, CIDR: "10.0.0.1"}, "security.action_invalid"},
		{RuleForm{Action: ActionAllow, Scope: "tenant", CIDR: "10.0.0.1"}, "security.scope_invalid"},
		{RuleForm{Action: ActionAllow, Scope: ScopeAll, CIDR: "10.0.0.1", Remark: strings.Repeat("字", 201)}, "security.remark_too_long"},
		{RuleForm{Action: ActionAllow, Scope: ScopeAll, CIDR: "nope"}, "security.cidr_invalid"},
	}
	for _, c := range bad {
		if _, err := s.validateRule(c.form); err != nil {
			requireSecurityErrorKey(t, err, c.key)
		} else {
			t.Errorf("validateRule(%+v) expected %s", c.form, c.key)
		}
	}

	rows := []IPRule{
		{Action: ActionAllow, Scope: ScopeAll, CIDR: "10.0.0.0/24", Enabled: true},
		{Action: ActionDeny, Scope: ScopeAll, CIDR: "bad-cidr", Enabled: true}, // 脏数据应跳过
		{Action: ActionDeny, Scope: ScopeSuper, CIDR: "192.168.1.1", Enabled: false},
	}
	views := viewsOf(rows, zap.NewNop())
	if len(views) != 2 {
		t.Fatalf("viewsOf skipped invalid = %d, want 2", len(views))
	}
	if views[0].Action != ActionAllow || views[0].Prefix.String() != "10.0.0.0/24" || !views[0].Enabled {
		t.Fatalf("views[0] = %+v", views[0])
	}
	if views[1].Action != ActionDeny || views[1].Prefix.String() != "192.168.1.1/32" || views[1].Enabled {
		t.Fatalf("views[1] = %+v", views[1])
	}
}

func TestTOTPAndRecoveryHelpers(t *testing.T) {
	// RFC 4226/6238 测试密钥："12345678901234567890" 的 base32。
	secret := "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	key := []byte("12345678901234567890")
	for counter, want := range map[uint64]string{0: "755224", 1: "287082", 2: "359152"} {
		if got := hotp(key, counter, 6); got != want {
			t.Errorf("hotp(%d) = %s, want %s", counter, got, want)
		}
	}
	if got := hotp(key, 1, 8); got != "94287082" {
		t.Fatalf("hotp 8 digits = %s, want 94287082", got)
	}
	// 小写、带空白的密钥也能解码。
	if got, err := totpCode(" "+strings.ToLower(secret)+" ", 1); err != nil || got != "287082" {
		t.Fatalf("totpCode normalizes secret = %s, %v", got, err)
	}
	if _, err := totpCode("not-base32!", 1); err == nil {
		t.Fatal("bad secret should fail")
	}
	if _, err := totpCode(secret, -1); err == nil {
		t.Fatal("negative step should fail")
	}

	now := time.Unix(59, 0) // step = 1
	for step, wantHit := range map[int64]bool{0: true, 1: true, 2: true, 3: false} {
		code, err := totpCode(secret, step)
		if err != nil {
			t.Fatalf("totpCode(%d): %v", step, err)
		}
		hit, ok := matchTOTP(secret, code, now)
		if ok != wantHit {
			t.Errorf("matchTOTP step %d = (%d,%v), want hit=%v", step, hit, ok, wantHit)
		}
		if ok && hit != step {
			t.Errorf("matchTOTP step %d returned hit step %d", step, hit)
		}
	}
	if _, ok := matchTOTP(secret, " 287082 ", now); !ok {
		t.Fatal("code with surrounding spaces should match")
	}
	for _, code := range []string{"", "12345", "1234567", "12a456", "abcdef"} {
		if _, ok := matchTOTP(secret, code, now); ok {
			t.Errorf("matchTOTP(%q) should reject bad format", code)
		}
	}

	sec, err := newSecret()
	if err != nil || len(sec) != 32 {
		t.Fatalf("newSecret = %q, %v", sec, err)
	}
	if _, err := b32.DecodeString(sec); err != nil {
		t.Fatalf("newSecret is not base32: %v", err)
	}
	if sec2, _ := newSecret(); sec2 == sec {
		t.Fatal("two generated secrets should differ")
	}

	uri, err := url.Parse(otpauthURI("ABCD1234", "alice@example.com"))
	if err != nil {
		t.Fatalf("otpauthURI invalid: %v", err)
	}
	if uri.Scheme != "otpauth" || uri.Host != "totp" || !strings.Contains(uri.Path, "NexAdmin:") ||
		!strings.Contains(uri.Path, "alice@example.com") {
		t.Fatalf("otpauthURI = %s", uri.String())
	}
	q := uri.Query()
	if q.Get("secret") != "ABCD1234" || q.Get("issuer") != issuerName || q.Get("algorithm") != "SHA1" ||
		q.Get("digits") != "6" || q.Get("period") != "30" {
		t.Fatalf("otpauthURI query = %v", q)
	}

	if got := normRecovery(" AB-CD ef "); got != "abcdef" {
		t.Fatalf("normRecovery = %q", got)
	}
	codes, err := newRecoveryCodes()
	if err != nil || len(codes) != recoveryCount {
		t.Fatalf("newRecoveryCodes = %d, %v", len(codes), err)
	}
	seen := map[string]bool{}
	for _, c := range codes {
		if len(c) != 11 || c[5] != '-' {
			t.Fatalf("recovery code format = %q", c)
		}
		for _, r := range strings.ReplaceAll(c, "-", "") {
			if !strings.ContainsRune(recoveryAlphabet, r) {
				t.Fatalf("recovery code %q has unexpected char %q", c, r)
			}
		}
		if seen[c] {
			t.Fatalf("duplicate recovery code %q", c)
		}
		seen[c] = true
	}
}

func TestPolicyAndSmallHelpers(t *testing.T) {
	if got := splitRoles(" a , b , ,c "); strings.Join(got, "|") != "a|b|c" {
		t.Fatalf("splitRoles = %#v", got)
	}
	if got := splitRoles(""); len(got) != 0 {
		t.Fatalf("splitRoles empty = %#v", got)
	}

	if (&Policy{Mode: ModeOptional}).requires([]string{"admin"}) {
		t.Fatal("optional mode should not require 2FA")
	}
	if !(&Policy{Mode: ModeAll}).requires(nil) {
		t.Fatal("all mode should require 2FA")
	}
	rolePolicy := &Policy{Mode: ModeRoles, Roles: "admin, ops"}
	if !rolePolicy.requires([]string{"viewer", "ops"}) {
		t.Fatal("roles mode should require matching role")
	}
	if rolePolicy.requires([]string{"viewer"}) {
		t.Fatal("roles mode should not require unrelated roles")
	}

	grace := time.Date(2026, 1, 10, 0, 0, 0, 0, time.UTC)
	updated := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	pol := &Policy{Mode: ModeAll, GraceDays: 7}
	pol.UpdatedAt = updated
	// 策略更新时间 + 宽限天数（1/12）晚于行内宽限（1/10），应取较晚者。
	if got := pol.graceDeadline(&TOTPRow{GraceUntil: &grace}); !got.Equal(updated.AddDate(0, 0, 7)) {
		t.Fatalf("graceDeadline later = %s", got)
	}
	// 行内宽限更晚时保留行内时间。
	later := time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)
	if got := pol.graceDeadline(&TOTPRow{GraceUntil: &later}); !got.Equal(later) {
		t.Fatalf("graceDeadline row later = %s", got)
	}
	if got := (&Policy{}).graceDeadline(nil); !got.IsZero() {
		t.Fatalf("graceDeadline empty = %s, want zero", got)
	}

	if got := clip("你好世界", 2); got != "你好" {
		t.Fatalf("clip CJK = %q", got)
	}
	if got := clip("abc", 5); got != "abc" {
		t.Fatalf("clip short = %q", got)
	}
	if got := envBool(func(string) string { return " YES " }, "X", false); !got {
		t.Fatal("envBool YES should be true")
	}
	if got := envBool(func(string) string { return "off" }, "X", true); got {
		t.Fatal("envBool off should be false")
	}
	if got := envBool(func(string) string { return "garbage" }, "X", true); !got {
		t.Fatal("envBool unknown should use default")
	}
	if boolStr(true) != "true" || boolStr(false) != "false" {
		t.Fatal("boolStr wrong")
	}
	if confirmNote(User{ConfirmLockout: true}) != " confirm_lockout" || confirmNote(User{}) != "" {
		t.Fatal("confirmNote wrong")
	}
	if idgen.ID(12).String() != itoa(12) {
		t.Fatal("itoa wrong")
	}
}
