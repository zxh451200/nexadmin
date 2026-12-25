package i18n

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestTBuiltinLanguagesAndFallback(t *testing.T) {
	en := WithLang(context.Background(), "en-US")
	zh := WithLang(context.Background(), "zh-CN")
	if got := T(en, "flowlite.engine.delegate_self"); got != "Cannot delegate to yourself" {
		t.Fatalf("en-US = %q", got)
	}
	if got := T(zh, "flowlite.engine.delegate_self"); got != "不能委派给自己" {
		t.Fatalf("zh-CN = %q", got)
	}
	// 不存在的语言回落默认语言 zh-CN
	fr := WithLang(context.Background(), "fr-FR")
	if got := T(fr, "flowlite.engine.delegate_self"); got != "不能委派给自己" {
		t.Fatalf("未知语言应回落默认语言: %q", got)
	}
	// 缺失 key 原样返回
	if got := T(en, "flowlite.missing"); got != "flowlite.missing" {
		t.Fatalf("缺 key 应原样返回: %q", got)
	}
}

func TestErrorSentinelCauseAndRender(t *testing.T) {
	sentinel := errors.New("sentinel")
	err := New("flowlite.engine.delegated_pending", "bob").WithCause(sentinel)
	if !errors.Is(err, sentinel) {
		t.Fatal("errors.Is 应能找到 Cause")
	}
	if got := err.Error(); got != "已委派 bob 代审，待其表态后才能操作" {
		t.Fatalf("默认语言渲染: %q", got)
	}
	en := WithLang(context.Background(), "en-US")
	if got := Render(en, err); got != "Delegated to bob; wait for their decision before acting" {
		t.Fatalf("Render(en) = %q", got)
	}
	if got := Render(en, errors.New("plain")); got != "plain" {
		t.Fatalf("普通错误应原样返回: %q", got)
	}
}

func TestNestedArgsAndList(t *testing.T) {
	en := WithLang(context.Background(), "en-US")
	inner := New("flowlite.engine.delegate_self")
	list := List{Items: []error{inner, New("flowlite.engine.sign_required")}, Sep: " | "}
	outer := New("flowlite.engine.invalid_definition", list)
	got := Render(en, outer)
	want := "Invalid flow definition: Cannot delegate to yourself | Countersign approver must not be empty"
	if got != want {
		t.Fatalf("嵌套渲染 = %q, want %q", got, want)
	}
}

func TestRegisterAndTranslatorOverride(t *testing.T) {
	Register("ja-JP", map[string]string{"flowlite.engine.delegate_self": "自分に委任することはできません"})
	ja := WithLang(context.Background(), "ja-JP")
	if got := T(ja, "flowlite.engine.delegate_self"); got != "自分に委任することはできません" {
		t.Fatalf("注册的新语言: %q", got)
	}
	defer SetTranslator(nil)
	SetTranslator(func(lang, key string, args []any) (string, bool) {
		if lang == "en-US" && key == "flowlite.engine.delegate_self" {
			return "CUSTOM", true
		}
		return "", false
	})
	en := WithLang(context.Background(), "en-US")
	if got := T(en, "flowlite.engine.delegate_self"); got != "CUSTOM" {
		t.Fatalf("外部翻译器未优先: %q", got)
	}
}

// 代码里引用的 flowlite.* key 必须在 zh-CN / en-US 两份目录中都存在，且占位符数量一致。
func TestBuiltinKeysCoverCodeUsage(t *testing.T) {
	keyRe := regexp.MustCompile(`flowlite\.(?:engine|validate|runtime)\.[a-z_]+`)
	seen := map[string]bool{}
	for _, dir := range []string{"../engine", "../runtime", "../store"} {
		_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			data, rerr := os.ReadFile(path)
			if rerr != nil {
				return rerr
			}
			for _, m := range keyRe.FindAllString(string(data), -1) {
				seen[m] = true
			}
			return nil
		})
	}
	if len(seen) < 40 {
		t.Fatalf("扫描到的 key 数量异常（疑似扫描路径不对）: %d", len(seen))
	}
	mu.RLock()
	defer mu.RUnlock()
	for key := range seen {
		zh, okZh := messages["zh-CN"][key]
		en, okEn := messages["en-US"][key]
		if !okZh || !okEn {
			t.Errorf("key %s 缺失语言包: zh=%v en=%v", key, okZh, okEn)
			continue
		}
		if strings.Count(zh, "%") != strings.Count(en, "%") {
			t.Errorf("key %s 中英占位符数量不一致: %q vs %q", key, zh, en)
		}
	}
}
