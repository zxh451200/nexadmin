package core

import (
	"fmt"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"nexadmin/core/config"
	"nexadmin/core/database"
	"nexadmin/core/i18n"
)

// Language 是一门语言的完整档案。
//
// 进程内只有这里持有语言清单：界面文案协商、公开站按前缀注册路由、字典标签、
// 导出表头都从 Languages() 取。config.yaml 的 languages 只是首次启动的种子，
// 落库后以 sys_language 为准——避免出现两份互不可见的清单。
type Language = config.Language

// languageRow 是 sys_language 的落库形态。
type languageRow struct {
	database.PlatformModel
	Code       string `gorm:"column:code;size:16;not null"`
	Name       string `gorm:"column:name;size:64;not null"`
	Short      string `gorm:"column:short;size:8;not null;default:''"`
	Dir        string `gorm:"column:dir;size:3;not null;default:'ltr'"`
	HTMLLang   string `gorm:"column:html_lang;size:16;not null"`
	OGLocale   string `gorm:"column:og_locale;size:32;not null;default:''"`
	Prefix     string `gorm:"column:prefix;size:16;not null;default:''"`
	DateFormat string `gorm:"column:date_format;size:32;not null;default:''"`
	IsDefault  bool   `gorm:"column:is_default;not null;default:false"`
	// Enabled 是启用开关：停用的语言行保留在表里（配置不丢），但不进进程内的生效清单。
	Enabled bool `gorm:"column:enabled;not null;default:true"`
	Sort    int  `gorm:"column:sort;not null;default:0"`
}

func (languageRow) TableName() string { return "sys_language" }

func (r languageRow) toLanguage() Language {
	return Language{
		Code:       r.Code,
		Name:       r.Name,
		Short:      r.Short,
		Dir:        r.Dir,
		HTMLLang:   r.HTMLLang,
		OGLocale:   r.OGLocale,
		Prefix:     r.Prefix,
		DateFormat: r.DateFormat,
		Default:    r.IsDefault,
		Enabled:    &r.Enabled,
	}
}

var (
	languageCodeRe = regexp.MustCompile(`^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$`)
	// rtlRe 与前端 framework/i18n 的判定保持一致：dir 缺省时按语基推出来。
	rtlRe = regexp.MustCompile(`^(ar|he|fa|ur|yi|ps|ku)(-|$)`)

	loadedLangs atomic.Pointer[[]Language] // 生效清单（只含启用的语言）
	allLangs    atomic.Pointer[[]Language] // 全量清单（含停用的，管理页用）

	// reservedPrefixes 已在路由树或机器入口占用的首段，语言前缀不能占用，
	// 否则 /<prefix>/... 动态分发会与 API、后台、静态资源、包下载互相遮蔽。
	reservedPrefixes = map[string]bool{
		"api": true, "admin": true, "assets": true, "website-assets": true,
		"plugins": true, "website": true, "system": true, "internal": true,
	}

	langListeners struct {
		sync.Mutex
		fns []func([]Language)
	}
)

// NormalizeLanguages 校验并补全一份语言清单：后台保存与启动加载共用同一套规则。
// 补全规则让 config.yaml 可以只写 code/name/dir/default，其余按语标推导。
func NormalizeLanguages(list []Language) ([]Language, error) {
	if len(list) == 0 {
		return nil, fmt.Errorf("至少需要一种语言")
	}
	out := make([]Language, 0, len(list))
	seenCode := map[string]bool{}
	seenPrefix := map[string]bool{}
	hasDefault := false
	for _, l := range list {
		l.Code = strings.TrimSpace(l.Code)
		l.Name = strings.TrimSpace(l.Name)
		l.Prefix = strings.Trim(strings.TrimSpace(l.Prefix), "/")
		l.HTMLLang = strings.TrimSpace(l.HTMLLang)
		l.Dir = strings.ToLower(strings.TrimSpace(l.Dir))
		if l.Enabled == nil {
			// 种子与旧客户端不写 enabled：缺省就是启用（指针语义保兼容）。
			t := true
			l.Enabled = &t
		}
		if l.Code == "" || !languageCodeRe.MatchString(l.Code) {
			return nil, fmt.Errorf("语言代码不合法: %q（示例 zh-CN、en-US、ja-JP）", l.Code)
		}
		if seenCode[l.Code] {
			return nil, fmt.Errorf("语言代码重复: %s", l.Code)
		}
		seenCode[l.Code] = true
		if l.Name == "" {
			l.Name = l.Code
		}
		if l.Short == "" {
			// 语言切换器显示的是 Short；留空会渲染出一个没有文字的按钮，所以兜底成语基大写。
			l.Short = strings.ToUpper(prefixOf(l.Code))
		}
		if l.HTMLLang == "" {
			l.HTMLLang = l.Code
		}
		if l.OGLocale == "" {
			l.OGLocale = strings.ReplaceAll(l.Code, "-", "_")
		}
		if l.DateFormat == "" {
			l.DateFormat = "2006-01-02"
		}
		if l.Dir == "" {
			l.Dir = "rtl"
			if !rtlRe.MatchString(l.Code) {
				l.Dir = "ltr"
			}
		}
		if l.Dir != "ltr" && l.Dir != "rtl" {
			return nil, fmt.Errorf("语言 %s 的 dir 只能是 ltr 或 rtl，实得 %q", l.Code, l.Dir)
		}
		if l.Default {
			if hasDefault {
				return nil, fmt.Errorf("默认语言只能有一个")
			}
			if !*l.Enabled {
				return nil, fmt.Errorf("默认语言不能停用: %s", l.Code)
			}
			hasDefault = true
			if l.Prefix != "" {
				return nil, fmt.Errorf("默认语言必须挂在根路径上，不能设置前缀")
			}
		} else if l.Prefix == "" {
			// 种子只写了 code 时按语基推导前缀（en-US → en）；撞车就退回完整码（en-GB → en_gb）。
			l.Prefix = prefixOf(l.Code)
			if seenPrefix[l.Prefix] {
				l.Prefix = strings.ToLower(strings.ReplaceAll(l.Code, "-", "_"))
			}
		}
		if !l.Default {
			if l.Prefix == "" {
				return nil, fmt.Errorf("非默认语言必须配置路径前缀: %s", l.Code)
			}
			if strings.ContainsAny(l.Prefix, "/?# ") {
				return nil, fmt.Errorf("语言路径前缀非法: %s", l.Prefix)
			}
			if reservedPrefixes[strings.ToLower(l.Prefix)] {
				return nil, fmt.Errorf("语言路径前缀 %s 是系统保留前缀，请换一个（如用完整语言码）", l.Prefix)
			}
		}
		if seenPrefix[l.Prefix] {
			return nil, fmt.Errorf("语言路径前缀重复: %s", l.Prefix)
		}
		seenPrefix[l.Prefix] = true
		out = append(out, l)
	}
	if !hasDefault {
		return nil, fmt.Errorf("必须有一个默认语言")
	}
	return out, nil
}

// prefixOf 取语基做前缀：en-US → en，zh-Hans-CN → zh。
func prefixOf(code string) string {
	if base, _, found := strings.Cut(code, "-"); found {
		return strings.ToLower(base)
	}
	return strings.ToLower(code)
}

// SyncLanguageTable 在迁移之后调用：sys_language 为空就用 config.yaml 播种，
// 然后以表为准重建进程内的语言清单。返回归一化后的清单。
//
// 播种而不是报错，是为了让「只在 config.yaml 里加语言」这条既有路径继续可用；
// 一旦表里有了数据，改 config 不再影响清单（后台语言管理页成为唯一入口）。
func SyncLanguageTable(db *gorm.DB, cfg *config.Config) ([]Language, error) {
	if db == nil {
		return nil, fmt.Errorf("core: 数据库不可用")
	}
	var rows []languageRow
	if err := db.Order("sort ASC, id ASC").Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("core: 读取 sys_language: %w", err)
	}
	if len(rows) == 0 {
		seed, err := NormalizeLanguages(cfg.Languages)
		if err != nil {
			return nil, fmt.Errorf("core: config.yaml 的 languages 不合法: %w", err)
		}
		newRows := make([]languageRow, 0, len(seed))
		for i, l := range seed {
			newRows = append(newRows, rowOf(l, (i+1)*10))
		}
		// OnConflict DoNothing：并发启动时另一实例可能刚播种完，不能让本实例报错退出。
		if err := db.Clauses(clause.OnConflict{DoNothing: true}).Create(&newRows).Error; err != nil {
			return nil, fmt.Errorf("core: 播种 sys_language: %w", err)
		}
		rows = newRows
	}
	list := make([]Language, 0, len(rows))
	for _, r := range rows {
		list = append(list, r.toLanguage())
	}
	normalized, err := NormalizeLanguages(list)
	if err != nil {
		return nil, fmt.Errorf("core: sys_language 内容不合法: %w", err)
	}
	// 全量清单给管理页（停用的语言要能再启用）；生效清单只留启用的——
	// 文案协商、公开站路由、字典标签都从 Languages() 取，停用即整体下线。
	all := make([]Language, len(normalized))
	copy(all, normalized)
	allLangs.Store(&all)
	enabled := make([]Language, 0, len(normalized))
	for _, l := range normalized {
		if l.Enabled == nil || *l.Enabled {
			enabled = append(enabled, l)
		}
	}
	loadedLangs.Store(&enabled)
	return normalized, nil
}

func rowOf(l Language, sort int) languageRow {
	enabled := l.Enabled == nil || *l.Enabled
	return languageRow{
		Code:       l.Code,
		Name:       l.Name,
		Short:      l.Short,
		Dir:        l.Dir,
		HTMLLang:   l.HTMLLang,
		OGLocale:   l.OGLocale,
		Prefix:     l.Prefix,
		DateFormat: l.DateFormat,
		IsDefault:  l.Default,
		Enabled:    enabled,
		Sort:       sort,
	}
}

// ReloadLanguages 把进程内的语言清单与文案 bundle 换成库里那份。
// 模块在保存清单后也要调用，否则界面文案的协商表还停在旧语言上。
func ReloadLanguages(db *gorm.DB, cfg *config.Config) error {
	list, err := SyncLanguageTable(db, cfg)
	if err != nil {
		return err
	}
	def := cfg.DefaultLanguage()
	for _, l := range list {
		if l.Default {
			def = l.Code
			break
		}
	}
	b, err := i18n.New(list, def, cfg.LocalesDir)
	if err != nil {
		return err
	}
	i18n.SetDefault(b)
	return nil
}

// SaveLanguageList 校验后整表替换 sys_language，并立即重建进程内清单。
// 返回落库后的规范全量清单（含停用语言，字段已补全）；生效集用 Languages() 取。
//
// 落库并重建文案包后同步触发 OnLanguagesChanged 订阅方（如官网经 SetSiteLanguageDispatch
// 在运行期按内存语言表分发前缀路由），新增/启停/改前缀均免重启。
func SaveLanguageList(db *gorm.DB, cfg *config.Config, list []Language) ([]Language, error) {
	if db == nil {
		return nil, fmt.Errorf("core: 数据库不可用")
	}
	normalized, err := NormalizeLanguages(list)
	if err != nil {
		return nil, err
	}
	if err := db.Transaction(func(tx *gorm.DB) error {
		return replaceLanguageRows(tx, normalized)
	}); err != nil {
		return nil, err
	}
	if err := ReloadLanguages(db, cfg); err != nil {
		return nil, err
	}
	notifyLanguagesChanged(Languages())
	return AllLanguages(), nil
}

// replaceLanguageRows 在事务内整表替换 sys_language 行。独立成函数便于离线 DryRun 契约测试覆盖。
func replaceLanguageRows(tx *gorm.DB, normalized []Language) error {
	if err := tx.Where("id > 0").Delete(&languageRow{}).Error; err != nil {
		return err
	}
	rows := make([]languageRow, 0, len(normalized))
	disabledCodes := make([]string, 0)
	for i, l := range normalized {
		rows = append(rows, rowOf(l, (i+1)*10))
		if l.Enabled != nil && !*l.Enabled {
			disabledCodes = append(disabledCodes, l.Code)
		}
	}
	if err := tx.Create(&rows).Error; err != nil {
		return err
	}
	// GORM 对带 default:true 标签的 bool 字段在 Create 时会把零值 false 当作“未填”而交给库默认值 true，
	// 所以停用标记必须在插入后显式 UPDATE 写入（单列 Update 不会忽略 false）。
	if len(disabledCodes) > 0 {
		return tx.Model(&languageRow{}).Where("code IN ?", disabledCodes).Update("enabled", false).Error
	}
	return nil
}

// OnLanguagesChanged 注册语言清单热更新回调：SaveLanguageList 落库并重建文案包后同步调用，
// 参数为最新生效清单（只含启用语言）。供官网等按语言提供运行期能力的模块订阅，免重启生效。
// 回调须自行保证并发安全（HTTP 请求可能同时在读），回调内不要反向调用 SaveLanguageList。
func OnLanguagesChanged(fn func([]Language)) {
	if fn == nil {
		return
	}
	langListeners.Lock()
	langListeners.fns = append(langListeners.fns, fn)
	langListeners.Unlock()
}

func notifyLanguagesChanged(list []Language) {
	langListeners.Lock()
	fns := append([]func([]Language){}, langListeners.fns...)
	langListeners.Unlock()
	for _, fn := range fns {
		func() {
			defer func() { _ = recover() }() // 单个订阅方异常不阻断语言保存
			fn(list)
		}()
	}
}

// Languages 返回进程内已加载的生效清单（只含启用的语言）；SyncLanguageTable 之前回落到 config 清单。
func Languages() []Language {
	if p := loadedLangs.Load(); p != nil {
		return *p
	}
	return nil
}

// AllLanguages 返回全量清单（含停用的语言行），管理页据此展示与再启用。
// AllLanguages 与 Languages 返回的是同一底层的两份拷贝，调用方可放心修改。
func AllLanguages() []Language {
	if p := allLangs.Load(); p != nil {
		return *p
	}
	// 清单还没装载（极早启动期）时退化为生效清单。
	return Languages()
}

// reloadLanguages 是启动期的入口：迁移刚建好 sys_language，这里播种或读回，
// 并据此重建文案 bundle。调用点必须早于模块注册——官网要按清单里的前缀注册路由。
func (a *App) reloadLanguages(db *gorm.DB) error {
	return ReloadLanguages(db, a.cfg)
}

// DefaultLanguage 返回默认语言；没有加载清单时返回零值，调用方按空 Code 判断。
func DefaultLanguage() Language {
	for _, l := range Languages() {
		if l.Default {
			return l
		}
	}
	return Language{}
}

// LanguageByCode 按码精确取语言，未命中再按语基回退（en-GB → en → en-US），
// 与内容翻译取值时的回退口径保持一致。
func LanguageByCode(code string) (Language, bool) {
	want := strings.ToLower(strings.TrimSpace(code))
	all := Languages()
	for _, l := range all {
		if strings.ToLower(l.Code) == want {
			return l, true
		}
	}
	if base, _, found := strings.Cut(want, "-"); found {
		for _, l := range all {
			if strings.ToLower(prefixOf(l.Code)) == base {
				return l, true
			}
		}
	}
	return Language{}, false
}
