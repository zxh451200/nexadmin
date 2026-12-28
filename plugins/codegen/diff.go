package codegen

import (
	"fmt"
	"strings"
)

const (
	diffMaxLines = 400
	diffMaxCells = 4_000_000
	diffContext  = 3
)

type diffOp struct {
	kind         byte // ' ' 相同 / '-' 删除 / '+' 新增
	text         string
	oldNo, newNo int
}

// unifiedDiff 生成 old→new 的逐行 diff（带 3 行上下文与 @@ 块头），供安装计划在覆盖前预览。
// 只做展示用途：LCS 矩阵过大时退化为「旧内容全删 + 新内容全增」，总行数超过上限时截断。
func unifiedDiff(path, oldText, newText string) string {
	if oldText == newText {
		return ""
	}
	oldLines := splitDiffLines(oldText)
	newLines := splitDiffLines(newText)
	ops := diffOps(oldLines, newLines)
	var changed []int
	for i, o := range ops {
		if o.kind != ' ' {
			changed = append(changed, i)
		}
	}
	if len(changed) == 0 {
		return ""
	}
	var b strings.Builder
	fmt.Fprintf(&b, "--- a/%s\n+++ b/%s\n", path, path)
	lines := 0
	truncated := false
	for ci := 0; ci < len(changed) && !truncated; {
		start := changed[ci]
		end := start
		for ci+1 < len(changed) && changed[ci+1]-end <= 2*diffContext {
			ci++
			end = changed[ci]
		}
		ci++
		hStart := start - diffContext
		if hStart < 0 {
			hStart = 0
		}
		hEnd := end + diffContext + 1
		if hEnd > len(ops) {
			hEnd = len(ops)
		}
		oldBefore, newBefore := 0, 0
		for _, o := range ops[:hStart] {
			if o.kind != '+' {
				oldBefore++
			}
			if o.kind != '-' {
				newBefore++
			}
		}
		oldCount, newCount := 0, 0
		for _, o := range ops[hStart:hEnd] {
			if o.kind != '+' {
				oldCount++
			}
			if o.kind != '-' {
				newCount++
			}
		}
		oldStart, newStart := oldBefore+1, newBefore+1
		if oldCount == 0 {
			oldStart = oldBefore
		}
		if newCount == 0 {
			newStart = newBefore
		}
		fmt.Fprintf(&b, "@@ -%d,%d +%d,%d @@\n", oldStart, oldCount, newStart, newCount)
		lines++
		for _, o := range ops[hStart:hEnd] {
			if lines >= diffMaxLines {
				b.WriteString("… (diff truncated)\n")
				truncated = true
				break
			}
			b.WriteByte(o.kind)
			b.WriteString(o.text)
			b.WriteByte('\n')
			lines++
		}
	}
	return b.String()
}

func splitDiffLines(s string) []string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	if s == "" {
		return nil
	}
	s = strings.TrimSuffix(s, "\n")
	return strings.Split(s, "\n")
}

func diffOps(a, b []string) []diffOp {
	n, m := len(a), len(b)
	if n*m > diffMaxCells {
		ops := make([]diffOp, 0, n+m)
		for i, l := range a {
			ops = append(ops, diffOp{kind: '-', text: l, oldNo: i + 1})
		}
		for j, l := range b {
			ops = append(ops, diffOp{kind: '+', text: l, newNo: j + 1})
		}
		return ops
	}
	dp := make([][]int, n+1)
	for i := range dp {
		dp[i] = make([]int, m+1)
	}
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			switch {
			case a[i] == b[j]:
				dp[i][j] = dp[i+1][j+1] + 1
			case dp[i+1][j] >= dp[i][j+1]:
				dp[i][j] = dp[i+1][j]
			default:
				dp[i][j] = dp[i][j+1]
			}
		}
	}
	ops := make([]diffOp, 0, n+m)
	i, j := 0, 0
	for i < n && j < m {
		switch {
		case a[i] == b[j]:
			ops = append(ops, diffOp{kind: ' ', text: a[i], oldNo: i + 1, newNo: j + 1})
			i++
			j++
		case dp[i+1][j] >= dp[i][j+1]:
			ops = append(ops, diffOp{kind: '-', text: a[i], oldNo: i + 1})
			i++
		default:
			ops = append(ops, diffOp{kind: '+', text: b[j], newNo: j + 1})
			j++
		}
	}
	for ; i < n; i++ {
		ops = append(ops, diffOp{kind: '-', text: a[i], oldNo: i + 1})
	}
	for ; j < m; j++ {
		ops = append(ops, diffOp{kind: '+', text: b[j], newNo: j + 1})
	}
	return ops
}
