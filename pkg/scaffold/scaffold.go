// Package scaffold 收拢业务模块脚手架在 CLI（nexadmin add module）与代码生成插件
// （plugins/codegen）之间共用的项目级操作：modules.go 空导入维护、迁移编号计算、
// 项目根与 go.mod 模块路径解析。两处都只通过这里改项目里的共享文件，避免规则分叉。
package scaffold

import (
	"errors"
	"fmt"
	"go/format"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const (
	ModulesMarkBegin = "// nexadmin:modules:begin"
	ModulesMarkEnd   = "// nexadmin:modules:end"
	ModulesFile      = "internal/modules/modules.go"
	MainFile         = "cmd/server/main.go"
)

// ModulesGoTemplate 是 internal/modules/modules.go 的初始内容（标记区为空）。
const ModulesGoTemplate = `// Package modules 汇总业务模块。每个业务模块在自己包的 init() 里调用 core.RegisterBuiltin，
// 标记行之间的空导入由 ^nexadmin add module^ 维护，请勿手改；cmd/server/main.go 已空导入本包。
package modules

import (
` + ModulesMarkBegin + `
` + ModulesMarkEnd + `
)
`

// ErrNoMarkers 表示 modules.go 缺少 nexadmin:modules 标记区。
var ErrNoMarkers = errors.New("modules.go has no nexadmin:modules markers")

var (
	importRe  = regexp.MustCompile(`^_ "([^"]+)"$`)
	migNumRe  = regexp.MustCompile(`^(\d+)_.+\.sql$`)
	engineDir = []string{"mysql", "mariadb", "postgres"}
)

// UpdateModulesFile 幂等地在标记行之间追加空导入（排序、去重）；已存在则原样返回 changed=false。
func UpdateModulesFile(src []byte, importPath string) (out []byte, changed bool, err error) {
	lines := strings.Split(string(src), "\n")
	begin, end := -1, -1
	for i, l := range lines {
		switch strings.TrimSpace(l) {
		case ModulesMarkBegin:
			begin = i
		case ModulesMarkEnd:
			end = i
		}
	}
	if begin < 0 || end <= begin {
		return nil, false, fmt.Errorf("%w: %s", ErrNoMarkers, ModulesFile)
	}
	set := map[string]bool{}
	for _, l := range lines[begin+1 : end] {
		if m := importRe.FindStringSubmatch(strings.TrimSpace(l)); m != nil {
			set[m[1]] = true
		}
	}
	if set[importPath] {
		return src, false, nil
	}
	set[importPath] = true
	paths := make([]string, 0, len(set))
	for p := range set {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	res := append([]string{}, lines[:begin]...)
	res = append(res, "\t"+ModulesMarkBegin)
	for _, p := range paths {
		res = append(res, "\t_ \""+p+"\"")
	}
	res = append(res, "\t"+ModulesMarkEnd)
	res = append(res, lines[end+1:]...)
	return []byte(strings.Join(res, "\n")), true, nil
}

// EnsureMainImport 保证 cmd/server/main.go 空导入了 <mod>/internal/modules；已有则 changed=false。
func EnsureMainImport(src []byte, importPath string) ([]byte, bool, error) {
	if strings.Contains(string(src), `"`+importPath+`"`) {
		return src, false, nil
	}
	lines := strings.Split(string(src), "\n")
	in := false
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, "import (") {
			in = true
		} else if in && t == ")" {
			ins := "\t_ \"" + importPath + "\" // 业务模块（由 nexadmin add module 维护）"
			lines = append(lines[:i], append([]string{ins}, lines[i:]...)...)
			out, err := format.Source([]byte(strings.Join(lines, "\n")))
			if err != nil {
				return nil, false, err
			}
			return out, true, nil
		}
	}
	return nil, false, fmt.Errorf("%s 里没有 import ( ... ) 块，请手动加入: _ %q", MainFile, importPath)
}

// NextMigrationNumber 返回 migrations/business 三个引擎目录里最大编号 + 1（至少 1）。
func NextMigrationNumber(root string) (int, error) {
	maxN := 0
	for _, eng := range engineDir {
		ents, err := os.ReadDir(filepath.Join(root, "migrations", "business", eng))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return 0, err
		}
		for _, e := range ents {
			if m := migNumRe.FindStringSubmatch(e.Name()); m != nil {
				n, _ := strconv.Atoi(m[1])
				if n > maxN {
					maxN = n
				}
			}
		}
	}
	return maxN + 1, nil
}

// MigrationFile 是迁移文件名：三位补零编号 + 表名。
func MigrationFile(n int, name string) string { return fmt.Sprintf("%03d_%s.sql", n, name) }

// ProjectRoot 解析写入根目录：优先 NEXADMIN_ROOT 环境变量，否则用进程工作目录。
// 只有看起来像项目根（有 go.mod）的目录才接受——写错地方比写不了更糟。
func ProjectRoot() (string, error) {
	root := os.Getenv("NEXADMIN_ROOT")
	if root == "" {
		wd, err := os.Getwd()
		if err != nil {
			return "", err
		}
		root = wd
	}
	if _, err := os.Stat(filepath.Join(root, "go.mod")); err != nil {
		return "", fmt.Errorf("%q has no go.mod; set NEXADMIN_ROOT to the project root", root)
	}
	return filepath.Abs(root)
}

// DetectGoModule 是「Go 模块路径」留空时的 import 前缀：从项目根向上找最近的 go.mod，读它的 module 行。
// 母版里得到 nexadmin（与旧默认一致），派生项目里得到用户自己的模块路径——
// 写死 nexadmin 会让二开项目生成的代码 import 一个根本不存在的包。
func DetectGoModule() (string, error) {
	dir, err := ProjectRoot()
	if err != nil {
		if dir, err = os.Getwd(); err != nil {
			return "", err
		}
	}
	for d := filepath.Clean(dir); ; {
		if m, ok := GoModuleLine(filepath.Join(d, "go.mod")); ok {
			return m, nil
		}
		up := filepath.Dir(d)
		if up == d {
			return "", fmt.Errorf("%q 往上没有 go.mod", filepath.Clean(dir))
		}
		d = up
	}
}

// GoModuleLine 读 go.mod 的 module 行（只认 `module <路径>` 单行写法）。
func GoModuleLine(path string) (string, bool) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", false
	}
	for _, l := range strings.Split(string(raw), "\n") {
		if f := strings.Fields(l); len(f) == 2 && f[0] == "module" {
			return strings.Trim(f[1], `"`), true
		}
	}
	return "", false
}
