package datascope

import (
	"errors"
	"strings"
	"testing"
)

func TestCompileRuleValid(t *testing.T) {
	ph := map[string]any{"userId": int64(7), "deptId": int64(3)}
	expr, err := CompileRule("status = 'paid' AND dept_id = {deptId} OR owner_id = {userId}", ph)
	if err != nil {
		t.Fatalf("CompileRule: %v", err)
	}
	wantSQL := "status = ? AND dept_id = ? OR owner_id = ?"
	if expr.SQL != wantSQL {
		t.Fatalf("SQL = %q, want %q", expr.SQL, wantSQL)
	}
	if len(expr.Args) != 3 || expr.Args[0] != "paid" || expr.Args[1] != int64(3) || expr.Args[2] != int64(7) {
		t.Fatalf("Args = %#v", expr.Args)
	}
}

func TestCompileRuleOperators(t *testing.T) {
	ph := map[string]any{"userId": int64(1)}
	cases := []struct {
		tpl  string
		want string
	}{
		{"deleted_at IS NULL", "deleted_at IS NULL"},
		{"deleted_at IS NOT NULL", "deleted_at IS NOT NULL"},
		{"id IN (1, 2, {userId})", "id IN (1, 2, ?)"},
		{"id NOT IN ('a', 'b')", "id NOT IN (?, ?)"},
		{"name LIKE 'a''b'", "name LIKE ?"},
		{"a >= 1 AND b <> 2 AND c != 3 AND d <= 4 AND e < 5", "a >= 1 AND b != 2 AND c != 3 AND d <= 4 AND e < 5"},
		{"(a = 1 OR b = 2) AND c = 3", "(a = 1 OR b = 2) AND c = 3"},
	}
	for _, c := range cases {
		expr, err := CompileRule(c.tpl, ph)
		if err != nil {
			t.Errorf("%q: 意外失败 %v", c.tpl, err)
			continue
		}
		if expr.SQL != c.want {
			t.Errorf("%q: SQL = %q, want %q", c.tpl, expr.SQL, c.want)
		}
	}
	// 单引号翻倍转义后，字面量里的单引号应原样还原
	expr, err := CompileRule("name = 'it''s'", nil)
	if err != nil || len(expr.Args) != 1 || expr.Args[0] != "it's" {
		t.Fatalf("引号转义: %v %#v", err, expr)
	}
}

// 不合法的模板一律 ErrBadExpr，且详情带 i18n key（供上层按请求语言渲染）。
func TestCompileRuleRejectsBadExprWithKey(t *testing.T) {
	ph := map[string]any{"userId": int64(1)}
	cases := []struct {
		tpl string
		key string
	}{
		{"", "datascope.err_empty"},
		{"a = 1 AND", "datascope.err_token_msg"},
		{"a = ", "datascope.err_need_value"},
		{"= 1", "datascope.err_token_msg"},
		{"1 = 1", "datascope.err_token_msg"},
		{"a IS 1", "datascope.err_is_null"},
		{"a NOT 1", "datascope.err_not_in"},
		{"a IN 1", "datascope.err_need_list"},
		{"a = {nope}", "datascope.err_unknown_placeholder"},
		{"a = 1 OR (b = 2", "datascope.err_rparen_missing"},
		{"a IN (1, 2", "datascope.err_list_rparen"},
		{"a ~ 1", "datascope.err_char"},
		{"a and b = 1", "datascope.err_token_msg"},
		{"a = 'unterminated", "datascope.err_quote_unclosed"},
		{"a = 1 extra", "datascope.err_token_extra"},
		{"a = {unclosed", "datascope.err_brace_unclosed"},
		{"a = 1; DROP TABLE sys_user", "datascope.err_char"},
		{"a ! 1", "datascope.err_char"},
		{"(((((((a = 1)))))))", "datascope.err_depth"},
		{strings.Repeat("a = 1 OR ", 40) + "a = 1", "datascope.err_too_many_tokens"},
		{strings.Repeat("x", 3000), "datascope.err_empty"},
	}
	for _, c := range cases {
		_, err := CompileRule(c.tpl, ph)
		if err == nil {
			t.Errorf("%q: 应当拒绝", c.tpl)
			continue
		}
		if !errors.Is(err, ErrBadExpr) {
			t.Errorf("%q: 应满足 errors.Is(ErrBadExpr)，实得 %v", c.tpl, err)
		}
		tr, ok := err.(interface{ I18n() (string, []any) })
		if !ok {
			t.Errorf("%q: 错误未携带 i18n key: %T", c.tpl, err)
			continue
		}
		if key, _ := tr.I18n(); key != c.key {
			t.Errorf("%q: key = %q, want %q", c.tpl, key, c.key)
		}
	}
}

func TestRuleExprAndOr(t *testing.T) {
	a := &RuleExpr{SQL: "a = ?", Args: []any{1}}
	b := &RuleExpr{SQL: "b = ?", Args: []any{2}}
	and := a.And(b)
	if and.SQL != "(a = ? AND b = ?)" || len(and.Args) != 2 {
		t.Fatalf("And = %q %#v", and.SQL, and.Args)
	}
	or := a.Or(b)
	if or.SQL != "(a = ? OR b = ?)" || len(or.Args) != 2 {
		t.Fatalf("Or = %q %#v", or.SQL, or.Args)
	}
	if got := a.And(nil); got != a {
		t.Fatalf("与 nil 合并应返回自身")
	}
	if got := (*RuleExpr)(nil).Or(b); got != b {
		t.Fatalf("nil 与 b 合并应返回 b")
	}
	// 合并不能改动原切片
	if len(a.Args) != 1 || len(b.Args) != 1 {
		t.Fatalf("原表达式参数被改动")
	}
}
