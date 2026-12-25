package main

// F 类：HTTP 响应文案硬编码中文。文案必须走 i18n key（core/i18n/locales），
// 否则英文界面会冒出中文；校验详情这类「作为上层文案参数」的文本用 i18n.NewDetail(key) 传，
// 由 i18n.T 按请求语言渲染（见 core/i18n.DetailError）。
//
// 只扫直接写进响应的字面量：response.*( ... 含中文 ) 与 .WithMsg("含中文")。
// CLI / 启动日志 / 数据（拼音表、行政区划名）不在此列——它们不是接口文案。

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

type ZhMsgIssue struct {
	Loc
	Call string `json:"call"` // 命中的构造器/方法
	Text string `json:"text"` // 命中行（截断）
}

var (
	// 同行出现 response.<构造器>( 且参数里有中文字面量。
	zhResponseRe = regexp.MustCompile(`response\.(BadRequest|Unauthorized|Forbidden|NotFound|Conflict|Unavailable|New|Locked)\(.*"([^"]*[\p{Han}][^"]*)"`)
	// .WithMsg("中文") 直接覆盖文案。
	zhWithMsgRe = regexp.MustCompile(`\.WithMsg\(\s*"([^"]*[\p{Han}][^"]*)"`)
	// i18n.NewDetail("中文") 把中文当 key 传（key 必须是点分标识符）。
	zhDetailRe = regexp.MustCompile(`i18n\.NewDetail\(\s*"([^"]*[\p{Han}][^"]*)"`)
)

// zhMsgAllow 是明确豁免的调试文案：mock 支付渠道的提示自带 "mock: " 前缀，
// 只用于本地联调，不面向终端用户，故不纳入 i18n。
var zhMsgAllow = map[string]bool{
	"plugins/pay/mock.go": true,
}

// checkZhMsgs 扫描 HTTP 响应里硬编码的中文字面量。返回问题清单与扫描文件数。
func checkZhMsgs(root string) ([]ZhMsgIssue, int, error) {
	var issues []ZhMsgIssue
	scanned := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, rerr := filepath.Rel(root, path)
		if rerr != nil {
			return rerr
		}
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			for _, skip := range zhMsgSkipDirs {
				if rel == strings.TrimSuffix(skip, "/") || strings.HasPrefix(rel+"/", skip) {
					return filepath.SkipDir
				}
			}
			return nil
		}
		if !strings.HasSuffix(rel, ".go") || strings.HasSuffix(rel, "_test.go") {
			return nil
		}
		if zhMsgAllow[rel] {
			return nil
		}
		data, rerr := os.ReadFile(path)
		if rerr != nil {
			return rerr
		}
		scanned++
		for i, line := range strings.Split(string(data), "\n") {
			trimmed := strings.TrimSpace(line)
			if strings.HasPrefix(trimmed, "//") {
				continue
			}
			loc := Loc{File: rel, Line: i + 1}
			if m := zhWithMsgRe.FindStringSubmatch(line); m != nil {
				issues = append(issues, ZhMsgIssue{Loc: loc, Call: "WithMsg", Text: m[1]})
				continue
			}
			if m := zhResponseRe.FindStringSubmatchIndex(line); m != nil {
				// .Wrap(fmt.Errorf("...")) 里的中文是只进日志的内部细节，不是响应文案。
				if prefix := line[:m[1]]; !strings.Contains(prefix, "fmt.Errorf(") && !strings.Contains(prefix, "errors.New(") {
					issues = append(issues, ZhMsgIssue{Loc: loc, Call: "response." + line[m[2]:m[3]], Text: line[m[4]:m[5]]})
				}
				continue
			}
			if m := zhDetailRe.FindStringSubmatch(line); m != nil {
				issues = append(issues, ZhMsgIssue{Loc: loc, Call: "i18n.NewDetail", Text: m[1]})
			}
		}
		return nil
	})
	if err != nil {
		return nil, 0, err
	}
	sort.SliceStable(issues, func(i, j int) bool {
		if issues[i].File != issues[j].File {
			return issues[i].File < issues[j].File
		}
		return issues[i].Line < issues[j].Line
	})
	return issues, scanned, nil
}

// zhMsgSkipDirs 与 errKeySkipDirs 同口径：CLI、脚本、前端、供应商树都不扫。
var zhMsgSkipDirs = []string{".git", ".qoder", "nexadmin-vendor", "node_modules", "web", "scripts", "testdata", "testkit", ".mimosa", "vendor", "cmd", "migrations", "docs", "deploy", "config", "data", "logs"}
