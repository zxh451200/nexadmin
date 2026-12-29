package engine

import (
	"strconv"
	"strings"
)

// EvalCondition 计算条件表达式（形如 "amount>10000"、"level==high"）。
// 支持运算符：>= <= == != > <；左值是流程变量名，右值是数字或字符串字面量。
// 空表达式返回 true（默认流）；无法解析的表达式返回 false（宁可不通分支，也不误走分支）。
//
// 解析口径（简单词法扫描，不支持 && / || 等复合表达式）：
//   - 运算符取表达式中「最靠左」的一个，同位置优先双字符运算符；
//   - 右值可用单/双引号包裹为字符串字面量，引号只剥离一层，内部不允许再出现同种引号；
//   - == / != 一律按字符串精确比较（引号字面量原样比较，数字字面量也按字面比较，
//     因此 "001" == "1"、"1.0" == "1" 均为 false）；
//   - > < >= <= 要求两侧都是规范十进制数字（不允许前导零、千分位、科学计数法等），
//     字符串字面量参与大小比较一律为 false。
func EvalCondition(expr string, vars map[string]string) bool {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return true
	}
	op, i := findOp(expr)
	if i < 0 {
		return false
	}
	left := strings.TrimSpace(expr[:i])
	rightRaw := strings.TrimSpace(expr[i+len(op):])
	if left == "" || rightRaw == "" {
		return false
	}
	lv, ok := vars[left]
	if !ok {
		return false
	}
	quoted, lit, ok := parseLiteral(rightRaw)
	if !ok {
		return false
	}
	switch op {
	case "==":
		return strings.TrimSpace(lv) == lit
	case "!=":
		return strings.TrimSpace(lv) != lit
	}
	if quoted {
		return false
	}
	af, aok := parseNumber(lv)
	bf, bok := parseNumber(lit)
	if !aok || !bok {
		return false
	}
	switch op {
	case ">":
		return af > bf
	case "<":
		return af < bf
	case ">=":
		return af >= bf
	case "<=":
		return af <= bf
	}
	return false
}

// findOp 返回最靠左的运算符及其下标；同一位置优先匹配双字符运算符。
func findOp(expr string) (string, int) {
	for i := 0; i < len(expr); i++ {
		if i+1 < len(expr) {
			switch expr[i : i+2] {
			case ">=", "<=", "==", "!=":
				return expr[i : i+2], i
			}
		}
		if expr[i] == '>' || expr[i] == '<' {
			return expr[i : i+1], i
		}
	}
	return "", -1
}

// parseLiteral 解析右值字面量：引号包裹返回 quoted=true 与去引号后的内容；
// 裸值返回 quoted=false 与原文（含引号或空串视为非法）。
func parseLiteral(raw string) (quoted bool, lit string, ok bool) {
	if raw == "" {
		return false, "", false
	}
	if q := raw[0]; q == '"' || q == '\'' {
		if len(raw) < 2 || raw[len(raw)-1] != q {
			return false, "", false
		}
		inner := raw[1 : len(raw)-1]
		if strings.IndexByte(inner, q) >= 0 {
			return false, "", false
		}
		return true, inner, true
	}
	if strings.ContainsAny(raw, `"'`) {
		return false, "", false
	}
	return false, raw, true
}

// parseNumber 解析规范十进制数字：可选负号、无前导零的整数、可选小数部分。
func parseNumber(s string) (float64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	body := s
	if body[0] == '-' {
		body = body[1:]
	}
	if body == "" {
		return 0, false
	}
	intPart, fracPart, hasDot := strings.Cut(body, ".")
	if intPart == "" || (len(intPart) > 1 && intPart[0] == '0') {
		return 0, false
	}
	if hasDot && fracPart == "" {
		return 0, false
	}
	for _, r := range intPart + fracPart {
		if r < '0' || r > '9' {
			return 0, false
		}
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, false
	}
	return f, true
}
