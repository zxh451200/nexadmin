package realname

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"nexadmin/core/response"
	"nexadmin/core/tenant"
	"nexadmin/pkg/idcard"
	"nexadmin/pkg/idgen"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func stubVerifyClient(status int, body string) (*http.Client, func() *http.Request, func() string) {
	var last *http.Request
	var seen string
	hc := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		last = r
		if r.Body != nil {
			raw, _ := io.ReadAll(r.Body)
			seen = string(raw)
		}
		return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	return hc, func() *http.Request { return last }, func() string { return seen }
}

func requireRealnameKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("error key = %q, want %q", re.Key, key)
	}
}

func TestRealnameProviderValidation(t *testing.T) {
	for _, raw := range []string{
		"https://verify.example.com/api", " https://verify.example.com:8443/check ",
	} {
		if err := validateEndpoint(raw); err != nil {
			t.Errorf("validateEndpoint(%q) = %v", raw, err)
		}
	}
	for _, raw := range []string{"", "http://verify.example.com", "ftp://verify.example.com", "https:///path", "://bad", "https://"} {
		if err := validateEndpoint(raw); err == nil {
			t.Errorf("validateEndpoint(%q) unexpectedly succeeded", raw)
		} else {
			requireRealnameKey(t, err, "realname.endpoint_invalid")
		}
	}

	if p, err := newProvider(nil, nil); p != nil || err != nil {
		t.Fatalf("newProvider(nil) = %v, %v", p, err)
	}
	if p, err := newProvider(&Config{Enabled: false}, nil); p != nil || err != nil {
		t.Fatalf("newProvider(disabled) = %v, %v", p, err)
	}
	if p, err := newProvider(&Config{Enabled: true}, nil); p != nil || err != nil {
		t.Fatalf("newProvider(empty provider) = %v, %v", p, err)
	}
	if _, err := newProvider(&Config{Enabled: true, Provider: "unknown"}, nil); err == nil {
		t.Fatal("unknown provider accepted")
	} else {
		requireRealnameKey(t, err, "realname.provider_unknown")
	}
	if _, err := newProvider(&Config{Enabled: true, Provider: ProviderGeneric, Endpoint: "http://x"}, nil); err == nil {
		t.Fatal("insecure provider endpoint accepted")
	} else {
		requireRealnameKey(t, err, "realname.endpoint_invalid")
	}

	cfg := &Config{Enabled: true, Provider: ProviderGeneric, Endpoint: "https://verify.example.com/check", AppKey: "app", AppSecretEnc: "secret", TimeoutMs: 3000}
	p, err := newProvider(cfg, nil)
	if err != nil {
		t.Fatalf("newProvider(generic) = %v", err)
	}
	gp, ok := p.(*genericProvider)
	if !ok || gp.endpoint != cfg.Endpoint || gp.appKey != "app" || gp.secret != "secret" || gp.hc == nil || gp.hc.Timeout != 3*time.Second {
		t.Fatalf("generic provider = %+v", p)
	}

	hc, last, body := stubVerifyClient(http.StatusOK, `{"matched":true,"message":"  ok  "}`)
	gp.hc = hc
	out, err := gp.Verify(context.Background(), VerifyRequest{Name: "张三", Number: "110101199001011234", IdType: IdTypeIDCard})
	if err != nil || !out.Matched || out.Message != "ok" {
		t.Fatalf("Verify(valid) = %+v, %v", out, err)
	}
	req := last()
	if req.Method != http.MethodPost || req.URL.String() != cfg.Endpoint ||
		req.Header.Get("X-App-Key") != "app" || req.Header.Get("X-App-Secret") != "secret" ||
		req.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("verify request = %s %s headers=%v", req.Method, req.URL, req.Header)
	}
	var sent VerifyRequest
	if err := json.Unmarshal([]byte(body()), &sent); err != nil || sent.Name != "张三" || sent.Number != "110101199001011234" {
		t.Fatalf("verify body = %q, %v", body(), err)
	}

	if gp.appKey == "" || gp.secret == "" {
		t.Fatal("test provider unexpectedly has empty credentials")
	}
	hc, last, _ = stubVerifyClient(http.StatusOK, `{"matched":false}`)
	noCreds := &genericProvider{endpoint: cfg.Endpoint, hc: hc}
	out, err = noCreds.Verify(context.Background(), VerifyRequest{Name: "a", Number: "b"})
	if err != nil || out.Matched {
		t.Fatalf("Verify(mismatch) = %+v, %v", out, err)
	}
	if last().Header.Get("X-App-Key") != "" || last().Header.Get("X-App-Secret") != "" {
		t.Fatal("unexpected credential headers when unset")
	}

	hc, _, _ = stubVerifyClient(http.StatusUnauthorized, `{"matched":true}`)
	badStatus := &genericProvider{endpoint: cfg.Endpoint, hc: hc}
	if _, err := badStatus.Verify(context.Background(), VerifyRequest{}); err == nil {
		t.Fatal("non-200 provider response accepted")
	} else {
		requireRealnameKey(t, err, "realname.provider_status")
	}
	for i, body := range []string{`not-json`, `{}`, `{"message":"missing matched"}`} {
		hc, _, _ = stubVerifyClient(http.StatusOK, body)
		badBody := &genericProvider{endpoint: cfg.Endpoint, hc: hc}
		if _, err := badBody.Verify(context.Background(), VerifyRequest{}); err == nil {
			t.Errorf("bad provider body %d accepted", i)
		} else {
			requireRealnameKey(t, err, "realname.provider_bad_response")
		}
	}
	transportErr := errors.New("connection refused")
	hc = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, transportErr })}
	unreachable := &genericProvider{endpoint: cfg.Endpoint, hc: hc}
	if _, err := unreachable.Verify(context.Background(), VerifyRequest{}); err == nil {
		t.Fatal("transport error ignored")
	} else {
		requireRealnameKey(t, err, "realname.provider_unreachable")
	}
}

func TestRealnameConfigAndHelpers(t *testing.T) {
	cfg := defaultConfig()
	if cfg.Provider != "" || cfg.Enabled || cfg.TimeoutMs != defTimeoutMs || cfg.DailyLimit != defDailyLen {
		t.Fatalf("defaultConfig = %+v", cfg)
	}

	cases := []struct {
		in           Config
		timeout, lim int
		wantProvider string
	}{
		{Config{TimeoutMs: 0, DailyLimit: -1, Provider: "  Generic "}, defTimeoutMs, 0, "generic"},
		{Config{TimeoutMs: minTimeoutMs, DailyLimit: 10, Provider: "GENERIC"}, minTimeoutMs, 10, "generic"},
		{Config{TimeoutMs: maxTimeoutMs + 1, DailyLimit: 5}, maxTimeoutMs, 5, ""},
		{Config{TimeoutMs: 5000}, 5000, 0, ""},
	}
	for i, c := range cases {
		cfg := c.in
		cfg.normalize()
		if cfg.TimeoutMs != c.timeout || cfg.DailyLimit != c.lim || cfg.Provider != c.wantProvider {
			t.Errorf("normalize case %d = %+v", i, cfg)
		}
	}

	v := (&Config{
		Enabled: true, Provider: "generic", Endpoint: "https://x", AppKey: "app",
		AppSecretEnc: "secret", TimeoutMs: 8000, DailyLimit: 200,
	}).view()
	if !v.Enabled || !v.HasSecret || v.Provider != "generic" || v.Endpoint != "https://x" || v.AppKey != "app" {
		t.Fatalf("Config.view = %+v", v)
	}
	if v := (&Config{}).view(); v.HasSecret {
		t.Fatalf("empty view HasSecret = %v", v.HasSecret)
	}

	for _, idType := range []string{"", "id_card", " ID_CARD "} {
		if err := checkIdType(idType); err != nil {
			t.Errorf("checkIdType(%q) = %v", idType, err)
		}
	}
	if err := checkIdType("passport"); err == nil {
		t.Fatal("unsupported id type accepted")
	} else {
		requireRealnameKey(t, err, "realname.id_type_unsupported")
	}

	sum := sha256.Sum256([]byte("110101199001011234"))
	if got := numberHash("110101199001011234"); got != hex.EncodeToString(sum[:]) || len(got) != 64 {
		t.Fatalf("numberHash = %q", got)
	}
	if numberHash("a") == numberHash("b") {
		t.Fatal("numberHash collision")
	}
	if got := truncateRunes("你好世界", 2); got != "你好" {
		t.Errorf("truncateRunes = %q", got)
	}
	if got := truncateRunes("你好", 5); got != "你好" {
		t.Errorf("truncateRunes short = %q", got)
	}
	if got := idTypeOf(idcard.KindHMTPermit); got != IdTypeHMTPermit {
		t.Errorf("idTypeOf(hmt) = %q", got)
	}
	if got := idTypeOf(idcard.KindForeignerPRP); got != IdTypeForeigner {
		t.Errorf("idTypeOf(foreigner) = %q", got)
	}
	if got := idTypeOf("other"); got != IdTypeIDCard {
		t.Errorf("idTypeOf(other) = %q", got)
	}

	ctx := context.Background()
	if got := quotaTenant(ctx); got != "0" {
		t.Errorf("quotaTenant(no tenant) = %q", got)
	}
	if got := quotaTenant(tenant.With(ctx, idgen.ID(9))); got != "9" {
		t.Errorf("quotaTenant(tenant) = %q", got)
	}
	keyDefault := verifyCacheKey(ctx, "Alice", "123")
	keyTenant := verifyCacheKey(tenant.With(ctx, idgen.ID(9)), "Alice", "123")
	if keyDefault == "" || keyDefault == keyTenant || keyDefault != verifyCacheKey(ctx, "Alice", "123") {
		t.Fatalf("verifyCacheKey mismatch: %q / %q", keyDefault, keyTenant)
	}
	if verifyCacheKey(ctx, "Alice", "123") == verifyCacheKey(ctx, "alice", "124") {
		t.Fatal("verifyCacheKey should depend on name/number")
	}

	enc, err := secretEncrypt("provider-secret")
	if err != nil {
		t.Fatalf("secretEncrypt: %v", err)
	}
	if plain, err := secretDecrypt(enc); err != nil || plain != "provider-secret" {
		t.Fatalf("secretDecrypt = %q, %v", plain, err)
	}
	if plain, err := secretDecrypt("legacy-plain"); err != nil || plain != "legacy-plain" {
		t.Fatalf("secretDecrypt(plain) = %q, %v", plain, err)
	}
	if plain, err := secretDecrypt(""); err != nil || plain != "" {
		t.Fatalf("secretDecrypt(empty) = %q, %v", plain, err)
	}

	day, err := parseDay("2026-01-02")
	if err != nil || day.Format("2006-01-02") != "2026-01-02" || day.Location() != time.UTC {
		t.Fatalf("parseDay(valid) = %v, %v", day, err)
	}
	if day, err := parseDay(""); err != nil || !day.IsZero() {
		t.Fatalf("parseDay(empty) = %v, %v", day, err)
	}
	if _, err := parseDay("2026-1-2"); err == nil {
		t.Fatal("parseDay accepted non-padded date")
	} else {
		requireRealnameKey(t, err, "error.bad_request")
	}
}
