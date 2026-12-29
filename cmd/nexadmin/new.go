package main

import (
	"errors"
	"fmt"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"nexadmin/core/plugin"
	"nexadmin/core/plugin/market"
)

const oldModule = "nexadmin"

var (
	projectNameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
	pkgNameRe     = regexp.MustCompile(`("name"\s*:\s*)"[^"]*"`)
)

type newOptions struct {
	Name        string
	Out         string
	Module      string
	WithPlugins bool
	Plugins     []string
	WithoutTotp bool
	Git         bool
}

// pluginPresets 是 --plugins 可写的别名。预设只是一份策展清单，不是依赖闭包——
// 全仓插件之间没有相互依赖（plugin.yaml 只有 requires_nexadmin），归对类就够用；
// TestPluginPresetsMatchManifests 在有人新增插件忘了归类时把它喊红。
var pluginPresets = map[string][]string{
	// basic：free 插件，开箱即用，不需要授权文件
	"basic": {"crm", "cron", "codegen", "imports", "ldap", "maps", "realname", "totp"},
	// standard：basic + 三件 pro。pro 随包编译进来但默认休眠，导入授权即生效，不必再重建
	"standard": {"crm", "cron", "codegen", "imports", "ldap", "maps", "realname", "totp", "report", "audit", "security"},
}

// expandPluginPresets 把别名换成插件 id；不是别名的原样交给 validateCarryPlugins 报错。
func expandPluginPresets(list []string) []string {
	out := make([]string, 0, len(list))
	for _, p := range list {
		if preset, ok := pluginPresets[p]; ok {
			out = append(out, preset...)
			continue
		}
		out = append(out, p)
	}
	return out
}

// carryPlugins 是 --with-plugins 之外要逐个下发的插件：默认只有安全基线 totp。
// --plugins 里点名 totp 也只会带一次；--without-totp 只是撤掉基线，压不过显式点名。
func carryPlugins(o newOptions) []string {
	list := make([]string, 0, len(o.Plugins)+1)
	if !o.WithoutTotp {
		list = append(list, "totp")
	}
	for _, p := range expandPluginPresets(o.Plugins) {
		if !slices.Contains(list, p) {
			list = append(list, p)
		}
	}
	return list
}

// listPluginIDs 列出模板 plugins/ 下可下发的插件 id，供 --plugins 报错时给全清单。
// 只算目录里带 plugin.yaml 的：没清单的目录拷进项目只会得到一个空包和一条编译不过的 import。
func listPluginIDs(root string) []string {
	ents, err := os.ReadDir(filepath.Join(root, "plugins"))
	if err != nil {
		return nil
	}
	var ids []string
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		if _, err := os.Stat(filepath.Join(root, "plugins", e.Name(), plugin.ManifestFile)); err != nil {
			continue
		}
		ids = append(ids, e.Name())
	}
	sort.Strings(ids)
	return ids
}

// validateCarryPlugins 在拷贝之前先检查点名的插件：一个拼错的 id 不该换来一个半成品项目目录，
// 而带路径分隔符的名字会直接拼进 plugins/<id> 的拷贝路径，必须在这里挡掉。
func validateCarryPlugins(root string, o newOptions) error {
	if o.WithoutTotp {
		// 预设里含 totp，而 carryPlugins 的规则是「显式点名压过 --without-totp」——
		// 两个旗标同时给，结果只会是 --without-totp 静默失效，不如当场说清。
		for _, raw := range o.Plugins {
			if list, ok := pluginPresets[raw]; ok && slices.Contains(list, "totp") {
				return fmt.Errorf("--without-totp 与预设 %q 冲突：%s 里就含 totp。要留 totp 就去掉 --without-totp，要去掉 totp 就改用 --plugins 逐个点名", raw, raw)
			}
		}
	}
	explicit := expandPluginPresets(o.Plugins)
	for _, id := range carryPlugins(o) {
		if !projectNameRe.MatchString(id) {
			return fmt.Errorf("插件名不合法: %q（只能是字母数字 . _ -，且不以分隔符开头）", id)
		}
		if !slices.Contains(explicit, id) {
			continue // 基线（totp）由框架保证存在，不在这里挡点名之外的路
		}
		dir := filepath.Join(root, "plugins", id)
		if _, err := os.Stat(dir); err != nil {
			return fmt.Errorf("模板里没有插件 %q；可用预设：%s；可选插件：%s",
				id, strings.Join(presetNames(), " / "), strings.Join(listPluginIDs(root), ", "))
		}
		if _, err := os.Stat(filepath.Join(dir, plugin.ManifestFile)); err != nil {
			return fmt.Errorf("插件 %q 的目录里没有 %s：它还没成型（清单未上架），下发进项目只会得到一个空目录和一条编译不过的 import；可选插件：%s",
				id, plugin.ManifestFile, strings.Join(listPluginIDs(root), ", "))
		}
	}
	return nil
}

// presetNames 是排好序的预设别名清单（报错文案要稳定，不能按 map 遍历顺序拼）。
func presetNames() []string {
	names := make([]string, 0, len(pluginPresets))
	for name := range pluginPresets {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// ---- 排除规则 ----

// newSkip 判断模板里的相对路径（正斜杠）是否不拷贝；isDir 表示该条目是目录。
func newSkip(rel string, isDir bool, withPlugins bool) bool {
	parts := strings.Split(rel, "/")
	base := parts[len(parts)-1]
	for _, p := range parts {
		if strings.HasPrefix(p, ".nexadmin-recovery-") || strings.HasPrefix(p, ".nexadmin-txn-") ||
			p == ".git" || p == "node_modules" || p == "bin" || p == "__pycache__" ||
			// 平台/IDE/本地助手杂项：不属于项目源码，派生与打包都不应带入
			p == ".idea" || p == ".vscode" || p == ".claude" || strings.HasPrefix(p, ".workbuddy") {
			return true
		}
	}
	if !isDir && (strings.HasSuffix(base, ".log") || strings.HasSuffix(base, ".pyc") ||
		base == ".DS_Store" || base == "Thumbs.db" || base == "desktop.ini") {
		return true
	}
	if base == ".env.local" || (strings.HasPrefix(base, ".env.") && strings.HasSuffix(base, ".local")) { // 用户本地覆盖（任意目录，如 web/.env.local）：不属于任何分区，不下发
		return true
	}
	switch rel {
	case "dist", "web/dist", "backup", ".dev-keys", trashDir, filesRecord, ".env.local",
		"config/config.yaml", "scripts/derive_check", "scripts/contract_check", "scripts/gen_icons", ".github/workflows/derive.yml",
		"nexadmin-vendor":
		return true
	}
	if strings.HasPrefix(rel, "scripts/derive_check/") || strings.HasPrefix(rel, "scripts/contract_check/") || strings.HasPrefix(rel, "scripts/gen_icons/") || strings.HasPrefix(rel, "backup/") ||
		strings.HasPrefix(rel, ".dev-keys/") || strings.HasPrefix(rel, trashDir+"/") ||
		strings.HasPrefix(rel, "nexadmin-vendor/") { // 发行方私有资料（授权签发后台/文档站源/运营手册），不随框架包下发
		return true
	}
	// data/*、logs/*：只保留 .gitkeep
	for _, d := range []string{"data", "logs"} {
		if strings.HasPrefix(rel, d+"/") && rel != d+"/.gitkeep" {
			return true
		}
	}
	if !withPlugins {
		// plugins/ 下除 plugins.go 外的目录；web/src/plugins/ 下除 .gitkeep 外的目录
		if len(parts) >= 2 && parts[0] == "plugins" && (isDir || len(parts) > 2) {
			return true
		}
		if len(parts) >= 4 && parts[0] == "web" && parts[1] == "src" && parts[2] == "plugins" && (isDir || len(parts) >= 5) {
			return true
		}
	}
	return false
}

// copyDefaultPlugin 复制随项目交付的插件（plugins/<id> 与 web/src/plugins/<id>），
// 基线插件和 --plugins 点名的插件都走这里。最小模板可能不带该插件，此时返回 false 且不写导入。
func copyDefaultPlugin(root, dst, id string) (bool, error) {
	copied := false
	for _, rel := range []string{filepath.Join("plugins", id), filepath.Join("web", "src", "plugins", id)} {
		src := filepath.Join(root, rel)
		if st, err := os.Stat(src); err != nil || !st.IsDir() {
			continue
		}
		if _, err := copyTemplate(src, filepath.Join(dst, rel), true); err != nil {
			return false, err
		}
		copied = true
	}
	return copied, nil
}

// copyTemplate 把 src 拷到 dst（保留文件权限，拒绝非常规文件），返回拷贝的文件数。
func copyTemplate(src, dst string, withPlugins bool) (int, error) {
	n := 0
	absDst, _ := filepath.Abs(dst)
	err := filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		r, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		if r == "." {
			return nil
		}
		rel := filepath.ToSlash(r)
		if abs, _ := filepath.Abs(p); abs == absDst {
			return filepath.SkipDir
		}
		if newSkip(rel, d.IsDir(), withPlugins) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		target := filepath.Join(dst, r)
		switch {
		case d.IsDir():
			return os.MkdirAll(target, 0o755)
		case d.Type()&fs.ModeSymlink != 0:
			return fmt.Errorf("源码含非常规文件，无法复制: %s", rel)
		case d.Type().IsRegular():
			st, err := d.Info()
			if err != nil {
				return err
			}
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			if err := market.CopyFile(p, target); err != nil {
				return err
			}
			n++
			return os.Chmod(target, st.Mode().Perm())
		}
		return fmt.Errorf("源码含非常规文件，无法复制: %s", rel)
	})
	return n, err
}

// ---- 改写 ----

// clearPluginImports 清空 plugins.go 两个标记行之间的空导入（复用 plugin install/remove 的改写函数）。
func clearPluginImports(src []byte) ([]byte, error) {
	lines := strings.Split(string(src), "\n")
	in := false
	var paths []string
	for _, l := range lines {
		switch strings.TrimSpace(l) {
		case market.MarkBegin:
			in = true
		case market.MarkEnd:
			in = false
		default:
			if in {
				if m := market.ImportRe.FindStringSubmatch(l); m != nil {
					paths = append(paths, m[1])
				}
			}
		}
	}
	out := src
	var err error
	for _, p := range paths {
		if out, err = market.UpdatePluginsFile(out, p, false); err != nil {
			return nil, err
		}
	}
	if len(paths) == 0 { // 没有导入也校验一下标记行
		return market.UpdatePluginsFile(src, "", false)
	}
	return out, nil
}

// rewriteImports 用 go/parser 只改 import 声明里以 old 开头的路径，注释与其他字符串不动。
func rewriteImports(src []byte, filename, old, nw string) ([]byte, bool, error) {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, filename, src, parser.ImportsOnly|parser.ParseComments)
	if err != nil {
		return nil, false, err
	}
	type edit struct {
		start, end int
		text       string
	}
	var edits []edit
	for _, imp := range f.Imports {
		path, err := strconv.Unquote(imp.Path.Value)
		if err != nil {
			continue
		}
		if path != old && !strings.HasPrefix(path, old+"/") {
			continue
		}
		edits = append(edits, edit{
			start: fset.Position(imp.Path.Pos()).Offset,
			end:   fset.Position(imp.Path.End()).Offset,
			text:  strconv.Quote(nw + strings.TrimPrefix(path, old)),
		})
	}
	if len(edits) == 0 {
		return src, false, nil
	}
	sort.Slice(edits, func(i, j int) bool { return edits[i].start > edits[j].start })
	out := append([]byte{}, src...)
	for _, e := range edits {
		out = append(out[:e.start], append([]byte(e.text), out[e.end:]...)...)
	}
	return out, true, nil
}

// rewriteGoMod 只改 module 行。
func rewriteGoMod(src []byte, mod string) ([]byte, error) {
	lines := strings.Split(string(src), "\n")
	for i, l := range lines {
		if f := strings.Fields(l); len(f) == 2 && f[0] == "module" {
			lines[i] = "module " + mod
			return []byte(strings.Join(lines, "\n")), nil
		}
	}
	return nil, errors.New("go.mod 里没有 module 行")
}

func rewriteModulePath(root, mod string) (int, error) {
	n := 0
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || !strings.HasSuffix(p, ".go") {
			return nil
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		out, changed, err := rewriteImports(raw, p, oldModule, mod)
		if err != nil {
			return fmt.Errorf("解析 %s 失败: %w", p, err)
		}
		if !changed {
			return nil
		}
		n++
		return os.WriteFile(p, out, 0o644)
	})
	if err != nil {
		return n, err
	}
	gm := filepath.Join(root, "go.mod")
	raw, err := os.ReadFile(gm)
	if err != nil {
		return n, err
	}
	out, err := rewriteGoMod(raw, mod)
	if err != nil {
		return n, err
	}
	return n, os.WriteFile(gm, out, 0o644)
}

// rewritePackageName 改 web/package.json 的第一个 "name" 字段，保留其余排版。
func rewritePackageName(root, name string) error {
	p := filepath.Join(root, "web", "package.json")
	raw, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	done := false
	out := pkgNameRe.ReplaceAllFunc(raw, func(m []byte) []byte {
		if done {
			return m
		}
		done = true
		return pkgNameRe.ReplaceAll(m, []byte(`${1}`+strconv.Quote(name)))
	})
	if !done {
		return errors.New("web/package.json 里没有 name 字段")
	}
	return os.WriteFile(p, out, 0o644)
}
