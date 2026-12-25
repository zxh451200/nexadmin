// Package i18n 是 flowlite 自带的轻量文案国际化层。
//
// flowlite 是独立发布、零框架依赖的工作流内核，不能直接 import 宿主框架的 i18n 包，
// 因此内置 zh-CN / en-US 两份目录，并提供三种扩展方式：
//   - Register(lang, kv)：宿主追加或覆盖某个语言的文案（如接入 ja-JP）；
//   - WithLang(ctx, lang)：宿主在调用 Render / T 时按请求语言取文案；
//   - SetDefaultLang(lang)：修改 Error() 兜底渲染用的默认语言（默认 zh-CN）。
//
// 引擎 / 运行时返回的 *Error 同时保留 Cause（哨兵错误），所以 errors.Is / errors.As 语义不变：
// Error() 给日志输出默认语言文本，Render(ctx, err) 给上层按请求语言渲染响应。
package i18n

import (
	"context"
	"fmt"
	"strings"
	"sync"
)

// DefaultLanguage 是未设置时的兜底语言。
const DefaultLanguage = "zh-CN"

// Translator 是可选的外部翻译器（例如宿主桥接到自己的 i18n 服务）。
// 返回 ok=false 表示该翻译器不认识这个 key，继续用内置目录。
type Translator func(lang, key string, args []any) (msg string, ok bool)

var (
	mu          sync.RWMutex
	messages    = map[string]map[string]string{}
	defaultLang = DefaultLanguage
	translator  Translator
)

// SetDefaultLang 设置 Error() 的兜底语言。
func SetDefaultLang(lang string) {
	mu.Lock()
	defaultLang = lang
	mu.Unlock()
}

// DefaultLang 返回当前默认语言。
func DefaultLang() string {
	mu.RLock()
	defer mu.RUnlock()
	return defaultLang
}

// SetTranslator 挂载外部翻译器（传 nil 取消）。translator 会在所有内置查找之前调用。
func SetTranslator(t Translator) {
	mu.Lock()
	translator = t
	mu.Unlock()
}

// Register 为 lang 注册（或覆盖）一组 key -> 文案，文案使用 fmt.Sprintf 格式。
func Register(lang string, kv map[string]string) {
	mu.Lock()
	defer mu.Unlock()
	m := messages[lang]
	if m == nil {
		m = map[string]string{}
		messages[lang] = m
	}
	for k, v := range kv {
		m[k] = v
	}
}

type langKey struct{}

// WithLang 把目标语言写入 context，供 Render / T 使用。
func WithLang(ctx context.Context, lang string) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, langKey{}, lang)
}

// Lang 读取 context 里的语言，空串表示用默认语言。
func Lang(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	s, _ := ctx.Value(langKey{}).(string)
	return s
}

// T 按 ctx 语言取 key 文案并格式化；缺失时回落 默认语言 -> key 本身。
// args 里实现了 I18n() 的（如 *Error、List）会先按同一语言渲染成文本再格式化。
func T(ctx context.Context, key string, args ...any) string {
	lang := Lang(ctx)
	if lang == "" {
		lang = DefaultLang()
	}
	return renderLang(lang, key, args)
}

func renderLang(lang, key string, args []any) string {
	mu.RLock()
	t := translator
	tpl, ok := messages[lang][key]
	if !ok && defaultLang != lang {
		tpl, ok = messages[defaultLang][key]
	}
	mu.RUnlock()
	if t != nil {
		if s, tok := t(lang, key, args); tok {
			tpl = s
			ok = true
		}
	}
	if !ok {
		return key
	}
	if len(args) > 0 {
		return fmt.Sprintf(tpl, resolveArgs(lang, args)...)
	}
	return tpl
}

func resolveArgs(lang string, args []any) []any {
	out := args
	copied := false
	for i, a := range args {
		r, ok := a.(interface{ Localize(lang string) string })
		if !ok {
			continue
		}
		if !copied {
			out = append([]any(nil), args...)
			copied = true
		}
		out[i] = r.Localize(lang)
	}
	return out
}

// Render 把错误渲染成 ctx 语言的可读文本；普通错误原样返回 Error()。
func Render(ctx context.Context, err error) string {
	if err == nil {
		return ""
	}
	lang := Lang(ctx)
	if lang == "" {
		lang = DefaultLang()
	}
	if r, ok := err.(interface{ Localize(lang string) string }); ok {
		return r.Localize(lang)
	}
	return err.Error()
}

// Error 是携带 i18n key 的错误。Cause 用于 errors.Is / errors.As（如 ErrInvalidDefinition、ErrNotApprover），
// 因此调用方原来的哨兵判断全部继续有效。
type Error struct {
	Key   string
	Args  []any
	Cause error
}

// New 构造一个 i18n 错误。
func New(key string, args ...any) *Error { return &Error{Key: key, Args: args} }

// WithCause 关联底层 / 哨兵错误。
func (e *Error) WithCause(cause error) *Error {
	c := *e
	c.Cause = cause
	return &c
}

// Localize 按指定语言渲染。
func (e *Error) Localize(lang string) string { return renderLang(lang, e.Key, e.Args) }

func (e *Error) Error() string { return e.Localize(DefaultLang()) }

func (e *Error) Unwrap() error { return e.Cause }

// List 是一组子消息的整体本地化（例如定义校验的多条错误），以 Sep 连接（默认 "; "）。
type List struct {
	Sep   string
	Items []error
}

func (l List) Localize(lang string) string {
	sep := l.Sep
	if sep == "" {
		sep = "; "
	}
	parts := make([]string, 0, len(l.Items))
	for _, it := range l.Items {
		if it == nil {
			continue
		}
		if r, ok := it.(interface{ Localize(lang string) string }); ok {
			parts = append(parts, r.Localize(lang))
		} else {
			parts = append(parts, it.Error())
		}
	}
	return strings.Join(parts, sep)
}
