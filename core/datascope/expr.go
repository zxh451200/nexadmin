// 行级数据规则表达式编译器：把角色上的规则模板编译成「SQL 片段 + 绑定参数」。
//
// 语法（关键字大小写不敏感；标识符与字面量大小写敏感）：
//
//	expr  := and  ( OR and )*
//	and   := atom ( AND atom )*
//	atom  := ident op value
//	       | ident IS [NOT] NULL
//	       | '(' expr ')'
//	op    := = | != | <> | > | >= | < | <= | LIKE | [NOT] IN
//	value := {placeholder} | number | 'string'
//	       | '(' item [',' item]* ')'          // 仅用于 IN / NOT IN
//	item  := {placeholder} | number | 'string'
//
// 占位符写成 {userId} {deptId} {tenantId}，编译期取值并变成绑定参数；未注册的占位符拒绝编译。
// 标识符 ^[a-zA-Z_][a-zA-Z0-9_.]{0,63}$ 只允许出现在列位置；字符串字面量内单引号翻倍转义。
// 任何不合规输入都返回 ErrBadExpr——这里没有「宽松兜底」，宁可让角色保存失败，也不把拼出来的 SQL 放进数据范围。
package datascope

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// ErrBadExpr 是规则模板不合法的统一错误；宿主可据此回 400 并透出位置信息。
var ErrBadExpr = errors.New("datascope: 规则表达式不合法")

// 模板与编译产物的规模上限：模板 2KB、片段 4KB、深度 6 层、token 80 个。
const (
	maxRuleBytes    = 2048
	maxRuleSQLBytes = 4096
	maxRuleDepth    = 6
	maxRuleTokens   = 80
)

// CompileRule 把模板编译成 SQL 片段与参数。placeholders 是注册的占位符取值表（键不含花括号）。
func CompileRule(tpl string, placeholders map[string]any) (*RuleExpr, error) {
	if len(tpl) == 0 || len(tpl) > maxRuleBytes || !utf8.ValidString(tpl) {
		return nil, fmt.Errorf("%w: 模板为空或超出 %d 字节", ErrBadExpr, maxRuleBytes)
	}
	toks, err := tokenizeRule(tpl)
	if err != nil {
		return nil, err
	}
	p := &ruleParser{toks: toks, ph: placeholders}
	sql, err := p.parseExpr(0)
	if err != nil {
		return nil, err
	}
	if p.pos != len(p.toks) {
		return nil, fmt.Errorf("%w: 第 %d 个 token 后有多余内容", ErrBadExpr, p.pos+1)
	}
	if len(sql) > maxRuleSQLBytes || len(p.args) > 64 {
		return nil, fmt.Errorf("%w: 编译产物超限", ErrBadExpr)
	}
	return &RuleExpr{SQL: sql, Args: p.args}, nil
}

// RuleExpr 是编译产物：SQL 条件片段（不带 WHERE 关键字）与按序绑定的参数。
type RuleExpr struct {
	SQL  string
	Args []any
}

// And 返回「receiver AND other」的合并条件；两支参数顺序拼接。
func (r *RuleExpr) And(other *RuleExpr) *RuleExpr {
	switch {
	case r == nil:
		return other
	case other == nil:
		return r
	}
	args := append(append([]any(nil), r.Args...), other.Args...)
	return &RuleExpr{SQL: "(" + r.SQL + " AND " + other.SQL + ")", Args: args}
}

// Or 返回「receiver OR other」的合并条件（多角色规则取并集）。
func (r *RuleExpr) Or(other *RuleExpr) *RuleExpr {
	switch {
	case r == nil:
		return other
	case other == nil:
		return r
	}
	args := append(append([]any(nil), r.Args...), other.Args...)
	return &RuleExpr{SQL: "(" + r.SQL + " OR " + other.SQL + ")", Args: args}
}

// ---- tokenizer ----

type ruleTokKind int

const (
	tokIdent ruleTokKind = iota // 列名或关键字（关键字在解析器里按值比对）
	tokNum                      // 数字字面量
	tokStr                      // '字符串'
	tokPH                       // {占位符}
	tokSym                      // = != <> > >= < <= ( ) ,
)

type ruleTok struct {
	kind ruleTokKind
	val  string // ident/num/str/ph 的值（ph 不含花括号）；sym 是符号本身
	pos  int    // 1 起的字符位置，报错定位用
}

func tokenizeRule(tpl string) ([]ruleTok, error) {
	runes := []rune(tpl)
	var toks []ruleTok
	i := 0
	sym2 := func(a, b rune) bool { return i+1 < len(runes) && runes[i] == a && runes[i+1] == b }
	for i < len(runes) {
		r := runes[i]
		switch {
		case r == ' ' || r == '\t' || r == '\n' || r == '\r':
			i++
		case r == '(' || r == ')' || r == ',' || r == '=' || r == '>' || r == '<':
			if sym2('!', '=') || sym2('<', '>') {
				toks = append(toks, ruleTok{tokSym, "!=", i + 1})
				i += 2
				break
			}
			if sym2('>', '=') || sym2('<', '=') {
				toks = append(toks, ruleTok{tokSym, string(runes[i : i+2]), i + 1})
				i += 2
				break
			}
			toks = append(toks, ruleTok{tokSym, string(r), i + 1})
			i++
		case r == '{':
			end := -1
			for j := i + 1; j < len(runes); j++ {
				if runes[j] == '}' {
					end = j
					break
				}
			}
			if end < 0 {
				return nil, fmt.Errorf("%w: 第 %d 列的花括号没有闭合", ErrBadExpr, i+1)
			}
			name := string(runes[i+1 : end])
			if !validIdent(name) {
				return nil, fmt.Errorf("%w: 第 %d 列的占位符名称不合法", ErrBadExpr, i+1)
			}
			toks = append(toks, ruleTok{tokPH, name, i + 1})
			i = end + 1
		case r == '\'':
			var b strings.Builder
			j := i + 1
			for {
				if j >= len(runes) {
					return nil, fmt.Errorf("%w: 第 %d 列的字符串没有闭合", ErrBadExpr, i+1)
				}
				if runes[j] == '\'' {
					if j+1 < len(runes) && runes[j+1] == '\'' {
						b.WriteByte('\'') // '' 转义成字面量单引号
						j += 2
						continue
					}
					break
				}
				b.WriteRune(runes[j])
				j++
			}
			toks = append(toks, ruleTok{tokStr, b.String(), i + 1})
			i = j + 1
		case isIdentStart(r):
			start := i
			for i < len(runes) && (isIdentPart(runes[i])) {
				i++
			}
			word := string(runes[start:i])
			switch {
			case strings.EqualFold(word, "and"), strings.EqualFold(word, "or"), strings.EqualFold(word, "like"),
				strings.EqualFold(word, "in"), strings.EqualFold(word, "is"), strings.EqualFold(word, "null"):
				// 关键字按 ident 值存，解析器按大小写不敏感比对
				toks = append(toks, ruleTok{tokIdent, strings.ToLower(word), start + 1})
			default:
				toks = append(toks, ruleTok{tokIdent, word, start + 1})
			}
		case r == '-' || r == '+' || unicode.IsDigit(r):
			start := i
			if r == '-' || r == '+' {
				i++
				if i >= len(runes) || !unicode.IsDigit(runes[i]) {
					return nil, fmt.Errorf("%w: 第 %d 列的数字不合法", ErrBadExpr, start+1)
				}
			}
			for i < len(runes) && (unicode.IsDigit(runes[i]) || runes[i] == '.') {
				i++
			}
			num := string(runes[start:i])
			if _, err := strconv.ParseFloat(num, 64); err != nil {
				return nil, fmt.Errorf("%w: 第 %d 列的数字不合法", ErrBadExpr, start+1)
			}
			toks = append(toks, ruleTok{tokNum, num, start + 1})
		default:
			return nil, fmt.Errorf("%w: 第 %d 列出现不支持的字符 %q", ErrBadExpr, i+1, string(r))
		}
		if len(toks) > maxRuleTokens {
			return nil, fmt.Errorf("%w: 模板超过 %d 个 token", ErrBadExpr, maxRuleTokens)
		}
	}
	return toks, nil
}

func validIdent(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	for i, r := range s {
		if i == 0 && !isIdentStart(r) {
			return false
		}
		if !isIdentPart(r) {
			return false
		}
	}
	return true
}

func isIdentStart(r rune) bool { return r == '_' || unicode.IsLetter(r) }
func isIdentPart(r rune) bool  { return isIdentStart(r) || unicode.IsDigit(r) }

// ---- parser ----

type ruleParser struct {
	toks []ruleTok
	ph   map[string]any
	args []any
	pos  int
}

func (p *ruleParser) peek() *ruleTok {
	if p.pos < len(p.toks) {
		return &p.toks[p.pos]
	}
	return nil
}

func (p *ruleParser) err(at int, msg string) error {
	return fmt.Errorf("%w: 第 %d 个 token %s", ErrBadExpr, at+1, msg)
}

func (p *ruleParser) parseExpr(depth int) (string, error) {
	if depth > maxRuleDepth {
		return "", fmt.Errorf("%w: 括号嵌套超过 %d 层", ErrBadExpr, maxRuleDepth)
	}
	left, err := p.parseAnd(depth)
	if err != nil {
		return "", err
	}
	for {
		t := p.peek()
		if t == nil || t.kind != tokIdent || t.val != "or" {
			return left, nil
		}
		p.pos++
		right, err := p.parseAnd(depth)
		if err != nil {
			return "", err
		}
		left = left + " OR " + right
	}
}

func (p *ruleParser) parseAnd(depth int) (string, error) {
	if depth > maxRuleDepth {
		return "", fmt.Errorf("%w: 括号嵌套超过 %d 层", ErrBadExpr, maxRuleDepth)
	}
	left, err := p.parseAtom(depth)
	if err != nil {
		return "", err
	}
	for {
		t := p.peek()
		if t == nil || t.kind != tokIdent || t.val != "and" {
			return left, nil
		}
		p.pos++
		right, err := p.parseAtom(depth)
		if err != nil {
			return "", err
		}
		left = left + " AND " + right
	}
}

func (p *ruleParser) parseAtom(depth int) (string, error) {
	t := p.peek()
	if t == nil {
		return "", p.err(len(p.toks), "缺失：表达式不完整")
	}
	if t.kind == tokSym && t.val == "(" {
		p.pos++
		inner, err := p.parseExpr(depth + 1)
		if err != nil {
			return "", err
		}
		if t := p.peek(); t == nil || t.kind != tokSym || t.val != ")" {
			return "", fmt.Errorf("%w: 缺少右括号", ErrBadExpr)
		}
		p.pos++
		return "(" + inner + ")", nil
	}
	if t.kind != tokIdent {
		return "", p.err(p.pos, "应以列名开头")
	}
	col := t.val
	if !validIdent(col) {
		return "", p.err(p.pos, "列名不合法")
	}
	p.pos++

	nt := p.peek()
	if nt == nil {
		return "", p.err(p.pos, "缺少比较符")
	}
	// IS [NOT] NULL
	if nt.kind == tokIdent && nt.val == "is" {
		p.pos++
		not := false
		if t2 := p.peek(); t2 != nil && t2.kind == tokIdent && t2.val == "not" {
			not = true
			p.pos++
		}
		if t2 := p.peek(); t2 == nil || t2.kind != tokIdent || t2.val != "null" {
			return "", fmt.Errorf("%w: IS 后必须是 NULL", ErrBadExpr)
		}
		p.pos++
		if not {
			return col + " IS NOT NULL", nil
		}
		return col + " IS NULL", nil
	}
	// [NOT] IN (列表)
	if nt.kind == tokIdent && (nt.val == "in" || nt.val == "not") {
		not := nt.val == "not"
		p.pos++
		if not {
			if t2 := p.peek(); t2 == nil || t2.kind != tokIdent || t2.val != "in" {
				return "", fmt.Errorf("%w: NOT 后必须是 IN", ErrBadExpr)
			}
			p.pos++
		}
		list, err := p.parseList()
		if err != nil {
			return "", err
		}
		if not {
			return col + " NOT IN " + list, nil
		}
		return col + " IN " + list, nil
	}
	// LIKE
	if nt.kind == tokIdent && nt.val == "like" {
		p.pos++
		v, err := p.parseValue()
		if err != nil {
			return "", err
		}
		return col + " LIKE " + v, nil
	}
	if nt.kind == tokSym {
		switch nt.val {
		case "=", "!=", "<>", ">", ">=", "<", "<=":
			p.pos++
			v, err := p.parseValue()
			if err != nil {
				return "", err
			}
			return col + " " + nt.val + " " + v, nil
		}
	}
	return "", p.err(p.pos, "不支持的比较符")
}

// parseValue 取单个比较值：占位符（绑定）、数字、字符串（绑定）。
func (p *ruleParser) parseValue() (string, error) {
	t := p.peek()
	if t == nil {
		return "", fmt.Errorf("%w: 缺少比较值", ErrBadExpr)
	}
	switch t.kind {
	case tokPH:
		p.pos++
		v, ok := p.ph[t.val]
		if !ok {
			return "", fmt.Errorf("%w: 未注册的占位符 {%s}", ErrBadExpr, t.val)
		}
		p.args = append(p.args, v)
		return "?", nil
	case tokNum:
		p.pos++
		return t.val, nil
	case tokStr:
		p.pos++
		p.args = append(p.args, t.val)
		return "?", nil
	}
	return "", fmt.Errorf("%w: 不支持的比较值形态", ErrBadExpr)
}

// parseList 取 IN / NOT IN 的括号列表：'(' item [',' item]* ')'。
func (p *ruleParser) parseList() (string, error) {
	t := p.peek()
	if t == nil || t.kind != tokSym || t.val != "(" {
		return "", fmt.Errorf("%w: IN / NOT IN 后必须是括号列表", ErrBadExpr)
	}
	p.pos++
	var items []string
	for {
		v, err := p.parseValue()
		if err != nil {
			return "", err
		}
		items = append(items, v)
		t := p.peek()
		if t != nil && t.kind == tokSym && t.val == "," {
			p.pos++
			continue
		}
		break
	}
	if t := p.peek(); t == nil || t.kind != tokSym || t.val != ")" {
		return "", fmt.Errorf("%w: 列表缺少右括号", ErrBadExpr)
	}
	p.pos++
	return "(" + strings.Join(items, ", ") + ")", nil
}
