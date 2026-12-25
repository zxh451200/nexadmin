package i18n

import (
	"context"
	"strings"
	"testing"

	"nexadmin/core/config"
)

func newTestBundle(t *testing.T) *Bundle {
	t.Helper()
	b, err := New([]config.Language{{Code: "zh-CN"}, {Code: "en-US"}}, "zh-CN", "")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	prev := def.Swap(b)
	t.Cleanup(func() { def.Store(prev) })
	return b
}

func TestTFollowsRequestLanguage(t *testing.T) {
	newTestBundle(t)
	ctx := WithLang(context.Background(), "en-US")
	got := T(ctx, "datascope.err_brace_unclosed", 3)
	if got != "Unclosed brace at column 3" {
		t.Fatalf("en-US 文案不符: %q", got)
	}
	if got := T(context.Background(), "datascope.err_brace_unclosed", 3); !strings.Contains(got, "第 3 列") {
		t.Fatalf("默认语言应回落 zh-CN: %q", got)
	}
}

func TestMissingKeyFallsBackToKey(t *testing.T) {
	newTestBundle(t)
	if got := T(context.Background(), "no.such.key"); got != "no.such.key" {
		t.Fatalf("缺失 key 应原样返回: %q", got)
	}
}

// DetailError 作为参数时必须按请求语言渲染，不能把中文详情拼进英文句子。
func TestDetailErrorArgIsLocalized(t *testing.T) {
	newTestBundle(t)
	ctx := WithLang(context.Background(), "en-US")
	got := T(ctx, "role.scope_rule_invalid", NewDetail("datascope.err_rparen_missing"))
	if got != "Invalid row-level rule expression: missing closing parenthesis" {
		t.Fatalf("嵌套详情未本地化: %q", got)
	}
	// 再嵌一层：token 位置 + 子原因
	inner := NewDetail("datascope.err_token_msg", 2, NewDetail("datascope.err_need_op"))
	got = T(ctx, "role.scope_rule_invalid", inner)
	if got != "Invalid row-level rule expression: Token 2: missing comparison operator" {
		t.Fatalf("两层嵌套未本地化: %q", got)
	}
	// 中文语境下同一条应渲染中文
	got = T(WithLang(context.Background(), "zh-CN"), "role.scope_rule_invalid", inner)
	if !strings.Contains(got, "第 2 个 token") || !strings.Contains(got, "缺少比较符") {
		t.Fatalf("zh-CN 渲染不符: %q", got)
	}
}

func TestDetailErrorErrorUsesDefaultLanguage(t *testing.T) {
	newTestBundle(t)
	e := NewDetail("datascope.err_need_value")
	if got := e.Error(); !strings.Contains(got, "缺少比较值") {
		t.Fatalf("Error() 应用默认语言渲染: %q", got)
	}
	cause := context.Canceled
	if got := e.WithCause(cause).Unwrap(); got != cause {
		t.Fatalf("Unwrap 应返回 cause: %v", got)
	}
}

func TestNegotiate(t *testing.T) {
	b := newTestBundle(t)
	cases := map[string]string{
		"en-US,en;q=0.9":       "en-US",
		"en;q=0.8":             "en-US",
		"zh-CN,zh;q=0.9":       "zh-CN",
		"fr-FR,de;q=0.9":       "zh-CN", // 都不匹配 → 默认语言
		"en-US;q=0":            "zh-CN", // q=0 不接受
		"":                     "zh-CN",
		"zh-TW;q=0.5,en;q=0.9": "en-US",
	}
	for header, want := range cases {
		if got := b.Negotiate(header); got != want {
			t.Errorf("Negotiate(%q) = %q, want %q", header, got, want)
		}
	}
}
