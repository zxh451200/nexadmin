package cron

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

func TestParseCronAndMatches(t *testing.T) {
	cases := []struct {
		expr string
		at   time.Time
		want bool
	}{
		{"* * * * *", time.Date(2026, 1, 5, 10, 7, 0, 0, time.UTC), true},
		{"*/15 * * * *", time.Date(2026, 1, 5, 10, 15, 0, 0, time.UTC), true},
		{"*/15 * * * *", time.Date(2026, 1, 5, 10, 16, 0, 0, time.UTC), false},
		// a/n：从 a 到字段上限按步长取，不是只看 a 本身。
		{"5/15 * * * *", time.Date(2026, 1, 5, 10, 5, 0, 0, time.UTC), true},
		{"5/15 * * * *", time.Date(2026, 1, 5, 10, 20, 0, 0, time.UTC), true},
		{"5/15 * * * *", time.Date(2026, 1, 5, 10, 10, 0, 0, time.UTC), false},
		{"1-10/3 9-17 * * 1-5", time.Date(2026, 1, 5, 9, 7, 0, 0, time.UTC), true},
		{"1-10/3 9-17 * * 1-5", time.Date(2026, 1, 5, 9, 8, 0, 0, time.UTC), false},
		{"1-10/3 9-17 * * 1-5", time.Date(2026, 1, 4, 9, 7, 0, 0, time.UTC), false},
		{"0 0 1 1 *", time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), true},
		{"0 0 1 1 *", time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC), false},
		// 周字段 7 等同周日：2026-01-04 是周日。
		{"0 0 * * 7", time.Date(2026, 1, 4, 0, 0, 0, 0, time.UTC), true},
		{"0 0 * * 0", time.Date(2026, 1, 4, 0, 0, 0, 0, time.UTC), true},
		// 日与周都限定时取“或”：每月 1 号或每周一都命中。
		{"0 0 1 * 1", time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), true},  // 周四，但日期匹配
		{"0 0 1 * 1", time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC), true},  // 周一
		{"0 0 1 * 1", time.Date(2026, 1, 6, 0, 0, 0, 0, time.UTC), false}, // 周二且非 1 号
		// */1 视为 *（domStar=true），因此只按周字段判断，不会走“或”语义。
		{"0 0 */1 * 1", time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC), true},
		{"0 0 */1 * 1", time.Date(2026, 1, 6, 0, 0, 0, 0, time.UTC), false},
	}
	for _, c := range cases {
		s, err := ParseCron(c.expr)
		if err != nil {
			t.Errorf("ParseCron(%q): %v", c.expr, err)
			continue
		}
		if got := s.Matches(c.at); got != c.want {
			t.Errorf("Matches(%q, %s) = %v, want %v", c.expr, c.at.Format(time.RFC3339), got, c.want)
		}
	}

	bad := []string{
		"", "* * * *", "* * * * * *",
		"60 * * * *", "-1 * * * *",
		"* 24 * * *", "* * 0 * *", "* * 32 * *", "* * * 0 *", "* * * 13 *", "* * * * 8",
		"*/0 * * * *", "*/x * * * *", "abc * * * *",
		"5-1 * * * *", ", * * * *", "1,,2 * * * *",
	}
	for _, expr := range bad {
		if s, err := ParseCron(expr); err == nil {
			t.Errorf("ParseCron(%q) unexpectedly succeeded: %+v", expr, s)
		}
	}
	// 空白被规范化后保存。
	if s, err := ParseCron("  */5   *  *  *  *  "); err != nil || s.Expr() != "*/5 * * * *" {
		t.Fatalf("normalized expr = %v, %v", s, err)
	}
}

func TestCronNext(t *testing.T) {
	at := func(y int, m time.Month, d, hh, mm int) time.Time {
		return time.Date(y, m, d, hh, mm, 30, 0, time.UTC)
	}
	cases := []struct {
		expr string
		from time.Time
		want time.Time
	}{
		{"*/15 * * * *", at(2026, 1, 5, 10, 7), time.Date(2026, 1, 5, 10, 15, 0, 0, time.UTC)},
		{"0 9 * * 1-5", at(2026, 1, 9, 10, 0), time.Date(2026, 1, 12, 9, 0, 0, 0, time.UTC)}, // 周五之后是周一
		{"0 0 1 * 1", at(2026, 1, 5, 0, 1), time.Date(2026, 1, 12, 0, 0, 0, 0, time.UTC)},    // 周一
		{"0 0 29 2 *", at(2026, 1, 1, 0, 0), time.Date(2028, 2, 29, 0, 0, 0, 0, time.UTC)},
	}
	for _, c := range cases {
		s, err := ParseCron(c.expr)
		if err != nil {
			t.Fatalf("ParseCron(%q): %v", c.expr, err)
		}
		if got := s.Next(c.from); !got.Equal(c.want) {
			t.Errorf("Next(%q, %s) = %s, want %s", c.expr, c.from.Format(time.RFC3339), got.Format(time.RFC3339), c.want.Format(time.RFC3339))
		}
	}
	// 2 月 30 日永远不存在：5 年内找不到返回零值。
	impossible, err := ParseCron("0 0 30 2 *")
	if err != nil {
		t.Fatalf("ParseCron: %v", err)
	}
	if got := impossible.Next(at(2026, 1, 1, 0, 0)); !got.IsZero() {
		t.Fatalf("impossible schedule Next = %s, want zero", got)
	}
}

func TestCheckIPAndValidateURLStatic(t *testing.T) {
	blocked := []string{
		"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254",
		"100.64.0.1", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.1",
		"0.0.0.0", "224.0.0.1", "240.0.0.1", "::1", "fc00::1", "fe80::1",
		"::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1",
	}
	for _, raw := range blocked {
		if err := checkIP(net.ParseIP(raw)); !errors.Is(err, ErrBlockedAddress) {
			t.Errorf("checkIP(%s) = %v, want ErrBlockedAddress", raw, err)
		}
	}
	public := []string{"8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"}
	for _, raw := range public {
		if err := checkIP(net.ParseIP(raw)); err != nil {
			t.Errorf("checkIP(%s) = %v, want nil", raw, err)
		}
	}
	if err := checkIP(nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("checkIP(nil) = %v, want ErrBlockedAddress", err)
	}

	allowed := []string{
		"http://example.com/a?b=1",
		"https://8.8.8.8:8443/path",
		"http://[2606:4700:4700::1111]/",
	}
	for _, raw := range allowed {
		if _, err := validateURLStatic(raw); err != nil {
			t.Errorf("validateURLStatic(%q) = %v, want nil", raw, err)
		}
	}
	rejected := []string{
		"",
		"ftp://example.com/file",
		"file:///etc/passwd",
		"http://user:pass@example.com/",
		"http:///no-host",
		"http://localhost/",
		"http://localhost./",
		"http://svc.localhost/",
		"http://api.internal/",
		"http://printer.local/",
		"http://127.0.0.1/",
		"http://[::1]/",
		"http://10.0.0.1/",
		"http://169.254.169.254/latest/meta-data/",
		"http://[::ffff:10.0.0.1]/",
	}
	for _, raw := range rejected {
		if _, err := validateURLStatic(raw); err == nil {
			t.Errorf("validateURLStatic(%q) unexpectedly allowed", raw)
		}
	}
}

func TestValidateURLResolvedAddresses(t *testing.T) {
	lookupReturning := func(ips ...string) lookupFunc {
		return func(context.Context, string) ([]net.IP, error) {
			out := make([]net.IP, len(ips))
			for i, s := range ips {
				out[i] = net.ParseIP(s)
			}
			return out, nil
		}
	}
	ctx := context.Background()

	if _, err := validateURL(ctx, "https://example.com/", lookupReturning("8.8.8.8", "2606:4700:4700::1111")); err != nil {
		t.Fatalf("all-public lookup failed: %v", err)
	}
	// 任一解析结果是内网地址就整体拒绝。
	if _, err := validateURL(ctx, "https://example.com/", lookupReturning("8.8.8.8", "10.0.0.1")); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("mixed lookup = %v, want ErrBlockedAddress", err)
	}
	if _, err := validateURL(ctx, "https://example.com/", lookupReturning()); err == nil {
		t.Fatal("empty lookup should fail")
	}
	if _, err := validateURL(ctx, "https://example.com/", func(context.Context, string) ([]net.IP, error) {
		return nil, errors.New("dns down")
	}); err == nil {
		t.Fatal("lookup error should fail")
	}
	// 字面 IP 不需要 DNS 解析。
	called := false
	if _, err := validateURL(ctx, "http://8.8.8.8/", func(context.Context, string) ([]net.IP, error) {
		called = true
		return nil, nil
	}); err != nil {
		t.Fatalf("IP literal failed: %v", err)
	}
	if called {
		t.Fatal("IP literal should not trigger lookup")
	}
}

func TestSafeDialControl(t *testing.T) {
	if err := safeDialControl("tcp", "8.8.8.8:443", nil); err != nil {
		t.Fatalf("public dial target rejected: %v", err)
	}
	if err := safeDialControl("tcp", "10.0.0.1:80", nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("private dial target = %v, want ErrBlockedAddress", err)
	}
	if err := safeDialControl("tcp", "[::1]:443", nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("loopback dial target = %v, want ErrBlockedAddress", err)
	}
	if err := safeDialControl("tcp", "not-an-ip:80", nil); err == nil {
		t.Fatal("non-IP dial target should fail")
	}
	if err := safeDialControl("tcp", "bad-address", nil); err == nil {
		t.Fatal("missing port should fail")
	}
}

func TestBuiltinHandlerParams(t *testing.T) {
	// http 参数：默认 GET，方法规范化，未知字段/方法/体积/超时都拒绝。
	p, err := parseHTTPParams("")
	if err != nil || p.Method != "GET" || p.TimeoutSec != 0 {
		t.Fatalf("empty http params = %+v, %v", p, err)
	}
	p, err = parseHTTPParams(`{"method":" post ","url":"https://example.com","body":"{}","timeoutSec":5}`)
	if err != nil || p.Method != "POST" || p.URL != "https://example.com" || p.Body != "{}" || p.TimeoutSec != 5 {
		t.Fatalf("custom http params = %+v, %v", p, err)
	}
	badHTTP := []string{
		`{"method":"DELETE","url":"https://example.com"}`,
		`{"url":"https://example.com","unknown":1}`,
		`{"url":"https://example.com","body":"` + strings.Repeat("x", httpMaxBody+1) + `"}`,
		`{"url":"https://example.com","timeoutSec":-1}`,
		`{"url":"https://example.com","timeoutSec":31}`,
		`{bad`,
	}
	for _, raw := range badHTTP {
		if _, err := parseHTTPParams(raw); err == nil {
			t.Errorf("parseHTTPParams(%q) unexpectedly succeeded", raw)
		}
	}
	if err := validateHTTPParams(`{"url":"https://example.com"}`); err != nil {
		t.Fatalf("valid http params: %v", err)
	}
	if err := validateHTTPParams(`{"url":"http://127.0.0.1"}`); err == nil {
		t.Fatal("private http url should be rejected")
	}

	// clean_logs：默认 30 天、两张日志表都清。
	c, err := parseCleanParams("")
	if err != nil || c.Days != 30 || strings.Join(c.Targets, ",") != "oper,login" {
		t.Fatalf("default clean params = %+v, %v", c, err)
	}
	c, err = parseCleanParams(`{"days":7,"targets":["login"]}`)
	if err != nil || c.Days != 7 || strings.Join(c.Targets, ",") != "login" {
		t.Fatalf("custom clean params = %+v, %v", c, err)
	}
	for _, raw := range []string{
		`{"days":-1}`, `{"days":3651}`, `{"targets":["audit"]}`, `{"unknown":1}`, `{bad`,
	} {
		if _, err := parseCleanParams(raw); err == nil {
			t.Errorf("parseCleanParams(%q) unexpectedly succeeded", raw)
		}
	}

	if err := validateLogParams(""); err != nil {
		t.Fatalf("empty log params: %v", err)
	}
	if err := validateLogParams(`{"message":"hi"}`); err != nil {
		t.Fatalf("valid log params: %v", err)
	}
	if err := validateLogParams(`{"message":"` + strings.Repeat("x", 501) + `"}`); err == nil {
		t.Fatal("overlong log message should be rejected")
	}
	if err := validateLogParams(`{"other":1}`); err == nil {
		t.Fatal("unknown log param should be rejected")
	}

	// head 在达到截断阈值时补省略号。
	if got := head(strings.Repeat("x", logCellTruncateAt-1)); got != strings.Repeat("x", logCellTruncateAt-1) {
		t.Fatalf("head below threshold changed: %q", got)
	}
	if got := head(strings.Repeat("x", logCellTruncateAt)); got != strings.Repeat("x", logCellTruncateAt)+"…" {
		t.Fatalf("head at threshold = %q", got[len(got)-1:])
	}
	if got := head("中文"); got != "中文" {
		t.Fatalf("head short CJK = %q", got)
	}
}
