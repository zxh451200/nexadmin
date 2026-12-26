package formbuilder

import (
	"errors"
	"math"
	"strings"
	"testing"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

func ptr[T any](v T) *T { return &v }

func requireFormKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected formbuilder error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("expected error key %q, got %q", key, re.Key)
	}
}

func requireFieldMsg(t *testing.T, err error, key string) {
	t.Helper()
	var m *fieldMsg
	if !errors.As(err, &m) {
		t.Fatalf("expected *fieldMsg, got %T: %v", err, err)
	}
	if m.key != key {
		t.Fatalf("expected field message %q, got %q", key, m.key)
	}
}

func TestCompilePatternLimits(t *testing.T) {
	re, err := compilePattern(`^[a-z]{2,4}$`)
	if err != nil || !re.MatchString("abc") || re.MatchString("a") {
		t.Fatalf("valid pattern compile = %v, %v", re, err)
	}
	bad := []string{
		"(",
		strings.Repeat("a", MaxPatternLen+1),
		"a{101}",
		"(a{100}){100}",
		strings.TrimSuffix(strings.Repeat("a|", MaxPatternNodes+1), "|"),
	}
	for _, p := range bad {
		if re, err := compilePattern(p); err == nil {
			t.Errorf("compilePattern(%q) unexpectedly succeeded: %v", p, re)
		}
	}
}

func TestValidateDefinition(t *testing.T) {
	valid := &Definition{
		Name:        "报名表",
		Description: "年度活动",
		Fields: []Field{
			{Key: "name", Type: TypeText, Title: "姓名", Required: true, MaxLen: ptr(20)},
			{Key: "kind", Type: TypeRadio, Title: "类型", Options: []Option{{Label: "个人", Value: "person"}, {Label: "团队", Value: "team"}}},
			{Key: "detail", Type: TypeTextarea, Title: "说明", ShowIf: &Cond{Field: "kind", Op: OpEq, Value: "team"}},
			{Key: "age", Type: TypeNumber, Title: "年龄", Min: ptr(0.0), Max: ptr(120.0), Integer: true},
			{Key: "agree", Type: TypeSwitch, Title: "同意"},
			{Key: "rate", Type: TypeRating, Title: "评分", Max: ptr(5.0)},
			{Key: "day", Type: TypeDate, Title: "日期", MinDate: "2026-01-01", MaxDate: "2026-12-31"},
			{Key: "tags", Type: TypeSelect, Title: "标签", Multiple: true, Options: []Option{{Label: "A", Value: "a"}}, Min: ptr(1.0), Max: ptr(1.0)},
			{Key: "files", Type: TypeFile, Title: "附件", Min: ptr(1.0), Max: ptr(3.0)},
			{Key: "city", Type: TypeSelect, Title: "城市", DictType: "city_list"},
			{Key: "note", Type: TypeSection, Title: "说明"},
		},
		Settings: Settings{AllowRepeat: true, MaxSubmissions: 100, SuccessMessage: "已提交"},
	}
	if err := ValidateDefinition(valid); err != nil {
		t.Fatalf("valid definition rejected: %v", err)
	}

	cases := []struct {
		name  string
		build func(*Definition)
		key   string
	}{
		{"empty name", func(d *Definition) { d.Name = "  " }, "formbuilder.name_invalid"},
		{"long name", func(d *Definition) { d.Name = strings.Repeat("名", 101) }, "formbuilder.name_invalid"},
		{"long description", func(d *Definition) { d.Description = strings.Repeat("字", 501) }, "formbuilder.description_too_long"},
		{"too many fields", func(d *Definition) {
			d.Fields = make([]Field, MaxFields+1)
			for i := range d.Fields {
				d.Fields[i] = Field{Key: "f", Type: TypeText, Title: "字段"}
			}
		}, "formbuilder.fields_too_many"},
		{"negative max submissions", func(d *Definition) { d.Settings.MaxSubmissions = -1 }, "formbuilder.max_submissions_invalid"},
		{"huge max submissions", func(d *Definition) { d.Settings.MaxSubmissions = MaxSubmissionCap + 1 }, "formbuilder.max_submissions_invalid"},
		{"long success message", func(d *Definition) { d.Settings.SuccessMessage = strings.Repeat("字", 501) }, "formbuilder.success_msg_too_long"},
		{"bad field key", func(d *Definition) { d.Fields[0].Key = "1name" }, "formbuilder.field_key_invalid"},
		{"long field key", func(d *Definition) { d.Fields[0].Key = strings.Repeat("a", MaxKeyLen+1) }, "formbuilder.field_key_invalid"},
		{"duplicate field key", func(d *Definition) {
			d.Fields = append(d.Fields, Field{Key: "name", Type: TypeText, Title: "重复"})
		}, "formbuilder.field_key_dup"},
		{"unknown field type", func(d *Definition) { d.Fields[0].Type = "unknown" }, "formbuilder.field_invalid"},
		{"empty title", func(d *Definition) { d.Fields[0].Title = "  " }, "formbuilder.field_invalid"},
		{"long title", func(d *Definition) { d.Fields[0].Title = strings.Repeat("字", MaxTitleRunes+1) }, "formbuilder.field_invalid"},
		{"long field description", func(d *Definition) { d.Fields[0].Description = strings.Repeat("字", 1001) }, "formbuilder.field_invalid"},
		{"long placeholder", func(d *Definition) { d.Fields[0].Placeholder = strings.Repeat("字", 201) }, "formbuilder.field_invalid"},
		{"options required", func(d *Definition) { d.Fields[0].Type = TypeSelect }, "formbuilder.field_invalid"},
		{"bad dict type", func(d *Definition) {
			d.Fields[0].Type = TypeSelect
			d.Fields[0].DictType = "bad type"
		}, "formbuilder.field_invalid"},
		{"empty option value", func(d *Definition) {
			d.Fields[0].Type = TypeRadio
			d.Fields[0].Options = []Option{{Label: "A", Value: ""}}
		}, "formbuilder.field_invalid"},
		{"duplicate option value", func(d *Definition) {
			d.Fields[0].Type = TypeRadio
			d.Fields[0].Options = []Option{{Label: "A", Value: "a"}, {Label: "B", Value: "a"}}
		}, "formbuilder.field_invalid"},
		{"too many options", func(d *Definition) {
			d.Fields[0].Type = TypeRadio
			opts := make([]Option, MaxOptions+1)
			for i := range opts {
				opts[i] = Option{Label: "项", Value: string(rune('a'+i%26)) + strings.Repeat("x", i/26)}
			}
			d.Fields[0].Options = opts
		}, "formbuilder.field_invalid"},
		{"length on number", func(d *Definition) { d.Fields[0].Type = TypeNumber; d.Fields[0].MinLen = ptr(1) }, "formbuilder.field_invalid"},
		{"negative min length", func(d *Definition) { d.Fields[0].MinLen = ptr(-1) }, "formbuilder.field_invalid"},
		{"zero max length", func(d *Definition) { d.Fields[0].MaxLen = ptr(0) }, "formbuilder.field_invalid"},
		{"huge max length", func(d *Definition) { d.Fields[0].MaxLen = ptr(MaxTextRunes + 1) }, "formbuilder.field_invalid"},
		{"min length over max", func(d *Definition) { d.Fields[0].MinLen = ptr(5); d.Fields[0].MaxLen = ptr(4) }, "formbuilder.field_invalid"},
		{"bad pattern", func(d *Definition) { d.Fields[0].Pattern = "(" }, "formbuilder.field_invalid"},
		{"number min over max", func(d *Definition) {
			d.Fields[0].Type = TypeNumber
			d.Fields[0].Min, d.Fields[0].Max = ptr(2.0), ptr(1.0)
		}, "formbuilder.field_invalid"},
		{"number range NaN", func(d *Definition) { d.Fields[0].Type = TypeNumber; d.Fields[0].Min = ptr(math.NaN()) }, "formbuilder.field_invalid"},
		{"number range too large", func(d *Definition) { d.Fields[0].Type = TypeNumber; d.Fields[0].Max = ptr(1e16) }, "formbuilder.field_invalid"},
		{"rating max zero", func(d *Definition) { d.Fields[0].Type = TypeRating; d.Fields[0].Max = ptr(0.0) }, "formbuilder.field_invalid"},
		{"rating max too high", func(d *Definition) { d.Fields[0].Type = TypeRating; d.Fields[0].Max = ptr(11.0) }, "formbuilder.field_invalid"},
		{"rating max fractional", func(d *Definition) { d.Fields[0].Type = TypeRating; d.Fields[0].Max = ptr(2.5) }, "formbuilder.field_invalid"},
		{"file max zero", func(d *Definition) { d.Fields[0].Type = TypeFile; d.Fields[0].Max = ptr(0.0) }, "formbuilder.field_invalid"},
		{"file max too high", func(d *Definition) {
			d.Fields[0].Type = TypeFile
			d.Fields[0].Max = ptr(float64(MaxFiles + 1))
		}, "formbuilder.field_invalid"},
		{"date range on text", func(d *Definition) { d.Fields[0].MinDate = "2026-01-01" }, "formbuilder.field_invalid"},
		{"bad min date", func(d *Definition) { d.Fields[0].Type = TypeDate; d.Fields[0].MinDate = "2026-1-1" }, "formbuilder.field_invalid"},
		{"date range reversed", func(d *Definition) {
			d.Fields[0].Type = TypeDate
			d.Fields[0].MinDate, d.Fields[0].MaxDate = "2026-02-01", "2026-01-01"
		}, "formbuilder.field_invalid"},
		{"multiple on text", func(d *Definition) { d.Fields[0].Multiple = true }, "formbuilder.field_invalid"},
		{"bad default text type", func(d *Definition) { d.Fields[0].Default = 123.0 }, "formbuilder.field_invalid"},
		{"bad default choice", func(d *Definition) {
			d.Fields[0].Type = TypeRadio
			d.Fields[0].Options = []Option{{Label: "A", Value: "a"}}
			d.Fields[0].Default = "missing"
		}, "formbuilder.field_invalid"},
		{"showIf later field", func(d *Definition) {
			d.Fields[0].ShowIf = &Cond{Field: "later", Op: OpEmpty}
			d.Fields = append(d.Fields, Field{Key: "later", Type: TypeText, Title: "后续"})
		}, "formbuilder.field_showif_invalid"},
		{"showIf bad cond", func(d *Definition) {
			d.Fields = append(d.Fields, Field{Key: "later", Type: TypeText, Title: "后续", ShowIf: &Cond{Field: "name", Op: "bad"}})
		}, "formbuilder.field_showif_invalid"},
	}
	for _, c := range cases {
		d := &Definition{Name: "表单", Fields: []Field{{Key: "name", Type: TypeText, Title: "姓名"}}}
		c.build(d)
		requireFormKey(t, ValidateDefinition(d), c.key)
	}
}

func TestValidateCondAndEval(t *testing.T) {
	earlier := map[string]struct{}{"a": {}, "b": {}}
	valid := []*Cond{
		{Field: "a", Op: OpEmpty},
		{Field: "a", Op: OpEq, Value: "x"},
		{Field: "a", Op: OpContains, Value: 1.5},
		{Field: "a", Op: OpGte, Value: 3.0},
		{Field: "a", Op: OpIn, Value: []any{"x", true, 2.0}},
		{All: []Cond{{Field: "a", Op: OpNotEmpty}, {Any: []Cond{{Field: "b", Op: OpEq, Value: true}}}}},
	}
	for i, c := range valid {
		if err := validateCond(c, earlier); err != nil {
			t.Errorf("valid cond %d rejected: %v", i, err)
		}
	}

	deep := &Cond{Field: "a", Op: OpEmpty}
	for i := 0; i < MaxCondDepth; i++ {
		deep = &Cond{All: []Cond{*deep}}
	}
	if err := validateCond(deep, earlier); err == nil {
		t.Fatal("cond deeper than MaxCondDepth should fail")
	}
	tooManyNodes := &Cond{All: make([]Cond, MaxCondNodes)}
	for i := range tooManyNodes.All {
		tooManyNodes.All[i] = Cond{Field: "a", Op: OpEmpty}
	}
	if err := validateCond(tooManyNodes, earlier); err == nil {
		t.Fatal("cond exceeding MaxCondNodes should fail")
	}
	justEnough := &Cond{All: make([]Cond, MaxCondNodes-1)}
	for i := range justEnough.All {
		justEnough.All[i] = Cond{Field: "a", Op: OpEmpty}
	}
	if err := validateCond(justEnough, earlier); err != nil {
		t.Fatalf("cond at MaxCondNodes rejected: %v", err)
	}
	inMax := make([]any, MaxCondList)
	for i := range inMax {
		inMax[i] = "x"
	}
	if err := validateCond(&Cond{Field: "a", Op: OpIn, Value: inMax}, earlier); err != nil {
		t.Fatalf("in list at MaxCondList rejected: %v", err)
	}

	bad := []*Cond{
		{},
		{All: []Cond{}, Any: []Cond{}},
		{All: []Cond{{Field: "a", Op: OpEmpty}}, Field: "a", Op: OpEmpty},
		{All: []Cond{{Field: "a", Op: OpEmpty}}, Any: []Cond{{Field: "a", Op: OpEmpty}}},
		{Field: "missing", Op: OpEmpty},
		{Field: "a", Op: OpEq, Value: nil},
		{Field: "a", Op: OpEq, Value: []any{"x"}},
		{Field: "a", Op: OpGt, Value: true},
		{Field: "a", Op: OpIn, Value: []any{}},
		{Field: "a", Op: OpIn, Value: []any{map[string]any{}}},
		{Field: "a", Op: OpIn, Value: append(inMax, "y")},
		{Field: "a", Op: "bad"},
	}
	for i, c := range bad {
		if err := validateCond(c, earlier); err == nil {
			t.Errorf("invalid cond %d accepted: %+v", i, c)
		}
	}

	vals := map[string]any{
		"s":        "Hello World",
		"n":        5.0,
		"zero":     0.0,
		"b":        false,
		"empty":    "",
		"arr":      []any{"a", "b"},
		"emptyArr": []any{},
		"nan":      math.NaN(),
	}
	evalCases := []struct {
		name string
		cond Cond
		want bool
	}{
		{"eq string", Cond{Field: "s", Op: OpEq, Value: "Hello World"}, true},
		{"eq type mismatch", Cond{Field: "n", Op: OpEq, Value: "5"}, false},
		{"eq empty is false", Cond{Field: "empty", Op: OpEq, Value: ""}, false},
		{"ne different", Cond{Field: "s", Op: OpNe, Value: "x"}, true},
		{"ne missing is true", Cond{Field: "missing", Op: OpNe, Value: "x"}, true},
		{"empty missing", Cond{Field: "missing", Op: OpEmpty}, true},
		{"empty string", Cond{Field: "empty", Op: OpEmpty}, true},
		{"empty array", Cond{Field: "emptyArr", Op: OpEmpty}, true},
		{"zero is not empty", Cond{Field: "zero", Op: OpEmpty}, false},
		{"false is not empty", Cond{Field: "b", Op: OpEmpty}, false},
		{"notEmpty false", Cond{Field: "b", Op: OpNotEmpty}, true},
		{"contains string", Cond{Field: "s", Op: OpContains, Value: "World"}, true},
		{"contains empty want", Cond{Field: "s", Op: OpContains, Value: ""}, false},
		{"contains array", Cond{Field: "arr", Op: OpContains, Value: "b"}, true},
		{"in scalar", Cond{Field: "n", Op: OpIn, Value: []any{1.0, 5.0}}, true},
		{"in array", Cond{Field: "arr", Op: OpIn, Value: []any{"z", "b"}}, true},
		{"in empty actual", Cond{Field: "emptyArr", Op: OpIn, Value: []any{"a"}}, false},
		{"in bad list", Cond{Field: "n", Op: OpIn, Value: "not-a-list"}, false},
		{"gt number", Cond{Field: "n", Op: OpGt, Value: 4.0}, true},
		{"gt equal", Cond{Field: "n", Op: OpGt, Value: 5.0}, false},
		{"gte equal", Cond{Field: "n", Op: OpGte, Value: 5.0}, true},
		{"lt string", Cond{Field: "s", Op: OpLt, Value: "Z"}, true},
		{"lte string equal", Cond{Field: "s", Op: OpLte, Value: "Hello World"}, true},
		{"gt type mismatch", Cond{Field: "n", Op: OpGt, Value: "4"}, false},
		{"gt NaN", Cond{Field: "nan", Op: OpGt, Value: 1.0}, false},
		{"gt empty", Cond{Field: "empty", Op: OpGt, Value: 1.0}, false},
		{"all", Cond{All: []Cond{{Field: "n", Op: OpEq, Value: 5.0}, {Field: "b", Op: OpEq, Value: false}}}, true},
		{"all false", Cond{All: []Cond{{Field: "n", Op: OpEq, Value: 5.0}, {Field: "b", Op: OpEq, Value: true}}}, false},
		{"any", Cond{Any: []Cond{{Field: "n", Op: OpEq, Value: 1.0}, {Field: "s", Op: OpEq, Value: "Hello World"}}}, true},
		{"any false", Cond{Any: []Cond{{Field: "n", Op: OpEq, Value: 1.0}}}, false},
		{"unknown op", Cond{Field: "s", Op: "bad"}, false},
	}
	for _, c := range evalCases {
		if got := evalCond(&c.cond, vals); got != c.want {
			t.Errorf("evalCond %s = %v, want %v", c.name, got, c.want)
		}
	}
}

func validSubmissionDefinition() *Definition {
	return &Definition{
		Name: "测试表单",
		Fields: []Field{
			{Key: "show", Type: TypeSwitch, Title: "显示"},
			{Key: "detail", Type: TypeText, Title: "详情", ShowIf: &Cond{Field: "show", Op: OpEq, Value: true}},
			{Key: "name", Type: TypeText, Title: "姓名", Required: true, MinLen: ptr(2), MaxLen: ptr(5), Pattern: "^[a-z]+$"},
			{Key: "count", Type: TypeNumber, Title: "数量", Integer: true, Min: ptr(1.0), Max: ptr(10.0)},
			{Key: "kind", Type: TypeRadio, Title: "类型", Required: true, Options: []Option{{Label: "A", Value: "a"}, {Label: "B", Value: "b"}}},
			{Key: "tags", Type: TypeSelect, Title: "标签", Required: true, Multiple: true, Options: []Option{{Label: "红", Value: "red"}, {Label: "蓝", Value: "blue"}}, Min: ptr(2.0), Max: ptr(2.0)},
			{Key: "day", Type: TypeDate, Title: "日期", MinDate: "2026-01-01", MaxDate: "2026-12-31"},
			{Key: "agree", Type: TypeSwitch, Title: "同意", Required: true},
			{Key: "rate", Type: TypeRating, Title: "评分", Max: ptr(5.0)},
			{Key: "files", Type: TypeFile, Title: "附件", Min: ptr(2.0), Max: ptr(2.0)},
			{Key: "sep", Type: TypeSection, Title: "分组"},
		},
	}
}

func validSubmissionRaw() map[string]any {
	return map[string]any{
		"show":   true,
		"detail": "备注",
		"name":   "alice",
		"count":  3.0,
		"kind":   "a",
		"tags":   []any{"red", "blue"},
		"day":    "2026-06-01",
		"agree":  true,
		"rate":   5.0,
		"files": []any{
			map[string]any{"name": "a.pdf", "url": "/files/a.pdf", "size": 1024.0, "type": "application/pdf", "extra": "drop"},
			map[string]any{"name": "b.pdf", "url": "https://cdn.example.com/b.pdf"},
		},
	}
}

func TestValidateSubmissionCleansValues(t *testing.T) {
	raw := validSubmissionRaw()
	raw["unknown"] = "drop"
	raw["sep"] = "ignored"
	clean, errs := ValidateSubmission(validSubmissionDefinition(), raw)
	if len(errs) != 0 {
		t.Fatalf("valid submission errors = %#v", errs)
	}
	if len(clean) != 10 {
		t.Fatalf("clean keys = %#v, want 10 keys", clean)
	}
	if _, ok := clean["unknown"]; ok {
		t.Fatal("unknown key should be dropped")
	}
	if _, ok := clean["sep"]; ok {
		t.Fatal("section field should not produce a value")
	}
	files := clean["files"].([]any)
	first := files[0].(map[string]any)
	if len(first) != 4 || first["name"] != "a.pdf" || first["url"] != "/files/a.pdf" || first["size"] != 1024.0 || first["type"] != "application/pdf" {
		t.Fatalf("normalized file item = %#v", first)
	}

	// show=false 时 detail 隐藏：即使值非法也不校验，且不保存。
	raw = validSubmissionRaw()
	raw["show"] = false
	raw["detail"] = 123
	clean, errs = ValidateSubmission(validSubmissionDefinition(), raw)
	if len(errs) != 0 {
		t.Fatalf("hidden field errors = %#v", errs)
	}
	if _, ok := clean["detail"]; ok {
		t.Fatalf("hidden field should be dropped: %#v", clean)
	}
}

func TestValidateSubmissionErrors(t *testing.T) {
	badFiles := func(mut func([]any) []any) func(map[string]any) {
		return func(raw map[string]any) {
			raw["files"] = mut(raw["files"].([]any))
		}
	}
	cases := []struct {
		name   string
		mutate func(map[string]any)
		key    string
		msgKey string
	}{
		{"missing name", func(r map[string]any) { delete(r, "name") }, "name", "formbuilder.required"},
		{"blank name", func(r map[string]any) { r["name"] = "   " }, "name", "formbuilder.required"},
		{"name wrong type", func(r map[string]any) { r["name"] = 123 }, "name", "formbuilder.need_text"},
		{"name too short", func(r map[string]any) { r["name"] = "A" }, "name", "formbuilder.text_too_short"},
		{"name too long", func(r map[string]any) { r["name"] = "abcdef" }, "name", "formbuilder.text_too_long"},
		{"name pattern mismatch", func(r map[string]any) { r["name"] = "ALICE" }, "name", "formbuilder.pattern_mismatch"},
		{"name control char", func(r map[string]any) { r["name"] = "ab\nc" }, "name", "formbuilder.invalid_chars"},
		{"number fractional", func(r map[string]any) { r["count"] = 2.5 }, "count", "formbuilder.need_integer"},
		{"number below min", func(r map[string]any) { r["count"] = 0.0 }, "count", "formbuilder.below_min"},
		{"number above max", func(r map[string]any) { r["count"] = 11.0 }, "count", "formbuilder.above_max"},
		{"number wrong type", func(r map[string]any) { r["count"] = "3" }, "count", "formbuilder.need_number"},
		{"number NaN", func(r map[string]any) { r["count"] = math.NaN() }, "count", "formbuilder.need_number"},
		{"number too large", func(r map[string]any) { r["count"] = 1e16 }, "count", "formbuilder.number_out_of_range"},
		{"radio invalid choice", func(r map[string]any) { r["kind"] = "z" }, "kind", "formbuilder.invalid_choice"},
		{"radio missing", func(r map[string]any) { delete(r, "kind") }, "kind", "formbuilder.required"},
		{"select min", func(r map[string]any) { r["tags"] = []any{"red"} }, "tags", "formbuilder.select_min"},
		{"select duplicate", func(r map[string]any) { r["tags"] = []any{"red", "red"} }, "tags", "formbuilder.duplicate_choice"},
		{"select invalid", func(r map[string]any) { r["tags"] = []any{"red", "green"} }, "tags", "formbuilder.invalid_choice"},
		{"select too many", func(r map[string]any) { r["tags"] = []any{"red", "blue", "red"} }, "tags", "formbuilder.too_many_choices"},
		{"select empty required", func(r map[string]any) { r["tags"] = []any{} }, "tags", "formbuilder.required"},
		{"date invalid", func(r map[string]any) { r["day"] = "2026-02-30" }, "day", "formbuilder.date_invalid"},
		{"date bad length", func(r map[string]any) { r["day"] = "2026-1-1" }, "day", "formbuilder.date_invalid"},
		{"date before min", func(r map[string]any) { r["day"] = "2025-12-31" }, "day", "formbuilder.date_before_min"},
		{"date after max", func(r map[string]any) { r["day"] = "2027-01-01" }, "day", "formbuilder.date_after_max"},
		{"required switch false", func(r map[string]any) { r["agree"] = false }, "agree", "formbuilder.switch_required"},
		{"rating range", func(r map[string]any) { r["rate"] = 0.0 }, "rate", "formbuilder.rating_range"},
		{"rating fractional", func(r map[string]any) { r["rate"] = 1.5 }, "rate", "formbuilder.rating_invalid"},
		{"files wrong type", func(r map[string]any) { r["files"] = "not-array" }, "files", "formbuilder.need_file_list"},
		{"files too few", badFiles(func(f []any) []any { return f[:1] }), "files", "formbuilder.files_too_few"},
		{"files too many", badFiles(func(f []any) []any { return append(f, f[0]) }), "files", "formbuilder.files_too_many"},
		{"file item not object", badFiles(func(f []any) []any { return []any{f[0], "bad"} }), "files", "formbuilder.file_item_invalid"},
		{"file name missing", badFiles(func(f []any) []any { return []any{f[0], map[string]any{"url": "/a.pdf"}} }), "files", "formbuilder.file_name_invalid"},
		{"file url unsafe", badFiles(func(f []any) []any {
			return []any{f[0], map[string]any{"name": "x", "url": "javascript:alert(1)"}}
		}), "files", "formbuilder.file_url_invalid"},
		{"visible detail wrong type", func(r map[string]any) { r["detail"] = 123 }, "detail", "formbuilder.need_text"},
	}
	for _, c := range cases {
		raw := validSubmissionRaw()
		c.mutate(raw)
		clean, errs := ValidateSubmission(validSubmissionDefinition(), raw)
		if len(errs) != 1 {
			t.Errorf("%s: errors = %#v, want 1", c.name, errs)
			continue
		}
		if errs[0].Key != c.key || errs[0].MsgKey != c.msgKey {
			t.Errorf("%s: error = %+v, want %s/%s", c.name, errs[0], c.key, c.msgKey)
		}
		if clean != nil {
			t.Errorf("%s: failed validation should return nil clean", c.name)
		}
	}

	raw := validSubmissionRaw()
	for i := 0; i <= MaxFields*4; i++ {
		raw["extra"+strings.Repeat("x", i)] = i
	}
	clean, errs := ValidateSubmission(validSubmissionDefinition(), raw)
	if clean != nil || len(errs) != 1 || errs[0].MsgKey != "formbuilder.too_many_fields" {
		t.Fatalf("too many raw fields = %#v, %#v", clean, errs)
	}
}

func TestFieldCheckDetails(t *testing.T) {
	text := Field{Key: "t", Type: TypeText, Title: "文本"}
	if _, err := checkValue(&text, strings.Repeat("字", DefaultTextRunes+1)); err == nil {
		t.Fatal("default text limit should reject overflow")
	} else {
		requireFieldMsg(t, err, "formbuilder.text_too_long")
	}
	area := Field{Key: "a", Type: TypeTextarea, Title: "多行"}
	if v, err := checkValue(&area, "第一行\n第二行\t\r"); err != nil || v != "第一行\n第二行\t\r" {
		t.Fatalf("textarea newline rejected: %v, %v", v, err)
	}
	for _, bad := range []string{"a\x00b", "a\x7fb", "a\x01b", string([]byte{0xff, 0xfe})} {
		_, err := checkValue(&area, bad)
		requireFieldMsg(t, err, "formbuilder.invalid_chars")
	}
	if _, err := checkValue(&text, strings.Repeat("字", DefaultTextRunes+1)); err == nil {
		t.Fatal("text should have default max length")
	}

	many := Field{
		Key: "m", Type: TypeSelect, Title: "多选", Multiple: true,
		Options: []Option{{Label: "A", Value: "a"}, {Label: "B", Value: "b"}, {Label: "C", Value: "c"}},
		Max:     ptr(2.0),
	}
	_, err := checkValue(&many, []any{"a", "b", "c"})
	requireFieldMsg(t, err, "formbuilder.select_max")
	if v, err := checkValue(&many, []any{"a", "c"}); err != nil || len(v.([]any)) != 2 {
		t.Fatalf("valid multi = %#v, %v", v, err)
	}

	files := Field{Key: "f", Type: TypeFile, Title: "附件"}
	v, err := checkValue(&files, []any{
		map[string]any{"name": "a.pdf", "url": "/a.pdf", "size": -1.0, "type": strings.Repeat("x", 101)},
	})
	if err != nil {
		t.Fatalf("valid file rejected: %v", err)
	}
	item := v.([]any)[0].(map[string]any)
	if _, ok := item["size"]; ok {
		t.Fatalf("negative size should be dropped: %#v", item)
	}
	if _, ok := item["type"]; ok {
		t.Fatalf("overlong type should be dropped: %#v", item)
	}

	urls := map[string]bool{
		"/upload/a.pdf":                 true,
		"https://cdn.example.com/a.pdf": true,
		"//evil.example.com/a.pdf":      false,
		"javascript:alert(1)":           false,
		"data:text/html,<b>x</b>":       false,
		"ftp://example.com/a.pdf":       false,
		"http://":                       false,
		"/has space.pdf":                false,
		"/has\\backslash.pdf":           false,
		"/" + strings.Repeat("a", 500):  false,
		"":                              false,
	}
	for raw, want := range urls {
		if got := validFileURL(raw); got != want {
			t.Errorf("validFileURL(%q) = %v, want %v", raw, got, want)
		}
	}
}

func TestMatchFieldAndAudience(t *testing.T) {
	data := `{"title":"Hello World","age":18,"ok":true,"tags":["Red","blue"],"files":[{"name":"Report.PDF","url":"/x"}],"empty":[]}`
	cases := []struct {
		key, want string
		hit       bool
	}{
		{"title", "hello", true},
		{"title", "", true},
		{"title", "missing", false},
		{"age", "18", true},
		{"age", "19", false},
		{"ok", "true", true},
		{"tags", "red", true},
		{"tags", "green", false},
		{"files", "report", true},
		{"files", "other", false},
		{"empty", "", false},
		{"missing", "", false},
	}
	for _, c := range cases {
		if got := matchField(data, c.key, c.want); got != c.hit {
			t.Errorf("matchField(%q, %q) = %v, want %v", c.key, c.want, got, c.hit)
		}
	}
	if matchField("not-json", "title", "") {
		t.Fatal("invalid JSON should not match")
	}

	empty := parseAudience("")
	if !empty.Empty() || empty.Roles == nil || empty.Users == nil {
		t.Fatalf("parseAudience(empty) = %#v", empty)
	}
	parsed := parseAudience(`{"roles":["12"],"users":null}`)
	if len(parsed.Roles) != 1 || parsed.Roles[0] != "12" || parsed.Users == nil {
		t.Fatalf("parseAudience = %#v", parsed)
	}
	if parsed.Empty() {
		t.Fatal("audience with role should not be empty")
	}
	norm, err := normalizeAudience(Audience{Roles: []string{"12", " 012 ", "13"}, Users: []string{"7", "7"}})
	if err != nil || strings.Join(norm.Roles, ",") != "12,13" || strings.Join(norm.Users, ",") != "7" {
		t.Fatalf("normalizeAudience = %#v, %v", norm, err)
	}
	_, err = normalizeAudience(Audience{Roles: []string{"bad"}})
	requireFormKey(t, err, "formbuilder.audience_roles_invalid")
	_, err = normalizeAudience(Audience{Users: []string{"0"}})
	requireFormKey(t, err, "formbuilder.audience_users_invalid")
	tooMany := make([]string, MaxAudience+1)
	for i := range tooMany {
		tooMany[i] = "1"
	}
	_, err = normalizeAudience(Audience{Roles: tooMany})
	requireFormKey(t, err, "formbuilder.audience_roles_too_many")
	_, err = normalizeAudience(Audience{Users: tooMany})
	requireFormKey(t, err, "formbuilder.audience_users_too_many")
}

func TestDecodeDefinitionFilterAndDedupe(t *testing.T) {
	def, err := decodeDefinition([]byte(`{"name":"n","fields":null,"unknown":1}`))
	if err != nil || def.Fields == nil || len(def.Fields) != 0 {
		t.Fatalf("decodeDefinition = %#v, %v", def, err)
	}
	_, err = decodeDefinition([]byte(`{bad`))
	requireFormKey(t, err, "formbuilder.def_invalid")
	_, err = decodeDefinition([]byte(`{"name":"` + strings.Repeat("x", MaxDefBytes) + `"}`))
	requireFormKey(t, err, "formbuilder.def_too_large")

	if err := checkFilter(SubQuery{Field: "name", Value: strings.Repeat("字", maxFilterValLen)}); err != nil {
		t.Fatalf("valid filter rejected: %v", err)
	}
	requireFormKey(t, checkFilter(SubQuery{Field: "1bad"}), "formbuilder.filter_field_invalid")
	requireFormKey(t, checkFilter(SubQuery{Value: strings.Repeat("字", maxFilterValLen+1)}), "formbuilder.filter_too_long")
	requireFormKey(t, checkFilter(SubQuery{Username: strings.Repeat("x", 65)}), "formbuilder.filter_too_long")

	ids := dedupeIDs([]idgen.ID{1, 2, 1, 3, 2})
	if len(ids) != 3 || ids[0] != 1 || ids[1] != 2 || ids[2] != 3 {
		t.Fatalf("dedupeIDs = %#v", ids)
	}
}
