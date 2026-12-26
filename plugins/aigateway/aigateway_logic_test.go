package aigateway

import (
	"context"
	"errors"
	"net"
	"net/url"
	"strings"
	"testing"
	"time"

	"nexadmin/core/response"
)

func requireAIGatewayKey(t *testing.T, err error, key string) {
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

func TestAIGatewaySSRFChecks(t *testing.T) {
	blocked := []string{
		"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254",
		"100.64.0.1", "0.0.0.0", "192.0.2.1", "198.18.0.1", "240.0.0.1",
		"::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "2001:db8::1",
	}
	for _, raw := range blocked {
		ip := net.ParseIP(raw)
		if ip == nil {
			t.Fatalf("invalid test IP %q", raw)
		}
		if err := checkIP(ip); !errors.Is(err, ErrBlockedAddress) {
			t.Errorf("checkIP(%s) = %v, want ErrBlockedAddress", raw, err)
		}
	}
	for _, raw := range []string{"8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"} {
		if err := checkIP(net.ParseIP(raw)); err != nil {
			t.Errorf("checkIP(%s) = %v, want nil", raw, err)
		}
	}
	if err := checkIP(net.IP{1, 2, 3}); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("checkIP(invalid) = %v", err)
	}

	badURLs := []string{
		"", "ftp://example.com", "http://user:pass@example.com", "http:///path",
		"http://localhost/v1", "http://api.localhost/v1", "http://metadata.google.internal/latest",
		"http://instance-data.ec2.internal/", "http://printer.local/", "http://127.0.0.1/v1",
		"http://[::1]/v1", "http://169.254.169.254/latest/meta-data/",
	}
	for _, raw := range badURLs {
		if u, err := validateURLStatic(raw); err == nil {
			t.Errorf("validateURLStatic(%q) unexpectedly succeeded: %v", raw, u)
		}
	}
	u, err := validateURLStatic(" https://api.example.com/v1 ")
	if err != nil || u.String() != "https://api.example.com/v1" {
		t.Fatalf("validateURLStatic(valid) = %v, %v", u, err)
	}
	if _, err := validateURLStatic("https://8.8.8.8/v1"); err != nil {
		t.Fatalf("validateURLStatic(public IP) = %v", err)
	}

	ctx := context.Background()
	called := false
	publicLookup := func(context.Context, string) ([]net.IP, error) {
		called = true
		return []net.IP{net.ParseIP("8.8.8.8"), net.ParseIP("2001:4860:4860::8888")}, nil
	}
	if got, err := validateURL(ctx, "https://api.example.com/v1", publicLookup); err != nil || !called || got.Hostname() != "api.example.com" {
		t.Fatalf("validateURL(public) = %v, %v, lookup=%v", got, err, called)
	}
	called = false
	if _, err := validateURL(ctx, "https://8.8.8.8/v1", publicLookup); err != nil || called {
		t.Fatalf("validateURL(IP literal) = %v, lookup=%v", err, called)
	}

	lookups := []struct {
		name string
		fn   lookupFunc
	}{
		{"private", func(context.Context, string) ([]net.IP, error) { return []net.IP{net.ParseIP("10.0.0.2")}, nil }},
		{"mixed", func(context.Context, string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("8.8.8.8"), net.ParseIP("127.0.0.1")}, nil
		}},
		{"empty", func(context.Context, string) ([]net.IP, error) { return nil, nil }},
		{"error", func(context.Context, string) ([]net.IP, error) { return nil, errors.New("dns down") }},
	}
	for _, c := range lookups {
		if _, err := validateURL(ctx, "https://api.example.com/v1", c.fn); err == nil {
			t.Errorf("validateURL(%s) unexpectedly succeeded", c.name)
		}
	}

	if err := safeDialControl("tcp", "10.0.0.1:443", nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("safeDialControl(private) = %v", err)
	}
	if err := safeDialControl("tcp", "8.8.8.8:443", nil); err != nil {
		t.Fatalf("safeDialControl(public) = %v", err)
	}
	if err := safeDialControl("tcp", "bad address", nil); err == nil {
		t.Fatal("safeDialControl(bad address) should fail")
	}
	if client := newSafeClient(time.Second); client.Timeout != time.Second || client.CheckRedirect == nil {
		t.Fatalf("newSafeClient = %+v", client)
	}
}

func TestAIGatewayHelpersAndValidation(t *testing.T) {
	for raw, want := range map[string]string{
		"https://api.example.com":           "https://api.example.com/v1/models",
		"https://api.example.com/":          "https://api.example.com/v1/models",
		"https://api.example.com/v1":        "https://api.example.com/v1/models",
		"https://api.example.com/v1/":       "https://api.example.com/v1/v1/models",
		"https://api.example.com/openai/v1": "https://api.example.com/openai/v1/models",
	} {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatalf("parse %q: %v", raw, err)
		}
		if got := probeEndpoint(u); got != want {
			t.Errorf("probeEndpoint(%q) = %q, want %q", raw, got, want)
		}
	}

	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	if got := pingErrKind(ctx, errors.New("anything")); got != "timeout" {
		t.Errorf("pingErrKind(deadline ctx) = %q", got)
	}
	if got := pingErrKind(context.Background(), ErrBlockedAddress); got != "blocked" {
		t.Errorf("pingErrKind(blocked) = %q", got)
	}
	if got := pingErrKind(context.Background(), errors.New("refused")); got != "unreachable" {
		t.Errorf("pingErrKind(generic) = %q", got)
	}
	if got := pingErrKind(context.Background(), timeoutErr{}); got != "timeout" {
		t.Errorf("pingErrKind(net timeout) = %q", got)
	}

	in := ModelInput{Kind: " llm ", Name: " chat ", Provider: " openai ", BaseURL: " https://api.example.com/v1 ", Model: " gpt "}
	if err := in.normalize(); err != nil {
		t.Fatalf("normalize(valid) = %v", err)
	}
	if in.Kind != KindLLM || in.Name != "chat" || in.Provider != "openai" || in.BaseURL != "https://api.example.com/v1" || in.Model != "gpt" {
		t.Fatalf("normalized input = %+v", in)
	}
	badInputs := []ModelInput{
		{Kind: "image", Name: "x"},
		{Kind: KindLLM, Name: "  "},
		{Kind: KindLLM, Name: "x", BaseURL: "http://127.0.0.1/v1"},
		{Kind: KindLLM, Name: "x", BaseURL: "ftp://example.com"},
	}
	for i, input := range badInputs {
		err := input.normalize()
		if err == nil {
			t.Errorf("bad input %d unexpectedly succeeded", i)
		}
		if errors.Is(err, ErrDisabled) {
			t.Errorf("bad input %d returned ErrDisabled", i)
		}
	}
	requireAIGatewayKey(t, (&ModelInput{Kind: "image", Name: "x"}).normalize(), "aigateway.kind_invalid")
	requireAIGatewayKey(t, (&ModelInput{Kind: KindLLM, Name: ""}).normalize(), "aigateway.name_required")
	requireAIGatewayKey(t, (&ModelInput{Kind: KindLLM, Name: "x", BaseURL: "http://127.0.0.1"}).normalize(), "aigateway.baseurl_blocked")

	if (Config{BaseURL: "  ", Model: "x"}).Enabled() || (Config{BaseURL: "x", Model: ""}).Enabled() {
		t.Fatal("Config.Enabled should require base URL and model")
	}
	if !(Config{BaseURL: "https://x", Model: "m"}).Enabled() {
		t.Fatal("Config.Enabled rejected valid config")
	}

	view := modelView(&Model{Name: "m", APIKeyEnc: "cipher"})
	if view.APIKey != secretMask {
		t.Fatalf("masked key = %q", view.APIKey)
	}
	if view := modelView(&Model{Name: "m"}); view.APIKey != "" {
		t.Fatalf("empty key = %q", view.APIKey)
	}

	enc, err := secretEncrypt("secret-key")
	if err != nil {
		t.Fatalf("secretEncrypt: %v", err)
	}
	plain, err := secretDecrypt(enc)
	if err != nil || plain != "secret-key" {
		t.Fatalf("secretDecrypt = %q, %v", plain, err)
	}
	if plain, err := secretDecrypt("legacy-plain"); err != nil || plain != "legacy-plain" {
		t.Fatalf("secretDecrypt(legacy) = %q, %v", plain, err)
	}
	if got := escapeLike(`a%b_c\d`); got != `a\%b\_c\\d` {
		t.Fatalf("escapeLike = %q", got)
	}
	if got := truncate("abcdef", 3); got != "abc" {
		t.Fatalf("truncate = %q", got)
	}
	if got := truncate("abc", 3); got != "abc" {
		t.Fatalf("truncate exact = %q", got)
	}
	if strings.Contains(responseUnavailable().Error(), "plugin_inactive") == false {
		t.Fatalf("responseUnavailable = %q", responseUnavailable().Error())
	}
}

type timeoutErr struct{}

func (timeoutErr) Error() string   { return "timeout" }
func (timeoutErr) Timeout() bool   { return true }
func (timeoutErr) Temporary() bool { return true }
