package codegen

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"nexadmin/core/migrate"
)

// ValidationIssue 是可由界面按 code 翻译的结构化诊断；Detail 保留编译器的原始定位。
type ValidationIssue struct {
	Code     string `json:"code"`
	Severity string `json:"severity"`
	Path     string `json:"path,omitempty"`
	Detail   string `json:"detail,omitempty"`
}

type ValidationCheck struct {
	Code   string `json:"code"`
	Status string `json:"status"`
}

type ValidationReport struct {
	OK        bool              `json:"ok"`
	CheckedAt time.Time         `json:"checkedAt"`
	Checks    []ValidationCheck `json:"checks"`
	Issues    []ValidationIssue `json:"issues"`
}

func newValidationReport() *ValidationReport {
	return &ValidationReport{OK: true, CheckedAt: time.Now().UTC(), Checks: []ValidationCheck{}, Issues: []ValidationIssue{}}
}

func (r *ValidationReport) check(code, status, path, detail string) {
	r.Checks = append(r.Checks, ValidationCheck{Code: code, Status: status})
	if status == "failed" {
		r.OK = false
	}
	if status == "passed" {
		return
	}
	r.Issues = append(r.Issues, ValidationIssue{Code: code, Severity: status, Path: path, Detail: truncateDiagnostic(detail)})
}

func truncateDiagnostic(s string) string {
	s = strings.TrimSpace(s)
	if len(s) <= 12000 {
		return s
	}
	return s[:12000] + "\n…"
}

func (s *Service) validateOutput(ctx context.Context, spec *Spec, out *Output, root string) *ValidationReport {
	report := newValidationReport()
	out.Validation = report
	// Go 编译与 TypeScript 类型检查互相独立，并行跑把一次预览的等待时间压到较慢的那一项。
	var goErr, tsErr error
	var wg sync.WaitGroup
	if spec.HasBackend() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			goErr = s.cachedCompile("go\x00"+root+"\x00"+filesHash(spec.GoModule, out.Files, "go"), func() error {
				return validateGoOutput(ctx, spec, out.Files, root)
			})
		}()
	}
	if spec.HasFrontend() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tsErr = s.cachedCompile("ts\x00"+root+"\x00"+filesHash("", out.Files, "ts"), func() error {
				return validateTypeScriptOutput(ctx, out.Files, root)
			})
		}()
	}
	wg.Wait()
	if spec.HasBackend() {
		report.check("go_build", "passed", "", "")
		if goErr != nil {
			code, status := "go_build_failed", "failed"
			if errorsIsUnavailable(goErr) {
				code, status = "go_build_skipped", "warning"
			}
			report.Checks[len(report.Checks)-1].Status = status
			report.Issues = append(report.Issues, ValidationIssue{Code: code, Severity: status, Detail: truncateDiagnostic(goErr.Error())})
		}
	}
	if spec.HasFrontend() {
		if tsErr != nil {
			status, code := "failed", "typescript_failed"
			if errorsIsUnavailable(tsErr) {
				status, code = "warning", "typescript_skipped"
			}
			report.check(code, status, "", tsErr.Error())
		} else {
			report.check("typescript", "passed", "", "")
		}
	}
	if spec.HasBackend() {
		report.check("sql", "passed", "", "")
		sqlCheck := len(report.Checks) - 1
		for _, f := range out.Files {
			if f.Lang != "sql" {
				continue
			}
			engine := ""
			parts := strings.Split(filepath.ToSlash(f.Path), "/")
			if len(parts) >= 4 {
				engine = parts[2]
			}
			stmts, err := migrate.SplitForEngine(engine, f.Content)
			if err != nil || len(stmts) == 0 {
				report.check("sql_failed", "failed", f.Path, fmt.Sprint(err))
				report.Checks[sqlCheck].Status = "failed"
			}
		}
		report.check("migrations", "passed", "", "")
		if issues := s.migrationIssues(out.Files); len(issues) > 0 {
			report.Checks[len(report.Checks)-1].Status = "failed"
			for _, issue := range issues {
				report.check(issue.Code, "failed", issue.Path, issue.Detail)
			}
		}
	}
	return report
}

const (
	validationCacheTTL = 10 * time.Minute
	validationCacheMax = 64
)

type validationCacheEntry struct {
	err error
	at  time.Time
}

// cachedCompile 按 key 复用编译校验结果（成功与失败都缓存）：同一份生成物在
// preview / install-plan / install 之间不再重复跑 go build 与 tsc。
// 失败也缓存是有意的——内容没变时重编只会得到同一个错误，还会让安装计划白等 90 秒。
func (s *Service) cachedCompile(key string, run func() error) error {
	s.valMu.Lock()
	if s.valCache == nil {
		s.valCache = make(map[string]validationCacheEntry)
	}
	if e, ok := s.valCache[key]; ok && time.Since(e.at) < validationCacheTTL {
		s.valMu.Unlock()
		return e.err
	}
	s.valMu.Unlock()

	err := run()

	s.valMu.Lock()
	if len(s.valCache) >= validationCacheMax {
		var oldestKey string
		var oldest time.Time
		for k, e := range s.valCache {
			if oldestKey == "" || e.at.Before(oldest) {
				oldestKey, oldest = k, e.at
			}
		}
		if oldestKey != "" {
			delete(s.valCache, oldestKey)
		}
	}
	s.valCache[key] = validationCacheEntry{err: err, at: time.Now()}
	s.valMu.Unlock()
	return err
}

// filesHash 把指定语言的文件路径与内容压成一个摘要，作为编译缓存键。
func filesHash(prefix string, files []File, lang string) string {
	h := sha256.New()
	h.Write([]byte(prefix))
	for _, f := range files {
		match := (lang == "go" && f.Lang == "go") || (lang == "ts" && (f.Lang == "ts" || f.Lang == "tsx"))
		if !match {
			continue
		}
		h.Write([]byte(f.Path))
		h.Write([]byte{0})
		h.Write([]byte(f.Content))
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))
}

func errorsIsUnavailable(err error) bool {
	return err != nil && strings.HasPrefix(err.Error(), "unavailable:")
}

func validateGoOutput(ctx context.Context, spec *Spec, files []File, root string) error {
	if root == "" {
		return fmt.Errorf("unavailable: project root with go.mod is not available")
	}
	actual, ok := goModuleLine(filepath.Join(root, "go.mod"))
	if !ok {
		return fmt.Errorf("unavailable: project go.mod has no module directive")
	}
	goBin, err := exec.LookPath("go")
	if err != nil {
		return fmt.Errorf("unavailable: Go toolchain not found in PATH")
	}
	tmp, err := os.MkdirTemp("", "nexadmin-codegen-go-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	mod := actual + "/_codegen_validate"
	goMod := fmt.Sprintf("module %s\n\ngo 1.26.0\n\nrequire %s v0.0.0\n\nreplace %s => %s\n", mod, actual, actual, filepath.ToSlash(root))
	if _, err := os.Stat(filepath.Join(root, "flowlite", "go.mod")); err == nil {
		goMod += fmt.Sprintf("\nreplace github.com/nexadmin/flowlite => %s\n", filepath.ToSlash(filepath.Join(root, "flowlite")))
	}
	if err := os.WriteFile(filepath.Join(tmp, "go.mod"), []byte(goMod), 0o600); err != nil {
		return err
	}
	for _, f := range files {
		if f.Lang != "go" {
			continue
		}
		content := strings.ReplaceAll(f.Content, spec.GoModule+"/", actual+"/")
		full := filepath.Join(tmp, filepath.FromSlash(f.Path))
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(full, []byte(content), 0o600); err != nil {
			return err
		}
	}
	cmdCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cmdCtx, goBin, "build", "-mod=mod", "-trimpath", "./internal/modules/"+spec.Module)
	cmd.Dir = tmp
	cmd.Env = append(os.Environ(), "GOWORK=off")
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = strings.TrimSpace(stdout.String())
		}
		if cmdCtx.Err() != nil {
			detail = "validation timed out: " + detail
		}
		return fmt.Errorf("%w\n%s", err, strings.ReplaceAll(detail, filepath.ToSlash(tmp), "<validation>"))
	}
	return nil
}

func validateTypeScriptOutput(ctx context.Context, files []File, root string) error {
	if root == "" {
		return fmt.Errorf("unavailable: project root is not available")
	}
	web := filepath.Join(root, "web")
	tsc := filepath.Join(web, "node_modules", "typescript", "bin", "tsc")
	if _, err := os.Stat(tsc); err != nil {
		return fmt.Errorf("unavailable: web/node_modules/typescript is not installed")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return fmt.Errorf("unavailable: Node.js not found in PATH")
	}
	cache := filepath.Join(web, "node_modules", ".cache")
	if err := os.MkdirAll(cache, 0o700); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(cache, "nexadmin-codegen-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	for _, f := range files {
		if f.Lang != "ts" && f.Lang != "tsx" {
			continue
		}
		full := filepath.Join(tmp, filepath.FromSlash(f.Path))
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(full, []byte(f.Content), 0o600); err != nil {
			return err
		}
	}
	config := map[string]any{
		"extends": filepath.ToSlash(filepath.Join(web, "tsconfig.json")),
		"compilerOptions": map[string]any{
			"paths":     map[string]any{"@/*": []string{filepath.ToSlash(filepath.Join(web, "src", "*"))}},
			"typeRoots": []string{filepath.ToSlash(filepath.Join(web, "node_modules", "@types"))},
			"types":     []string{"node", "react", "react-dom"},
		},
		"include": []string{
			"web/src/**/*.ts", "web/src/**/*.tsx",
			filepath.ToSlash(filepath.Join(web, "node_modules", "vite", "client.d.ts")),
		},
	}
	raw, _ := json.Marshal(config)
	if err := os.WriteFile(filepath.Join(tmp, "tsconfig.json"), raw, 0o600); err != nil {
		return err
	}
	cmdCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cmdCtx, node, tsc, "--project", filepath.Join(tmp, "tsconfig.json"), "--pretty", "false")
	cmd.Dir = tmp
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = strings.TrimSpace(stdout.String())
		}
		detail = strings.ReplaceAll(detail, filepath.ToSlash(tmp)+"/", "")
		if cmdCtx.Err() != nil {
			detail = "validation timed out: " + detail
		}
		return fmt.Errorf("%w\n%s", err, detail)
	}
	return nil
}

func (s *Service) migrationIssues(files []File) []ValidationIssue {
	var out []ValidationIssue
	applied := map[string]bool{}
	if s.db != nil {
		store, err := migrate.NewGormStore(s.db)
		if err != nil {
			out = append(out, ValidationIssue{Code: "migration_check_failed", Severity: "failed", Detail: err.Error()})
		} else if exists, err := store.HasTable(migrate.Table); err != nil {
			out = append(out, ValidationIssue{Code: "migration_check_failed", Severity: "failed", Detail: err.Error()})
		} else if exists {
			if rows, err := store.Applied(); err != nil {
				out = append(out, ValidationIssue{Code: "migration_check_failed", Severity: "failed", Detail: err.Error()})
			} else {
				for _, rec := range rows {
					if rec.Scope == migrate.ScopeBusiness {
						applied[rec.Version] = true
					}
				}
			}
		}
	}
	root, _ := projectRoot()
	for _, f := range files {
		if f.Lang != "sql" {
			continue
		}
		name := filepath.Base(filepath.FromSlash(f.Path))
		if applied[name] {
			out = append(out, ValidationIssue{Code: "migration_applied", Path: f.Path, Detail: name})
			continue
		}
		if root == "" {
			continue
		}
		full := filepath.Join(root, filepath.FromSlash(f.Path))
		old, err := os.ReadFile(full)
		if err != nil {
			continue
		}
		if migrate.Checksum(string(old)) != migrate.Checksum(f.Content) {
			out = append(out, ValidationIssue{Code: "migration_exists", Path: f.Path, Detail: name})
		}
	}
	return out
}

func contentHash(content string) string {
	sum := sha256.Sum256([]byte(strings.ReplaceAll(content, "\r\n", "\n")))
	return hex.EncodeToString(sum[:])
}
