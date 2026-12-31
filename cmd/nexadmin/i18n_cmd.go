package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	coreai "nexadmin/core/ai"
	"nexadmin/core/plugin/market"

	"gopkg.in/yaml.v3"
)

const i18nUsage = `用法:
  nexadmin i18n add <locale> [--name <显示名>] [--dir ltr|rtl] [--translate]
  nexadmin i18n check [--all] [--strict] [--gate]

check 默认只提示（退出码 0）并报告各语言覆盖率、缺失 key 与占位符不一致；
--strict 时存在缺失 key、占位符不一致或残留 _untranslated 标记即返回非零（适合词条已全量补齐的项目）；
--gate 为 CI 门禁口径：仅在占位符不一致、残留 _untranslated 标记或解析警告时返回非零（时区城市名等允许回退的字典缺失不误红）。`

const untranslatedKey = "_untranslated"

var localeRe = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$`)

// 常见语言的显示名；其他语言用 --name，缺省显示 locale 代码。
var knownLangs = map[string]string{
	"fr-FR": "Français", "de-DE": "Deutsch", "es-ES": "Español", "ja-JP": "日本語", "ko-KR": "한국어",
	"ru-RU": "Русский", "pt-BR": "Português (Brasil)", "it-IT": "Italiano", "ar-SA": "العربية", "he-IL": "עברית",
	"zh-TW": "繁體中文", "th-TH": "ไทย", "vi-VN": "Tiếng Việt", "tr-TR": "Türkçe", "id-ID": "Bahasa Indonesia",
}

var rtlRe = regexp.MustCompile(`^(ar|he|fa|ur)(-|$)`)

func cmdI18n(args []string, out io.Writer) error {
	if len(args) < 1 {
		return errors.New(i18nUsage)
	}
	root, err := findRoot()
	if err != nil {
		return err
	}
	switch args[0] {
	case "add":
		return cmdI18nAdd(root, args[1:], out)
	case "check":
		return cmdI18nCheck(root, args[1:], out)
	}
	return errors.New(i18nUsage)
}

// ---- config/config.yaml 的 languages 行（纯函数） ----

func yamlScalar(s string) string {
	if strings.ContainsAny(s, ",{}:#\"'[]&*!|>%@`") || strings.TrimSpace(s) != s {
		b, _ := json.Marshal(s)
		return string(b)
	}
	return s
}

// languagesBlock 返回 src 中 languages: 块的 [start, end) 行区间；没有返回 -1。
func languagesBlock(lines []string) (int, int) {
	start := -1
	for i, l := range lines {
		if strings.HasPrefix(l, "languages:") {
			start = i
			break
		}
	}
	if start < 0 {
		return -1, -1
	}
	end := start + 1
	for end < len(lines) {
		l := lines[end]
		if strings.TrimSpace(l) != "" && !strings.HasPrefix(l, " ") && !strings.HasPrefix(l, "\t") && !strings.HasPrefix(l, "-") && !strings.HasPrefix(l, "#") {
			break
		}
		end++
	}
	return start, end
}

// addLanguageLine 在 config.yaml 文本里加一行语言配置（幂等）。没有 languages: 块时，
// 以 defaults（config/default.yaml 的文本）里的语言列表为底整块写出，避免覆盖掉默认语言。
func addLanguageLine(cfg, defaults, code, name, dir string) (string, bool, error) {
	row := fmt.Sprintf("  - { code: %s, name: %s, dir: %s }", code, yamlScalar(name), dir)
	lines := strings.Split(cfg, "\n")
	s, e := languagesBlock(lines)
	if s >= 0 {
		for _, l := range lines[s:e] {
			if regexp.MustCompile(`code:\s*["']?` + regexp.QuoteMeta(code) + `["']?\s*[,}]`).MatchString(l) {
				return cfg, false, nil
			}
		}
		last := s
		for i := s + 1; i < e; i++ {
			if strings.HasPrefix(strings.TrimSpace(lines[i]), "-") {
				last = i
			}
		}
		lines = append(lines[:last+1], append([]string{row}, lines[last+1:]...)...)
		return strings.Join(lines, "\n"), true, nil
	}
	dl := strings.Split(defaults, "\n")
	ds, de := languagesBlock(dl)
	if ds < 0 {
		return "", false, errors.New("config/default.yaml 里没有 languages: 块，无法生成语言配置")
	}
	block := []string{"languages:"}
	for _, l := range dl[ds+1 : de] {
		if strings.TrimSpace(l) != "" && !strings.HasPrefix(strings.TrimSpace(l), "#") {
			block = append(block, l)
		}
	}
	block = append(block, row)
	out := strings.TrimRight(cfg, "\n")
	if out != "" {
		out += "\n"
	}
	return out + strings.Join(block, "\n") + "\n", true, nil
}

type i18nWrite struct {
	rel  string
	data []byte
}

func translateWrites(writes []i18nWrite, to string) error {
	base := coreai.Config{Enabled: true, BaseURL: os.Getenv("NEXADMIN_AI_BASE_URL"), APIKey: os.Getenv("NEXADMIN_AI_API_KEY"), Model: os.Getenv("NEXADMIN_AI_MODEL"), Timeout: 90 * time.Second, MaxTokens: 8192}
	if !base.Ready() {
		return errors.New("--translate 需要 NEXADMIN_AI_BASE_URL、NEXADMIN_AI_MODEL，以及公网模型所需的 NEXADMIN_AI_API_KEY")
	}
	gw := coreai.NewGateway(func(context.Context) (coreai.Config, error) { return base, nil }, nil, time.UTC)
	gw.Limiter = nil
	for i := range writes {
		var err error
		if writes[i].rel == "config/config.yaml" {
			continue // 配置中的 locale code、方向和显示名不能被模型改写。
		}
		switch filepath.Ext(writes[i].rel) {
		case ".json":
			writes[i].data, err = translateJSON(gw, writes[i].data, to)
		case ".yaml":
			writes[i].data, err = translateYAML(gw, writes[i].data, to)
		}
		if err != nil {
			return fmt.Errorf("翻译 %s: %w", writes[i].rel, err)
		}
	}
	return nil
}

// 机翻占位符与长度约束：coreai.Gateway 每次调用上限为 MaxBatchItems 条与 MaxTranslateRunes 字符，
// 只按条数切批遇到长富文本/长提示很容易超 8000 字符导致整批报错；这里同时按字符数切批。
const (
	i18nBatchMaxItems = 40
	i18nBatchMaxRunes = 6000
)

var (
	cliPrintfToken = regexp.MustCompile(`%%|%(?:\[[1-9][0-9]*\])?[-+# 0]*(?:[0-9]+|\*|\[[1-9][0-9]*\]\*)?(?:\.(?:[0-9]+|\*|\[[1-9][0-9]*\]\*))?(?:\[[1-9][0-9]*\])?[vTtbcdoOqxXUeEfFgGspw]`)
	cliNamedToken  = regexp.MustCompile(`\{\{[A-Za-z_0-9][A-Za-z0-9_.]*\}\}|\{[A-Za-z_0-9][A-Za-z0-9_.]*\}`)
)

// cliSamePlaceholders 与 plugins/i18n-editor 的 samePlaceholders 同口径：printf 顺序不变，命名占位符多重集相等。
func cliSamePlaceholders(source, value string) bool {
	printf := func(text string) []string {
		var out []string
		for _, t := range cliPrintfToken.FindAllString(text, -1) {
			if t != "%%" {
				out = append(out, t)
			}
		}
		return out
	}
	eq := func(a, b []string) bool {
		if len(a) != len(b) {
			return false
		}
		sort.Strings(a)
		sort.Strings(b)
		for i := range a {
			if a[i] != b[i] {
				return false
			}
		}
		return true
	}
	// namedToken 的 {name} 多重集要忽略顺序、printf 必须保留顺序：分开比较。
	namedOK := eq(cliNamedToken.FindAllString(source, -1), cliNamedToken.FindAllString(value, -1))
	pa, pb := printf(source), printf(value)
	printfOK := len(pa) == len(pb)
	if printfOK {
		for i := range pa {
			if pa[i] != pb[i] {
				printfOK = false
				break
			}
		}
	}
	return namedOK && printfOK
}

func translateStrings(gw *coreai.Gateway, texts []string, to string) ([]string, error) {
	out := append([]string(nil), texts...)
	who := coreai.Caller{UserID: "nexadmin-cli", TenantID: "platform", Exempt: true}
	type batch struct{ start, end int }
	var batches []batch
	start, runes := 0, 0
	for i, text := range texts {
		n := len([]rune(text))
		if i > start && (i-start >= i18nBatchMaxItems || runes+n > i18nBatchMaxRunes) {
			batches = append(batches, batch{start, i})
			start, runes = i, 0
		}
		runes += n
	}
	if len(texts) > start {
		batches = append(batches, batch{start, len(texts)})
	}
	for _, b := range batches {
		got, err := gw.Translate(context.Background(), who, coreai.TranslateRequest{Texts: texts[b.start:b.end], From: "en-US", To: to, Format: "text"})
		if err != nil {
			return nil, err
		}
		for i, src := range texts[b.start:b.end] {
			if i >= len(got) {
				return nil, fmt.Errorf("模型返回译文条数不足（第 %d 条起）", b.start)
			}
			if !cliSamePlaceholders(src, got[i]) {
				// 单条占位符被模型弄丢/新增时单独重试一次，仍失败则整体报错（不写出带坏占位的文件）。
				one, oerr := gw.Translate(context.Background(), who, coreai.TranslateRequest{Texts: []string{src}, From: "en-US", To: to, Format: "text"})
				if oerr != nil || len(one) != 1 || !cliSamePlaceholders(src, one[0]) {
					return nil, fmt.Errorf("第 %d 条译文占位符与原文不一致: %q", b.start+i, src)
				}
				out[b.start+i] = one[0]
				continue
			}
			out[b.start+i] = got[i]
		}
	}
	return out, nil
}

// sortedJSONKeys 让遍历顺序确定：同一对象在收集与回填两阶段必须按同一顺序走，
// 否则 map 迭代随机性会把译文写到别的字段上。
func sortedJSONKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// collectJSONStrings 按字典序收集对象/数组中的非空字符串，跳过 _untranslated 占位。
func collectJSONStrings(v any) []string {
	var nodes []string
	var walk func(any)
	walk = func(x any) {
		switch t := x.(type) {
		case map[string]any:
			for _, k := range sortedJSONKeys(t) {
				if k == untranslatedKey {
					continue
				}
				walk(t[k])
			}
		case []any:
			for _, v := range t {
				walk(v)
			}
		case string:
			if strings.TrimSpace(t) != "" {
				nodes = append(nodes, t)
			}
		}
	}
	walk(v)
	return nodes
}

// applyJSONStrings 按与 collectJSONStrings 相同的顺序回填译文（同样跳过 _untranslated）。
func applyJSONStrings(v any, got []string) {
	n := 0
	var put func(any) any
	put = func(x any) any {
		switch t := x.(type) {
		case map[string]any:
			for _, k := range sortedJSONKeys(t) {
				if k == untranslatedKey {
					continue
				}
				t[k] = put(t[k])
			}
		case []any:
			for i := range t {
				t[i] = put(t[i])
			}
		case string:
			if strings.TrimSpace(t) != "" && n < len(got) {
				r := got[n]
				n++
				return r
			}
		}
		return x
	}
	put(v)
}

func translateJSON(gw *coreai.Gateway, raw []byte, to string) ([]byte, error) {
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		return nil, err
	}
	got, err := translateStrings(gw, collectJSONStrings(v), to)
	if err != nil {
		return nil, err
	}
	applyJSONStrings(v, got)
	b, err := json.MarshalIndent(v, "", "  ")
	return append(b, '\n'), err
}

func translateYAML(gw *coreai.Gateway, raw []byte, to string) ([]byte, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	var nodes []string
	var walk func(*yaml.Node, bool)
	walk = func(n *yaml.Node, key bool) {
		if !key && n.Kind == yaml.ScalarNode && n.Tag == "!!str" && strings.TrimSpace(n.Value) != "" && n.Value != untranslatedKey {
			nodes = append(nodes, n.Value)
		}
		for i, c := range n.Content {
			childKey := n.Kind == yaml.MappingNode && i%2 == 0
			walk(c, childKey)
		}
	}
	walk(&doc, false)
	got, err := translateStrings(gw, nodes, to)
	if err != nil {
		return nil, err
	}
	i := 0
	var put func(*yaml.Node, bool)
	put = func(n *yaml.Node, key bool) {
		if !key && n.Kind == yaml.ScalarNode && n.Tag == "!!str" && strings.TrimSpace(n.Value) != "" && n.Value != untranslatedKey && i < len(got) {
			n.Value = got[i]
			i++
		}
		for j, c := range n.Content {
			childKey := n.Kind == yaml.MappingNode && j%2 == 0
			put(c, childKey)
		}
	}
	put(&doc, false)
	return yaml.Marshal(&doc)
}

// ---- 前端翻译壳（纯函数） ----

func mergeJSON(dst, src map[string]any) {
	for k, v := range src {
		if sm, ok := v.(map[string]any); ok {
			if dm, ok := dst[k].(map[string]any); ok {
				mergeJSON(dm, sm)
				continue
			}
		}
		dst[k] = v
	}
}

// markUntranslated 在 JSON 对象文本最前面加 "_untranslated": true，保留原有键序与格式。
func markUntranslated(raw []byte) ([]byte, error) {
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	if len(m) == 0 {
		return []byte("{\n  \"" + untranslatedKey + "\": true\n}\n"), nil
	}
	s := string(raw)
	i := strings.IndexByte(s, '{')
	return []byte(s[:i+1] + "\n  \"" + untranslatedKey + "\": true," + s[i+1:]), nil
}

// ---- 扫描 ----

// walkLocaleFiles 列出 root/rel 下所有 locales/ 目录里扩展名为 ext 的文件（跳过 node_modules / dist / 隐藏目录）。
func walkLocaleFiles(root, rel, ext string) ([]string, error) {
	var out []string
	err := filepath.WalkDir(filepath.Join(root, filepath.FromSlash(rel)), func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.IsDir() {
			if n := d.Name(); n == "node_modules" || n == "dist" || (strings.HasPrefix(n, ".") && p != root) {
				return filepath.SkipDir
			}
			return nil
		}
		if filepath.Ext(p) == ext && filepath.Base(filepath.Dir(p)) == "locales" {
			out = append(out, p)
		}
		return nil
	})
	sort.Strings(out)
	return out, err
}

func localeCode(p string) string { return strings.TrimSuffix(filepath.Base(p), filepath.Ext(p)) }

func cmdI18nAdd(root string, args []string, out io.Writer) error {
	fl := newFlags("i18n add")
	name := fl.String("name", "", "语言显示名（默认按常见语言推断，否则用 locale 代码）")
	dir := fl.String("dir", "", "文字方向 ltr|rtl（默认按语言推断）")
	translate := fl.Bool("translate", false, "调用配置的 OpenAI 兼容模型翻译生成文件")
	var pos []string
	rest := args
	for len(rest) > 0 {
		if err := fl.Parse(rest); err != nil {
			return fmt.Errorf("%w\n%s", err, i18nUsage)
		}
		if fl.NArg() == 0 {
			break
		}
		pos = append(pos, fl.Arg(0))
		rest = fl.Args()[1:]
	}
	if len(pos) != 1 {
		return errors.New(i18nUsage)
	}
	code := pos[0]
	if !localeRe.MatchString(code) {
		return fmt.Errorf("非法的 locale %q（BCP-47，如 fr-FR）", code)
	}
	if *dir == "" {
		*dir = "ltr"
		if rtlRe.MatchString(code) {
			*dir = "rtl"
		}
	}
	if *dir != "ltr" && *dir != "rtl" {
		return fmt.Errorf("--dir 只能是 ltr 或 rtl: %q", *dir)
	}
	if *name == "" {
		if *name = knownLangs[code]; *name == "" {
			*name = code
		}
	}
	// 1. 先把所有要写的内容算好再落盘，失败不留半截。
	var writes []i18nWrite
	cfgPath := filepath.Join(root, "config", "config.yaml")
	cfg, err := os.ReadFile(cfgPath)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	def, err := os.ReadFile(filepath.Join(root, "config", "default.yaml"))
	if err != nil {
		return fmt.Errorf("读取 config/default.yaml: %w", err)
	}
	newCfg, cfgChanged, err := addLanguageLine(string(cfg), string(def), code, *name, *dir)
	if err != nil {
		return err
	}
	if cfgChanged {
		writes = append(writes, i18nWrite{"config/config.yaml", []byte(newCfg)})
	}
	// 2. 后端：以 core/i18n/locales/en-US.yaml 为底
	beRel := "config/locales/" + code + ".yaml"
	if !market.Exists(filepath.Join(root, filepath.FromSlash(beRel))) {
		base, err := os.ReadFile(filepath.Join(root, "core", "i18n", "locales", "en-US.yaml"))
		if err != nil {
			return fmt.Errorf("读取 core/i18n/locales/en-US.yaml: %w", err)
		}
		hdr := "# " + untranslatedKey + ": 以 en-US 为底的占位，请翻译后删除本行（缺翻译不报错，会回退到默认语言）\n"
		writes = append(writes, i18nWrite{beRel, append([]byte(hdr), base...)})
	}
	// 3. 前端
	files, err := walkLocaleFiles(root, "web/src", ".json")
	if err != nil {
		return err
	}
	merged := map[string]any{}
	for _, f := range files {
		r, _ := filepath.Rel(root, f)
		rel := filepath.ToSlash(r)
		if localeCode(f) != "en-US" {
			continue
		}
		raw, err := os.ReadFile(f)
		if err != nil {
			return err
		}
		if strings.HasPrefix(rel, "web/src/framework/") || rel == "web/src/locales/en-US.json" {
			// 框架区文件不动（升级会覆盖）：框架的文案合并进用户区的一份 web/src/locales/<locale>.json
			var m map[string]any
			if err := json.Unmarshal(raw, &m); err != nil {
				return fmt.Errorf("%s: %w", rel, err)
			}
			mergeJSON(merged, m)
			continue
		}
		dst := filepath.ToSlash(filepath.Join(filepath.Dir(rel), code+".json"))
		if market.Exists(filepath.Join(root, filepath.FromSlash(dst))) {
			continue
		}
		data, err := markUntranslated(raw)
		if err != nil {
			return fmt.Errorf("%s: %w", rel, err)
		}
		writes = append(writes, i18nWrite{dst, data})
	}
	if top := "web/src/locales/" + code + ".json"; !market.Exists(filepath.Join(root, filepath.FromSlash(top))) {
		merged[untranslatedKey] = true
		data, err := json.MarshalIndent(merged, "", "  ")
		if err != nil {
			return err
		}
		writes = append(writes, i18nWrite{top, append(data, '\n')})
	}
	if *translate && len(writes) > 0 {
		if err := translateWrites(writes, code); err != nil {
			return err
		}
	}
	for _, w := range writes {
		if err := writeRel(root, w.rel, w.data); err != nil {
			return err
		}
	}
	if len(writes) == 0 {
		fmt.Fprintf(out, "语言 %s 已存在，没有需要生成的文件\n", code)
		return nil
	}
	fmt.Fprintf(out, "已添加语言 %s（%s，%s）:\n", code, *name, *dir)
	for _, w := range writes {
		fmt.Fprintln(out, "  +", w.rel)
	}
	fmt.Fprintln(out, "翻译文件以 en-US 为底并标注 "+untranslatedKey+"；翻译完成后删除该标记。nexadmin i18n check 可查看缺失的 key。")
	if _, err := os.Stat(filepath.Join(root, "data", ".initialized")); err == nil {
		fmt.Fprintln(out, "提示：系统已初始化，语言清单以数据库 sys_language 为准——请在后台「语言管理」里把 "+code+" 加进去（保存即生效，免重启），前端会按需加载这里的 "+code+" 语言包。")
		fmt.Fprintln(out, "提示：若不想改代码重新打包，也可以只在后台「语言管理」加语言，然后用「多语言在线编辑」在线 AI 机翻并直接发布。")
	}
	return nil
}

// ---- check ----

type localeSet struct {
	keys         map[string]map[string]bool   // locale -> 打平后的 key
	values       map[string]map[string]string // locale -> 打平后的 key → 字符串值（供占位符比对）
	untranslated map[string][]string          // locale -> 仍带未翻译标记的文件
	// plural 为真时按 CLDR 复数类别判缺失（前端 i18next 才有复数机制）。
	// 后端 Go 文案是 fmt 风格（files_too_many = 「文件数太多」这种校验消息），
	// 没有按 count 挑后缀这回事，只能按 key 字面比对——把它也当复数族会报假缺。
	plural bool
}

func newLocaleSet() *localeSet {
	return &localeSet{keys: map[string]map[string]bool{}, values: map[string]map[string]string{}, untranslated: map[string][]string{}, plural: true}
}

func (s *localeSet) add(code string, keys []string) {
	if s.keys[code] == nil {
		s.keys[code] = map[string]bool{}
	}
	for _, k := range keys {
		s.keys[code][k] = true
	}
}

// flattenKeys 把嵌套结构打平成 a.b.c；以 _ 开头的顶层键是元信息，不算 key。
func flattenKeys(prefix string, v any, out *[]string) {
	switch t := v.(type) {
	case map[string]any:
		for k, c := range t {
			if prefix == "" && strings.HasPrefix(k, "_") {
				continue
			}
			p := k
			if prefix != "" {
				p = prefix + "." + k
			}
			flattenKeys(p, c, out)
		}
	case map[any]any:
		m := map[string]any{}
		for k, c := range t {
			m[fmt.Sprint(k)] = c
		}
		flattenKeys(prefix, m, out)
	default:
		if prefix != "" {
			*out = append(*out, prefix)
		}
	}
}

// flattenValues 打平字符串叶子到 map（与 flattenKeys 同规则跳过顶层 _ 元信息键）。
func flattenValues(prefix string, v any, out map[string]string) {
	switch t := v.(type) {
	case map[string]any:
		for k, c := range t {
			if prefix == "" && strings.HasPrefix(k, "_") {
				continue
			}
			p := k
			if prefix != "" {
				p = prefix + "." + k
			}
			flattenValues(p, c, out)
		}
	case map[any]any:
		m := map[string]any{}
		for k, c := range t {
			m[fmt.Sprint(k)] = c
		}
		flattenValues(prefix, m, out)
	default:
		if prefix != "" && v != nil {
			if _, ok := v.(string); ok {
				out[prefix] = fmt.Sprint(v)
			}
		}
	}
}

// collectLocales 扫描 rel 目录下的翻译文件；ext 为 .json 或 .yaml；无法解析的文件记入 warns 后跳过。
func collectLocales(root string, rels []string, ext string, warns *[]string) (*localeSet, error) {
	set := newLocaleSet()
	set.plural = ext == ".json" // 只有前端 i18next 走复数类别，见 localeSet.plural
	for _, rel := range rels {
		files, err := walkLocaleFiles(root, rel, ext)
		if err != nil {
			return nil, err
		}
		for _, f := range files {
			raw, err := os.ReadFile(f)
			if err != nil {
				return nil, err
			}
			var doc map[string]any
			if ext == ".json" {
				err = json.Unmarshal(raw, &doc)
			} else {
				err = yaml.Unmarshal(raw, &doc)
			}
			r, _ := filepath.Rel(root, f)
			if err != nil {
				*warns = append(*warns, fmt.Sprintf("%s 无法解析，已跳过: %v", filepath.ToSlash(r), err))
				continue
			}
			var keys []string
			flattenKeys("", doc, &keys)
			code := localeCode(f)
			set.add(code, keys)
			if set.values[code] == nil {
				set.values[code] = map[string]string{}
			}
			flattenValues("", doc, set.values[code])
			if _, ok := doc[untranslatedKey]; ok || (ext == ".yaml" && strings.Contains(string(raw), "# "+untranslatedKey)) {
				set.untranslated[code] = append(set.untranslated[code], filepath.ToSlash(r))
			}
		}
	}
	return set, nil
}

// cldrPluralCategories 是 CLDR 的复数类别后缀（i18next / Intl.PluralRules 的 key 形状）。
// 「中文没有 daysLeft_one」不是缺翻译，而是这门语言根本没有这个类别——旧版按各语言 key 的
// 并集判缺失，就会把这类假缺报出来，逼人往中文里补永远用不到的 *_one（补上的还是死条目）。
var cldrPluralCategories = []string{"_zero", "_one", "_two", "_few", "_many", "_other"}

// cldrSuffixes 按语言列出该语言的 CLDR 基数（cardinal）复数类别后缀。
// 判定「这门语言该不该有 *_one」靠这张表，不是「只有英文有单数」这种偷懒规则——
// 俄语/乌克兰语/波兰语是 one+few+many+other，捷克语少 many，阿拉伯语连 zero/two 都有。
// 覆盖本仓库与二开常见语言；表外的语言只要求 _other（见 cldrSuffixesFor）。
var cldrSuffixes = map[string][]string{
	// 无单数变化：只有 other。
	"zh": {"_other"}, "ja": {"_other"}, "ko": {"_other"}, "th": {"_other"}, "vi": {"_other"},
	"id": {"_other"}, "ms": {"_other"}, "km": {"_other"}, "lo": {"_other"}, "my": {"_other"},
	// one / other。
	"en": {"_one", "_other"}, "de": {"_one", "_other"}, "it": {"_one", "_other"}, "es": {"_one", "_other"},
	"pt": {"_one", "_other"}, "nl": {"_one", "_other"}, "sv": {"_one", "_other"}, "da": {"_one", "_other"},
	"no": {"_one", "_other"}, "nb": {"_one", "_other"}, "fi": {"_one", "_other"}, "el": {"_one", "_other"},
	"hu": {"_one", "_other"}, "tr": {"_one", "_other"}, "bn": {"_one", "_other"}, "hi": {"_one", "_other"},
	// one / few / other（斯拉夫与部分欧洲语言的不同变体数量）。
	"cs": {"_one", "_few", "_other"}, "sk": {"_one", "_few", "_other"},
	// one / few / many / other。
	"ru": {"_one", "_few", "_many", "_other"}, "uk": {"_one", "_few", "_many", "_other"},
	"pl": {"_one", "_few", "_many", "_other"}, "hr": {"_one", "_few", "_other"}, "sr": {"_one", "_few", "_other"},
	"bs": {"_one", "_few", "_other"}, "sl": {"_one", "_two", "_few", "_other"}, "lt": {"_one", "_few", "_other"},
	"lv": {"_zero", "_one", "_other"}, "ro": {"_one", "_few", "_other"},
	// one（含 0）/ many（大数）/ other。
	"fr": {"_one", "_many", "_other"},
	// 阿拉伯语全套。
	"ar": {"_zero", "_one", "_two", "_few", "_many", "_other"},
	"he": {"_one", "_two", "_many", "_other"}, "mt": {"_one", "_few", "_many", "_other"},
}

// splitPlural 把 key 折到它所在的复数族：daysLeft_one -> (daysLeft, "_one")；非变体后缀为 ""。
func splitPlural(k string) (string, string) {
	for _, suf := range cldrPluralCategories {
		if strings.HasSuffix(k, suf) {
			return strings.TrimSuffix(k, suf), suf
		}
	}
	return k, ""
}

// cldrSuffixesFor 返回某 locale 在语法上真实存在的复数类别后缀。
// 表外的语言只要求 _other：other 是所有语言都有的兜底类别，缺了真的渲染不出来；
// _one 之类要按具体语言的规则才存在，猜错就是逼二开项目补永远取不到的死条目，所以宁可不报。
func cldrSuffixesFor(code string) []string {
	lang := code
	if i := strings.IndexAny(lang, "-_"); i >= 0 {
		lang = lang[:i]
	}
	if s, ok := cldrSuffixes[strings.ToLower(lang)]; ok {
		return s
	}
	return []string{"_other"}
}

// pluralGaps 在「基准 key + 复数变体」这一族里，返回 code 这门语言真正取不到文案的 key。
// sufs 是全部语言在这一族里声明过的后缀集合，want 是该语言按 CLDR 该有的类别后缀。规则：
//   - 该语言有基准 key：i18next 找不到对应复数形式时会回退到基准 key（见其 finalKeys 顺序
//     key+suffix → key），整族视为已覆盖。
//   - 该语言这一族一条都没有：报基准 key——整族缺翻译。
//   - 族里至少有两种复数形式（*_one/*_few…）：认定是真复数族，按该语言的 CLDR 类别逐个要求，
//     缺哪个报哪个。中文写了 *_one 却没写 *_other 就在这一档：真缺，不是假缺。
//   - 族里只见过一种形式（多数是全语言只写 *_other）：分不清是复数族还是名字恰好带后缀的普通
//     叶子 key（如 plugins 的 category._other「其他」分类标签），只要求那一种，不臆造其他类别。
func pluralGaps(ks map[string]bool, base string, sufs map[string]bool, want []string) []string {
	if ks[base] {
		return nil
	}
	var observed []string
	hit := false
	for suf := range sufs {
		if suf == "" {
			continue
		}
		observed = append(observed, suf)
		if ks[base+suf] {
			hit = true
		}
	}
	if len(observed) == 0 || !hit {
		// 没有语言写过变体 => 就是个普通 key；该语言整族空缺 => 报基准 key，和旧版一样。
		return []string{base}
	}
	var req []string
	if len(observed) >= 2 {
		req = want
	} else {
		for _, suf := range observed {
			for _, w := range want {
				if suf == w {
					req = append(req, suf)
				}
			}
		}
	}
	var miss []string
	for _, suf := range req {
		if !ks[base+suf] {
			miss = append(miss, base+suf)
		}
	}
	return miss
}

// missingKeys 以各语言 key 的并集为基准，返回每种语言缺失的 key（已排序）。
// s.plural 为真（前端 .json）时复数族按各语言的 CLDR 类别要求；为假（后端 .yaml）时逐字面比对。
func missingKeys(s *localeSet) map[string][]string {
	ref := map[string]map[string]bool{} // 基准 key -> 全语言声明过的后缀集合（"" = 字面 key 本身）
	for _, ks := range s.keys {
		for k := range ks {
			base, suf := k, ""
			if s.plural {
				base, suf = splitPlural(k)
			}
			if ref[base] == nil {
				ref[base] = map[string]bool{}
			}
			ref[base][suf] = true
		}
	}
	out := map[string][]string{}
	for code, ks := range s.keys {
		want := cldrSuffixesFor(code)
		var miss []string
		for base, sufs := range ref {
			if !s.plural {
				if !ks[base] {
					miss = append(miss, base)
				}
				continue
			}
			miss = append(miss, pluralGaps(ks, base, sufs, want)...)
		}
		sort.Strings(miss)
		out[code] = miss
	}
	return out
}

// placeholderMismatches 以 zh-CN（或回退 en-US/首门语言）为基准比对 %s 与 {name} 占位符。
// 复数变体（如 fr-FR 的 items_one）在基准语言只有 items_other 时，回退用 items_other 的占位符比对。
func placeholderMismatches(s *localeSet) map[string][]string {
	out := map[string][]string{}
	refCode := ""
	for _, cand := range []string{"zh-CN", "en-US"} {
		if len(s.values[cand]) > 0 {
			refCode = cand
			break
		}
	}
	if refCode == "" {
		codes := make([]string, 0, len(s.values))
		for c, v := range s.values {
			if len(v) > 0 {
				codes = append(codes, c)
			}
		}
		sort.Strings(codes)
		if len(codes) == 0 {
			return out
		}
		refCode = codes[0]
	}
	refVals := s.values[refCode]
	for code, vals := range s.values {
		if code == refCode {
			out[code] = nil
			continue
		}
		for k, val := range vals {
			src, ok := refVals[k]
			if !ok && s.plural {
				if base, suf := splitPlural(k); suf != "" {
					src, ok = refVals[base+"_other"]
					if !ok {
						src, ok = refVals[base]
					}
				}
			}
			if !ok {
				continue // 多出来的 key 不在基准里：不算占位符错误（多余 key 另行由审查处理）
			}
			if !cliSamePlaceholders(src, val) {
				out[code] = append(out[code], k)
			}
		}
		sort.Strings(out[code])
	}
	return out
}

func referenceKeyCount(s *localeSet) int {
	ref := map[string]bool{}
	for _, ks := range s.keys {
		for k := range ks {
			base := k
			if s.plural {
				base, _ = splitPlural(k)
			}
			ref[base] = true
		}
	}
	return len(ref)
}

func reportMissing(out io.Writer, title string, s *localeSet, all bool) (missing, badPlaceholders int) {
	miss := missingKeys(s)
	phMiss := placeholderMismatches(s)
	codes := make([]string, 0, len(miss))
	for c := range miss {
		codes = append(codes, c)
	}
	sort.Strings(codes)
	refTotal := referenceKeyCount(s)
	fmt.Fprintf(out, "== %s ==\n", title)
	if len(codes) == 0 {
		fmt.Fprintln(out, "(没有翻译文件)")
		return 0, 0
	}
	for _, c := range codes {
		missing += len(miss[c])
		badPlaceholders += len(phMiss[c])
		cov := 100.0
		if refTotal > 0 {
			cov = float64(refTotal-len(miss[c])) * 100 / float64(refTotal)
		}
		note := ""
		if len(s.untranslated[c]) > 0 {
			note = fmt.Sprintf("，%d 个文件仍标注未翻译", len(s.untranslated[c]))
		}
		phNote := ""
		if len(phMiss[c]) > 0 {
			phNote = fmt.Sprintf("，占位符不一致 %d 个", len(phMiss[c]))
		}
		fmt.Fprintf(out, "%s: 覆盖率 %.1f%%（共 %d 个 key），缺失 %d 个%s%s\n", c, cov, len(s.keys[c]), len(miss[c]), phNote, note)
		for i, k := range miss[c] {
			if !all && i >= 20 {
				fmt.Fprintf(out, "  ... 另有 %d 个缺失（--all 列出全部）\n", len(miss[c])-20)
				break
			}
			fmt.Fprintln(out, "  - 缺", k)
		}
		for i, k := range phMiss[c] {
			if !all && i >= 10 {
				fmt.Fprintf(out, "  ... 另有 %d 个占位符不一致（--all 列出全部）\n", len(phMiss[c])-10)
				break
			}
			fmt.Fprintln(out, "  ! 占位符不一致", k)
		}
	}
	return missing, badPlaceholders
}

// cmdI18nCheck 默认只提示（退出码 0）；--strict 时缺失 key、占位符不一致或残留未翻译标记都会返回非零。
func cmdI18nCheck(root string, args []string, out io.Writer) error {
	fl := newFlags("i18n check")
	all := fl.Bool("all", false, "列出全部缺失的 key（默认每种语言最多 20 个）")
	strict := fl.Bool("strict", false, "存在缺失 key、占位符不一致或 _untranslated 标记时返回非零退出码")
	gate := fl.Bool("gate", false, "CI 门禁：仅在占位符不一致、_untranslated 残留或解析警告时返回非零退出码")
	if err := fl.Parse(args); err != nil {
		return fmt.Errorf("%w\n%s", err, i18nUsage)
	}
	var warns []string
	fe, err := collectLocales(root, []string{"web/src"}, ".json", &warns)
	if err != nil {
		return err
	}
	be, err := collectLocales(root, []string{"core/i18n", "config/locales"}, ".yaml", &warns)
	if err != nil {
		return err
	}
	m1, p1 := reportMissing(out, "前端 web/src/**/locales/*.json", fe, *all)
	m2, p2 := reportMissing(out, "后端 core/i18n/locales + config/locales", be, *all)
	untranslatedFiles := 0
	for _, s := range []*localeSet{fe, be} {
		for _, files := range s.untranslated {
			untranslatedFiles += len(files)
		}
	}
	for _, w := range warns {
		fmt.Fprintln(out, "提示:", w)
	}
	if *strict {
		if m1+m2 > 0 || p1+p2 > 0 || untranslatedFiles > 0 || len(warns) > 0 {
			return fmt.Errorf("i18n check --strict 未通过：缺失 %d 个 key、占位符不一致 %d 处、未翻译标记文件 %d 个、解析警告 %d 条", m1+m2, p1+p2, untranslatedFiles, len(warns))
		}
		fmt.Fprintln(out, "i18n check --strict 通过：无缺失 key、无占位符不一致、无残留未翻译标记。")
	}
	if *gate {
		if p1+p2 > 0 || untranslatedFiles > 0 || len(warns) > 0 {
			return fmt.Errorf("i18n check --gate 未通过：占位符不一致 %d 处、未翻译标记文件 %d 个、解析警告 %d 条", p1+p2, untranslatedFiles, len(warns))
		}
		fmt.Fprintf(out, "i18n check --gate 通过：无占位符不一致、无残留未翻译标记（缺失 key 报告 %d 个，允许回退；需零容忍可另跑 --strict）。\n", m1+m2)
	}
	return nil
}
