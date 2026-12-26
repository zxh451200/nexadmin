package ticket

import (
	"context"
	"encoding/json"
	"errors"
	"mime"
	"net/mail"
	"strings"
	"testing"
	"time"

	"nexadmin/core/response"
)

func requireErrorKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("expected error key %q, got %q", key, re.Key)
	}
}

func intPtr(v int) *int { return &v }

func TestTicketPredicates(t *testing.T) {
	for _, p := range []string{PriorityLow, PriorityNormal, PriorityHigh, PriorityUrgent} {
		if !ValidPriority(p) {
			t.Errorf("ValidPriority(%q) = false", p)
		}
	}
	for _, p := range []string{"", "normal ", "P0", "critical"} {
		if ValidPriority(p) {
			t.Errorf("ValidPriority(%q) = true", p)
		}
	}
	for _, s := range []string{StatusOpen, StatusProcessing, StatusPending, StatusResolved, StatusClosed} {
		if !ValidStatus(s) {
			t.Errorf("ValidStatus(%q) = false", s)
		}
	}
	for _, s := range []string{"", "open ", "new", "cancelled"} {
		if ValidStatus(s) {
			t.Errorf("ValidStatus(%q) = true", s)
		}
	}
	for _, s := range []string{StatusOpen, StatusProcessing, StatusPending} {
		if !Settleable(s) {
			t.Errorf("Settleable(%q) = false", s)
		}
	}
	for _, s := range []string{StatusResolved, StatusClosed, "", "unknown"} {
		if Settleable(s) {
			t.Errorf("Settleable(%q) = true", s)
		}
	}
}

func TestValidTransition(t *testing.T) {
	cases := []struct {
		from, to string
		want     bool
	}{
		{StatusOpen, StatusProcessing, true},
		{StatusPending, StatusProcessing, true},
		{StatusResolved, StatusProcessing, true},
		{StatusClosed, StatusProcessing, false},
		{StatusOpen, StatusPending, true},
		{StatusProcessing, StatusPending, true},
		{StatusPending, StatusPending, false},
		{StatusResolved, StatusPending, false},
		{StatusClosed, StatusPending, false},
		{StatusOpen, StatusResolved, true},
		{StatusProcessing, StatusResolved, true},
		{StatusPending, StatusResolved, true},
		{StatusResolved, StatusResolved, false},
		{StatusClosed, StatusResolved, false},
		{StatusOpen, StatusClosed, true},
		{StatusProcessing, StatusClosed, true},
		{StatusPending, StatusClosed, true},
		{StatusResolved, StatusClosed, true},
		{StatusClosed, StatusClosed, false},
		{StatusOpen, StatusOpen, false},
		{StatusProcessing, StatusOpen, false},
		{StatusOpen, "unknown", false},
		{StatusOpen, "", false},
	}
	for _, c := range cases {
		if got := validTransition(c.from, c.to); got != c.want {
			t.Errorf("validTransition(%q, %q) = %v, want %v", c.from, c.to, got, c.want)
		}
	}
}

func TestTicketTags(t *testing.T) {
	got, err := normalizeTags([]string{" vip ", "", "refund", "vip", "  "})
	if err != nil {
		t.Fatalf("normalizeTags: %v", err)
	}
	want := []string{"vip", "refund"}
	if strings.Join(got, ",") != strings.Join(want, ",") || len(got) != len(want) {
		t.Fatalf("normalizeTags = %#v, want %#v", got, want)
	}
	if _, err := normalizeTags([]string{"a,b"}); err == nil {
		t.Fatal("comma tag should be rejected")
	} else {
		requireErrorKey(t, err, "error.bad_request")
	}
	if _, err := normalizeTags([]string{strings.Repeat("a", maxTagRunes+1)}); err == nil {
		t.Fatal("overlong tag should be rejected")
	}
	if _, err := normalizeTags([]string{strings.Repeat("a", maxTagRunes)}); err != nil {
		t.Fatalf("max-length tag rejected: %v", err)
	}
	many := make([]string, 0, maxTags+1)
	for i := 0; i < maxTags+1; i++ {
		many = append(many, string(rune('a'+i)))
	}
	if _, err := normalizeTags(many); err == nil {
		t.Fatal("too many tags should be rejected")
	}
	if sum, _ := normalizeTags(many[:maxTags]); len(sum) != maxTags {
		t.Fatalf("maxTags tags rejected: got %d", len(sum))
	}
	if canonicalTags(nil) != "" {
		t.Fatal("empty canonicalTags should be empty string")
	}
	if got := canonicalTags([]string{"vip", "refund"}); got != ",vip,refund," {
		t.Fatalf("canonicalTags = %q", got)
	}
	parts := splitTags(", vip , refund ,,vip,")
	if strings.Join(parts, "|") != "vip|refund|vip" {
		t.Fatalf("splitTags = %#v", parts)
	}
}

func TestTicketRuleLogic(t *testing.T) {
	in := RuleInput{
		Name:          "  自动分派  ",
		MatchPriority: " high ",
		MatchBizType:  " order ",
		MatchKeyword:  " 退款 ",
		SetPriority:   " urgent ",
		Note:          " 备注 ",
		MatchTags:     []string{" vip ", "", "vip"},
		AddTags:       []string{" refund ", "VIP"},
		Sort:          -3,
	}
	if err := in.normalize(); err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if in.Name != "自动分派" || in.MatchPriority != "high" || in.MatchBizType != "order" ||
		in.MatchKeyword != "退款" || in.SetPriority != "urgent" || in.Note != "备注" || in.Sort != 0 {
		t.Fatalf("unexpected normalized rule: %+v", in)
	}
	if strings.Join(in.MatchTags, ",") != "vip" || strings.Join(in.AddTags, ",") != "refund,VIP" {
		t.Fatalf("tags not normalized: %#v / %#v", in.MatchTags, in.AddTags)
	}

	bad := []RuleInput{
		{Name: ""},
		{Name: strings.Repeat("n", 65), Note: "x"},
		{Name: "r", MatchPriority: "bad", Note: "x"},
		{Name: "r", SetPriority: "bad", Note: "x"},
		{Name: "r", MatchBizType: strings.Repeat("b", 33), Note: "x"},
		{Name: "r", MatchKeyword: strings.Repeat("k", 65), Note: "x"},
		{Name: "r", Note: strings.Repeat("z", 501)},
		{Name: "r"}, // 没有任何动作
		{Name: "r", MatchTags: []string{"a,b"}, Note: "x"},
	}
	for i, b := range bad {
		if err := b.normalize(); err == nil {
			t.Errorf("bad rule %d normalized without error", i)
		}
	}
	onlyTags := RuleInput{Name: "r", AddTags: []string{"vip"}}
	if err := onlyTags.normalize(); err != nil {
		t.Fatalf("add-tags-only rule should be valid: %v", err)
	}
}

func TestMergeRuleTags(t *testing.T) {
	merged, dropped := mergeRuleTags(",vip,refund,", []string{"refund", "新", "new"})
	if len(dropped) != 0 {
		t.Fatalf("unexpected dropped: %#v", dropped)
	}
	if strings.Join(merged, ",") != "vip,refund,新,new" {
		t.Fatalf("merged = %#v", merged)
	}

	ten := make([]string, maxTags)
	for i := range ten {
		ten[i] = "tag" + string(rune('a'+i))
	}
	merged, dropped = mergeRuleTags(canonicalTags(ten), []string{"tagc", "extra1", "extra2"})
	if len(merged) != maxTags || len(dropped) != 2 || dropped[0] != "extra1" || dropped[1] != "extra2" {
		t.Fatalf("cap behavior wrong: merged=%v dropped=%v", merged, dropped)
	}
	if merged[2] != "tagc" {
		t.Fatalf("existing tag order changed: %v", merged)
	}
}

func TestRuleMatches(t *testing.T) {
	tk := Ticket{
		Title:    "Payment FAILED for order",
		Priority: PriorityHigh,
		BizType:  "order",
		Tags:     ",vip,refund,",
		TagList:  []string{"legacy"},
	}
	if !ruleMatches(Rule{}, tk) {
		t.Fatal("empty rule should match")
	}
	if ruleMatches(Rule{MatchPriority: PriorityLow}, tk) {
		t.Fatal("priority condition should reject")
	}
	if ruleMatches(Rule{MatchBizType: "refund"}, tk) {
		t.Fatal("biz type condition should reject")
	}
	if !ruleMatches(Rule{MatchKeyword: "payment failed"}, tk) {
		t.Fatal("keyword should match case-insensitively")
	}
	if ruleMatches(Rule{MatchKeyword: "refund"}, tk) {
		t.Fatal("keyword should only check title")
	}
	if !ruleMatches(Rule{MatchTags: []string{"vip", "legacy"}}, tk) {
		t.Fatal("match_tags should read both raw Tags and TagList with AND semantics")
	}
	if ruleMatches(Rule{MatchTags: []string{"vip", "missing"}}, tk) {
		t.Fatal("match_tags must require every tag")
	}
	if ruleMatches(Rule{MatchPriority: PriorityHigh, MatchTags: []string{"missing"}}, tk) {
		t.Fatal("combined conditions should still reject when tags miss")
	}
	if got := tagsDisplay(",vip, refund ,"); got != "vip,refund" {
		t.Fatalf("tagsDisplay = %q", got)
	}
}

func TestTicketFieldNormalizeAndValues(t *testing.T) {
	f := Field{Code: " customer_tier ", Label: " 客户等级 ", Type: "", Sort: -2}
	if err := f.normalize(); err != nil {
		t.Fatalf("normalize field: %v", err)
	}
	if f.Code != "customer_tier" || f.Label != "客户等级" || f.Type != FieldTypeText || f.Sort != 0 {
		t.Fatalf("unexpected field: %+v", f)
	}
	if f.Options != "" || len(f.OptionList) != 0 {
		t.Fatalf("text field should have no options: %+v", f)
	}

	sel := Field{Code: "tier", Label: "等级", Type: FieldTypeSelect,
		OptionList: []string{" vip ", "vip", "normal"}}
	if err := sel.normalize(); err != nil {
		t.Fatalf("normalize select: %v", err)
	}
	if sel.Options != "vip,normal" || len(sel.OptionList) != 2 {
		t.Fatalf("select options = %q / %#v", sel.Options, sel.OptionList)
	}
	var after Field
	after.Options = "vip,normal"
	if err := after.AfterFind(nil); err != nil {
		t.Fatalf("AfterFind: %v", err)
	}
	if strings.Join(after.OptionList, ",") != "vip,normal" {
		t.Fatalf("AfterFind options = %#v", after.OptionList)
	}

	invalid := []Field{
		{Code: "Bad", Label: "x", Type: FieldTypeText},
		{Code: "1bad", Label: "x", Type: FieldTypeText},
		{Code: "ok", Label: " ", Type: FieldTypeText},
		{Code: "ok", Label: strings.Repeat("字", maxFieldLabelRunes+1), Type: FieldTypeText},
		{Code: "ok", Label: "x", Type: "json"},
		{Code: "ok", Label: "x", Type: FieldTypeSelect},
		{Code: "ok", Label: "x", Type: FieldTypeSelect, OptionList: []string{"a,b"}},
		{Code: "ok", Label: "x", Type: FieldTypeSelect, OptionList: []string{strings.Repeat("o", maxFieldOptionRunes+1)}},
		{Code: "ok", Label: "x", Type: FieldTypeText, OptionList: []string{"a"}},
	}
	for i := range invalid {
		if err := invalid[i].normalize(); err == nil {
			t.Errorf("invalid field %d normalized without error", i)
		}
	}
	tooMany := Field{Code: "ok", Label: "x", Type: FieldTypeSelect}
	for i := 0; i < maxFieldOptionCount+1; i++ {
		tooMany.OptionList = append(tooMany.OptionList, "opt"+string(rune('A'+i%26))+string(rune('0'+i/26)))
	}
	if err := tooMany.normalize(); err == nil {
		t.Fatal("too many options should be rejected")
	}

	text := Field{Type: FieldTypeText}
	if v, err := text.ValidateValue("  hi  "); err != nil || v != "hi" {
		t.Fatalf("text validate = %#v, %v", v, err)
	}
	if v, err := text.ValidateValue("   "); err != nil || v != nil {
		t.Fatalf("blank text should be nil: %#v, %v", v, err)
	}
	if _, err := text.ValidateValue(123); err == nil {
		t.Fatal("non-string text should fail")
	}
	if _, err := text.ValidateValue(strings.Repeat("字", maxFieldTextRunes+1)); err == nil {
		t.Fatal("overlong text should fail")
	}
	if v, err := text.ValidateValue(strings.Repeat("字", maxFieldTextRunes)); err != nil || len([]rune(v.(string))) != maxFieldTextRunes {
		t.Fatalf("max text should pass: %v", err)
	}

	num := Field{Type: FieldTypeNumber}
	for raw, want := range map[any]float64{
		float64(1.5): 1.5, float32(2.5): 2.5, int(3): 3, int32(4): 4, int64(5): 5,
		json.Number("6.25"): 6.25, " 7.5 ": 7.5,
	} {
		v, err := num.ValidateValue(raw)
		if err != nil || v != want {
			t.Errorf("number %#v = %#v, %v; want %v", raw, v, err, want)
		}
	}
	if v, err := num.ValidateValue("  "); err != nil || v != nil {
		t.Fatalf("blank number should be nil: %#v, %v", v, err)
	}
	for _, raw := range []any{"NaN", "Inf", "-Inf", "1e13", "-1000000000001", "1 2", "abc", true, json.Number("bad")} {
		if _, err := num.ValidateValue(raw); err == nil {
			t.Errorf("number %#v should be rejected", raw)
		}
	}

	for _, raw := range []any{"vip", " vip "} {
		if v, err := sel.ValidateValue(raw); err != nil || v != "vip" {
			t.Errorf("select %#v = %#v, %v", raw, v, err)
		}
	}
	for _, raw := range []any{"VIP", "other", 1} {
		if _, err := sel.ValidateValue(raw); err == nil {
			t.Errorf("select %#v should be rejected", raw)
		}
	}
	if v, err := sel.ValidateValue(" "); err != nil || v != nil {
		t.Fatalf("blank select should be nil: %#v, %v", v, err)
	}
	selReadOnly := Field{Type: FieldTypeSelect, Options: "a,b"}
	if v, err := selReadOnly.ValidateValue("b"); err != nil || v != "b" {
		t.Fatalf("select fallback to Options failed: %#v, %v", v, err)
	}

	date := Field{Type: FieldTypeDate}
	if v, err := date.ValidateValue("2026-01-02"); err != nil || v != "2026-01-02" {
		t.Fatalf("date = %#v, %v", v, err)
	}
	for _, raw := range []any{"2026-1-2", "2026-13-01", "2026/01/02", "2026-01-02T00:00:00Z", 20260102} {
		if _, err := date.ValidateValue(raw); err == nil {
			t.Errorf("date %#v should be rejected", raw)
		}
	}

	boolean := Field{Type: FieldTypeBool}
	for raw, want := range map[any]bool{true: true, false: false, "TRUE": true, " false ": false} {
		v, err := boolean.ValidateValue(raw)
		if err != nil || v != want {
			t.Errorf("bool %#v = %#v, %v; want %v", raw, v, err, want)
		}
	}
	for _, raw := range []any{"", "  ", "1", "yes", "on", 1} {
		v, err := boolean.ValidateValue(raw)
		if raw == "" || raw == "  " {
			if err != nil || v != nil {
				t.Errorf("blank bool %#v = %#v, %v; want nil", raw, v, err)
			}
			continue
		}
		if err == nil {
			t.Errorf("bool %#v should be rejected", raw)
		}
	}
	unknown := Field{Type: "bogus"}
	if _, err := unknown.ValidateValue("x"); err == nil {
		t.Fatal("unknown field type should be rejected")
	}
}

func TestTicketCustomValues(t *testing.T) {
	defs := []Field{
		{Code: "tier", Label: "等级", Type: FieldTypeSelect, Options: "vip,normal", Enabled: true, Required: true},
		{Code: "score", Label: "分", Type: FieldTypeNumber, Enabled: true},
		{Code: "off", Label: "停用", Type: FieldTypeText, Enabled: false},
	}
	out, err := ValidateCustomValues(defs, map[string]any{"tier": " vip ", "score": "2.5"})
	if err != nil {
		t.Fatalf("ValidateCustomValues: %v", err)
	}
	if out["tier"] != "vip" || out["score"] != 2.5 {
		t.Fatalf("unexpected values: %#v", out)
	}
	if _, ok := out["off"]; ok {
		t.Fatal("disabled field should not be returned")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{"tier": "vip", "unknown": 1}); err == nil {
		t.Fatal("unknown code should be rejected")
	} else {
		requireErrorKey(t, err, "ticket.field_code_invalid")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{"tier": "vip", "off": "x"}); err == nil {
		t.Fatal("disabled code should be rejected")
	} else {
		requireErrorKey(t, err, "ticket.field_code_invalid")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{}); err == nil {
		t.Fatal("missing required field should be rejected")
	} else {
		requireErrorKey(t, err, "ticket.field_required")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{"tier": "bad"}); err == nil {
		t.Fatal("invalid select value should be rejected")
	} else {
		requireErrorKey(t, err, "ticket.field_value_invalid")
	}
	empty, err := ValidateCustomValues([]Field{{Code: "x", Type: FieldTypeText, Enabled: true}}, nil)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty optional values = %#v, %v", empty, err)
	}

	old := map[string]any{"tier": "vip", "score": float64(1), "legacy": "drop"}
	merged, err := MergeCustomValues(old, map[string]any{"score": float64(3)}, defs)
	if err != nil {
		t.Fatalf("MergeCustomValues: %v", err)
	}
	if merged["tier"] != "vip" || merged["score"] != float64(3) {
		t.Fatalf("merged = %#v", merged)
	}
	if _, ok := merged["legacy"]; ok {
		t.Fatal("unknown old code should be dropped")
	}
	deleted, err := MergeCustomValues(old, map[string]any{"score": nil}, defs)
	if err != nil {
		t.Fatalf("delete optional: %v", err)
	}
	if _, ok := deleted["score"]; ok {
		t.Fatal("patch nil should delete key")
	}
	if _, err := MergeCustomValues(old, map[string]any{"tier": nil}, defs); err == nil {
		t.Fatal("deleting required field should be rejected")
	} else {
		requireErrorKey(t, err, "ticket.field_required")
	}

	if raw, err := EncodeCustomValues(nil); err != nil || raw != "{}" {
		t.Fatalf("encode empty = %q, %v", raw, err)
	}
	if raw, err := EncodeCustomValues(map[string]any{"tier": "vip"}); err != nil || raw != `{"tier":"vip"}` {
		t.Fatalf("encode = %q, %v", raw, err)
	}
	if _, err := EncodeCustomValues(map[string]any{"bad": json.Number("1")}); err != nil {
		t.Fatalf("json.Number encodes: %v", err)
	}
	if _, err := EncodeCustomValues(map[string]any{"bad": func() {}}); err == nil {
		t.Fatal("unencodable value should error")
	}
	for _, raw := range []string{"", "   ", "null", "{bad", "[1,2]", "42"} {
		got := DecodeCustomValues(raw)
		if got == nil || len(got) != 0 {
			t.Errorf("DecodeCustomValues(%q) = %#v, want empty non-nil map", raw, got)
		}
	}
	got := DecodeCustomValues(`{"a":1,"b":"x"}`)
	if got["b"] != "x" || got["a"] != float64(1) {
		t.Fatalf("DecodeCustomValues = %#v", got)
	}
}

func TestTicketSLANormalizeAndCodec(t *testing.T) {
	def := DefaultSLA()
	if len(def.Workdays) != 7 || def.StartMinute != 0 || def.EndMinute != 1440 {
		t.Fatalf("DefaultSLA unexpectedly changed: %+v", def)
	}
	if got := def.TargetFor(PriorityUrgent); got.FirstMinutes != 120 || got.ResolutionMinutes != 480 {
		t.Fatalf("urgent target = %+v", got)
	}
	if got := def.TargetFor("nope"); got != def.Targets[PriorityNormal] {
		t.Fatalf("unknown priority should fall back to normal: %+v", got)
	}

	origTargets := map[string]SLATarget{
		PriorityUrgent: {FirstMinutes: 60, ResolutionMinutes: 120},
		"bogus":        {FirstMinutes: 1, ResolutionMinutes: 2},
	}
	v := SLASetting{
		Code:        "vip_1-a",
		Label:       "VIP",
		Workdays:    []int{5, 1, 5, 3},
		StartMinute: 540,
		EndMinute:   1080,
		Targets:     origTargets,
		Holidays:    []string{" 2026-10-01 ", "", "2026-01-01", "2026-10-01"},
	}
	if err := v.normalize(); err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if strings.Join(intsToStrings(v.Workdays), ",") != "1,3,5" {
		t.Fatalf("workdays = %v", v.Workdays)
	}
	if v.Targets[PriorityUrgent] != (SLATarget{FirstMinutes: 60, ResolutionMinutes: 120}) {
		t.Fatalf("custom urgent target lost: %+v", v.Targets[PriorityUrgent])
	}
	if v.Targets[PriorityNormal] != def.Targets[PriorityNormal] {
		t.Fatalf("missing priority not filled with default: %+v", v.Targets[PriorityNormal])
	}
	if _, ok := v.Targets["bogus"]; ok {
		t.Fatal("unknown priority should be removed")
	}
	if _, ok := origTargets["bogus"]; !ok {
		t.Fatal("normalize must not mutate caller's target map")
	}
	if strings.Join(v.Holidays, ",") != "2026-01-01,2026-10-01" {
		t.Fatalf("holidays = %v", v.Holidays)
	}

	bad := []SLASetting{
		{Code: "BAD", Workdays: []int{1}, EndMinute: 60},
		{Label: strings.Repeat("x", 65), Workdays: []int{1}, EndMinute: 60},
		{Workdays: nil, EndMinute: 60},
		{Workdays: []int{1, 8}, EndMinute: 60},
		{Workdays: []int{1}, StartMinute: 60, EndMinute: 60},
		{Workdays: []int{1}, StartMinute: -1, EndMinute: 60},
		{Workdays: []int{1}, StartMinute: 0, EndMinute: 1441},
		{Workdays: []int{1}, EndMinute: 60, Holidays: []string{"1999-12-31"}},
		{Workdays: []int{1}, EndMinute: 60, Holidays: []string{"not-a-date"}},
		{Workdays: []int{1}, EndMinute: 60, Targets: map[string]SLATarget{PriorityUrgent: {FirstMinutes: 100, ResolutionMinutes: 50}}},
		{Workdays: []int{1}, EndMinute: 60, Targets: map[string]SLATarget{PriorityUrgent: {FirstMinutes: maxSLAMinutes + 1, ResolutionMinutes: maxSLAMinutes + 2}}},
	}
	tooManyHolidays := SLASetting{Workdays: []int{1}, EndMinute: 60}
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < maxSLAHolidays+1; i++ {
		tooManyHolidays.Holidays = append(tooManyHolidays.Holidays, base.AddDate(0, 0, i).Format(holidayLayout))
	}
	bad = append(bad, tooManyHolidays)
	for i := range bad {
		if err := bad[i].normalize(); err == nil {
			t.Errorf("invalid SLA %d normalized without error", i)
		}
	}

	row, err := encodeSLA(v)
	if err != nil {
		t.Fatalf("encodeSLA: %v", err)
	}
	if row.Workdays != "1,3,5" || row.Holidays != "2026-01-01,2026-10-01" {
		t.Fatalf("encoded row = %+v", row)
	}
	dec := decodeSLA(row)
	if dec.Code != v.Code || dec.Label != v.Label || strings.Join(intsToStrings(dec.Workdays), ",") != "1,3,5" ||
		dec.StartMinute != 540 || dec.EndMinute != 1080 ||
		dec.Targets[PriorityUrgent] != v.Targets[PriorityUrgent] ||
		strings.Join(dec.Holidays, ",") != "2026-01-01,2026-10-01" {
		t.Fatalf("decodeSLA mismatch: %+v", dec)
	}

	// 脏行：工作日/时间窗/targets 都非法时回落默认。
	dirty := decodeSLA(SLA{Code: "c", Workdays: "bad,9", StartMinute: 100, EndMinute: 100, Targets: "{bad", Holidays: "bad,2026-02-03"})
	if len(dirty.Workdays) != 7 || dirty.StartMinute != 0 || dirty.EndMinute != 1440 ||
		dirty.Targets[PriorityNormal] != def.Targets[PriorityNormal] ||
		strings.Join(dirty.Holidays, ",") != "2026-02-03" {
		t.Fatalf("decodeSLA dirty fallback = %+v", dirty)
	}
	partial := decodeSLA(SLA{Targets: `{"urgent":{"firstMinutes":10,"resolutionMinutes":20}}`})
	if partial.Targets[PriorityUrgent] != (SLATarget{10, 20}) {
		t.Fatalf("partial targets not decoded: %+v", partial.Targets)
	}
	if got := parseHolidays(" 2026-01-02 ,,bad,2026-01-02, 2025-12-31 "); strings.Join(got, ",") != "2025-12-31,2026-01-02" {
		t.Fatalf("parseHolidays = %#v", got)
	}
	if parseHolidays("  , ") != nil {
		t.Fatal("blank holidays should be nil")
	}
}

func intsToStrings(in []int) []string {
	out := make([]string, len(in))
	for i, v := range in {
		out[i] = string(rune('0' + v))
	}
	return out
}

func TestSLADuplicateDetection(t *testing.T) {
	if isSLADuplicateKeyErr(nil) {
		t.Fatal("nil should not be duplicate")
	}
	for _, msg := range []string{
		"Error 1062: Duplicate entry 'x' for key 'uk'",
		"duplicate key value violates unique constraint \"uk\"",
		"ERROR: sqlstate 23505",
	} {
		if !isSLADuplicateKeyErr(errors.New(msg)) {
			t.Errorf("expected duplicate detection for %q", msg)
		}
	}
	for _, msg := range []string{"connection refused", "no such table", "timeout"} {
		if isSLADuplicateKeyErr(errors.New(msg)) {
			t.Errorf("false positive duplicate for %q", msg)
		}
	}
	conflict := slaDupConflict(errors.New("dup"))
	if conflict.Status != 409 || conflict.Key != "ticket.sla_code_conflict" || conflict.Err == nil {
		t.Fatalf("slaDupConflict = %+v", conflict)
	}
}

func TestBusinessDueAndSLAHelpers(t *testing.T) {
	loc := time.UTC
	start := time.Date(2026, 1, 2, 10, 0, 0, 0, loc) // Friday
	if got := businessDue(start, 0, DefaultSLA(), loc); !got.Equal(start) {
		t.Fatalf("zero minutes should return start, got %v", got)
	}
	if got := businessDue(start, 90, DefaultSLA(), loc); !got.Equal(start.Add(90 * time.Minute)) {
		t.Fatalf("7x24 due = %v", got)
	}

	hours := SLASetting{
		Workdays:    []int{1, 2, 3, 4, 5},
		StartMinute: 9 * 60, EndMinute: 18 * 60,
	}
	fridayLate := time.Date(2026, 1, 2, 17, 30, 0, 0, loc)
	got := businessDue(fridayLate, 60, hours, loc)
	want := time.Date(2026, 1, 5, 9, 30, 0, 0, loc) // skip weekend
	if !got.Equal(want) {
		t.Fatalf("weekend skip due = %v, want %v", got, want)
	}
	if got := businessDue(time.Date(2026, 1, 5, 8, 0, 0, 0, loc), 30, hours, loc); !got.Equal(time.Date(2026, 1, 5, 9, 30, 0, 0, loc)) {
		t.Fatalf("before-open due = %v", got)
	}
	if got := businessDue(time.Date(2026, 1, 5, 18, 30, 0, 0, loc), 30, hours, loc); !got.Equal(time.Date(2026, 1, 6, 9, 30, 0, 0, loc)) {
		t.Fatalf("after-close due = %v", got)
	}
	holiday := hours
	holiday.Holidays = []string{"2026-01-05"}
	if got := businessDue(time.Date(2026, 1, 5, 10, 0, 0, 0, loc), 60, holiday, nil); !got.Equal(time.Date(2026, 1, 6, 10, 0, 0, 0, loc)) {
		t.Fatalf("holiday skip due = %v", got)
	}

	due := time.Date(2026, 1, 5, 12, 0, 0, 0, loc)
	paused := time.Date(2026, 1, 5, 10, 0, 0, 0, loc)
	now := time.Date(2026, 1, 5, 11, 0, 0, 0, loc)
	if resumeDueAt(nil, &paused, now) != nil {
		t.Fatal("nil due should stay nil")
	}
	if got := resumeDueAt(&due, nil, now); got == nil || !got.Equal(due) {
		t.Fatalf("no pause due = %v", got)
	}
	shifted := resumeDueAt(&due, &paused, now)
	if shifted == nil || !shifted.Equal(due.Add(time.Hour)) {
		t.Fatalf("shifted due = %v", shifted)
	}
	if resolutionBreached(nil, nil, now) {
		t.Fatal("nil due cannot breach")
	}
	if resolutionBreached(&due, nil, now) {
		t.Fatal("future due should not breach")
	}
	if !resolutionBreached(&due, nil, due.Add(time.Second)) {
		t.Fatal("past due should breach")
	}
	if resolutionBreached(&due, &paused, now) {
		t.Fatal("paused shift should move due out of breach")
	}
}

func TestTicketStatsHelpers(t *testing.T) {
	m := map[string]int64{}
	inc(m, "")
	if m["-"] != 1 {
		t.Fatalf("empty key should bucket to '-': %#v", m)
	}
	inc(m, "a")
	inc(m, "a")
	if m["a"] != 2 {
		t.Fatalf("inc = %#v", m)
	}

	items := topN(map[string]int64{"b": 2, "a": 2, "c": 5}, 2)
	if len(items) != 2 || items[0] != (NameValue{"c", 5}) || items[1] != (NameValue{"a", 2}) {
		t.Fatalf("topN = %#v", items)
	}
	if all := topN(map[string]int64{"b": 1, "a": 2}, 10); len(all) != 2 {
		t.Fatalf("topN n>len = %#v", all)
	}
	if got := avg(nil); got != 0 {
		t.Fatalf("avg(empty) = %d", got)
	}
	if got := avg([]int64{1, 2}); got != 1 {
		t.Fatalf("avg = %d", got)
	}
	if pick(nil, 0.5) != 0 {
		t.Fatal("pick empty should be 0")
	}
	sample := []int64{30, 10, 20}
	if got := pick(sample, 0.5); got != 20 {
		t.Fatalf("pick p50 = %d", got)
	}
	if got := pick(sample, 0.9); got != 30 {
		t.Fatalf("pick p90 = %d", got)
	}
	if got := pick(sample, 0); got != 10 {
		t.Fatalf("pick p0 = %d", got)
	}
	if sample[0] != 30 || sample[1] != 10 || sample[2] != 20 {
		t.Fatalf("pick mutated input: %v", sample)
	}
	if got := round1(1.25); got != 1.3 {
		t.Fatalf("round1(1.25) = %v", got)
	}
	if got := round1(2.34); got != 2.3 {
		t.Fatalf("round1(2.34) = %v", got)
	}

	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 1, 4, 0, 0, 0, 0, time.UTC)
	days := fillTicketDays(map[string]*DayPoint{
		"2026-01-02": {Date: "2026-01-02", Created: 2, Resolved: 1},
		"2025-12-31": {Date: "2025-12-31", Created: 1},
	}, from, to, time.UTC)
	if len(days) != 4 {
		t.Fatalf("fillTicketDays len = %d: %#v", len(days), days)
	}
	if days[0].Date != "2025-12-31" || days[1].Date != "2026-01-01" || days[1].Created != 0 ||
		days[2].Date != "2026-01-02" || days[2].Created != 2 || days[3].Date != "2026-01-03" {
		t.Fatalf("fillTicketDays = %#v", days)
	}
}

func TestAggregateTickets(t *testing.T) {
	loc := time.UTC
	now := time.Now().UTC()
	created := func(d time.Duration) time.Time { return now.Add(-d) }
	past := now.Add(-2 * time.Hour)
	future := now.Add(2 * time.Hour)
	rows := []ticketStatRow{
		{
			CreatedAt: created(48 * time.Hour), Status: StatusOpen, Priority: PriorityHigh,
			BizType: "order", AssigneeID: 1, AssigneeName: "Alice",
			FirstReplyAt: timePtr(now.Add(-47 * time.Hour)), DueAt: &past,
			ResolutionDueAt: &future, Rating: intPtr(5),
		},
		{
			CreatedAt: created(24 * time.Hour), Status: StatusResolved, Priority: PriorityHigh,
			BizType: "order", ResolvedAt: timePtr(now.Add(-1 * time.Hour)),
			DueAt: &past, ResolutionDueAt: &past, Rating: intPtr(1),
		},
		{
			CreatedAt: created(10 * time.Hour), Status: StatusPending, Priority: PriorityLow,
			BizType: "refund", AssigneeID: 2, AssigneeName: "Bob",
			FirstReplyAt: timePtr(now.Add(-9 * time.Hour)), DueAt: &past,
			ResolutionDueAt: &past,
		},
	}
	out := aggregateTickets(rows, loc, now.Add(-72*time.Hour), now.Add(time.Hour), DefaultSLA())
	if out.Total != 3 || out.Sampled || out.Open != 1 || out.Resolved != 1 || out.Pending != 1 ||
		out.Unassigned != 1 || out.Overdue != 0 {
		t.Fatalf("counts = %+v", out)
	}
	if out.FirstResponse.Responded != 2 || out.FirstResponse.NoResponse != 1 ||
		out.FirstResponse.AvgMinutes != 60 || out.FirstResponse.P50Minutes != 60 || out.FirstResponse.P90Minutes != 60 {
		t.Fatalf("first response = %+v", out.FirstResponse)
	}
	if out.Resolution.Resolved != 1 || out.Resolution.AvgMinutes != 23*60 ||
		out.Resolution.P50Minutes != 23*60 {
		t.Fatalf("resolution = %+v", out.Resolution)
	}
	if out.Satisfaction.Rated != 2 || out.Satisfaction.AvgScore != 3.0 || len(out.Satisfaction.ByScore) != 5 {
		t.Fatalf("satisfaction = %+v", out.Satisfaction)
	}
	if out.Satisfaction.ByScore[0] != (NameValue{"1", 1}) || out.Satisfaction.ByScore[4] != (NameValue{"5", 1}) {
		t.Fatalf("rating distribution = %#v", out.Satisfaction.ByScore)
	}
	if len(out.SlaByPrio) != 2 || out.SlaByPrio[0].Priority != PriorityHigh || out.SlaByPrio[1].Priority != PriorityLow {
		t.Fatalf("slaByPriority = %#v", out.SlaByPrio)
	}
	high := out.SlaByPrio[0]
	if high.Total != 2 || high.Breached != 1 || high.BreachRate != 50 ||
		high.ResolutionBreached != 1 || high.ResolutionBreachRate != 50 ||
		high.TargetMinutes != 480 || high.ResolutionTargetMinutes != 1440 {
		t.Fatalf("high SLA = %+v", high)
	}
	low := out.SlaByPrio[1]
	if low.Total != 1 || low.Breached != 0 || low.ResolutionBreached != 0 {
		t.Fatalf("low SLA = %+v", low)
	}
	if len(out.ByStatus) != 3 || out.ByStatus[0].Name != "open" || out.ByStatus[1].Name != "pending" || out.ByStatus[2].Name != "resolved" {
		t.Fatalf("byStatus = %#v", out.ByStatus)
	}
	if len(out.ByAssignee) != 3 || out.ByAssignee[0].Name != "-" || out.ByAssignee[1].Name != "Alice" || out.ByAssignee[2].Name != "Bob" {
		t.Fatalf("byAssignee = %#v", out.ByAssignee)
	}
	if len(out.ByBizType) != 2 || out.ByBizType[0] != (NameValue{"order", 2}) {
		t.Fatalf("byBizType = %#v", out.ByBizType)
	}
	if len(out.Days) == 0 {
		t.Fatal("days should not be empty")
	}

	empty := aggregateTickets(nil, loc, now.Add(-24*time.Hour), now, DefaultSLA())
	if empty.Total != 0 || empty.SlaByPrio == nil || len(empty.SlaByPrio) != 0 || len(empty.Satisfaction.ByScore) != 5 {
		t.Fatalf("empty aggregate = %+v", empty)
	}
}

func timePtr(t time.Time) *time.Time { return &t }

func TestTicketInboundHelpers(t *testing.T) {
	if got := trimQuoted("hello\n> quote\nworld\n-----Original Message-----\nold\n"); got != "hello\nworld" {
		t.Fatalf("trimQuoted = %q", got)
	}
	if got := trimQuoted("第一条\nOn Mon, X wrote:\nold\n"); got != "第一条" {
		t.Fatalf("trimQuoted en header = %q", got)
	}
	if got := trimQuoted("第一条\n在 2026年1月1日 写道：\nold\n"); got != "第一条" {
		t.Fatalf("trimQuoted zh header = %q", got)
	}

	if !looksAutoReply(mail.Header{"Auto-Submitted": []string{"auto-replied"}}, "hi") {
		t.Fatal("Auto-Submitted should be auto reply")
	}
	if looksAutoReply(mail.Header{"Auto-Submitted": []string{"no"}}, "hi") {
		t.Fatal("Auto-Submitted: no is not auto reply")
	}
	for _, v := range []string{"bulk", "junk", "list", "auto_reply"} {
		if !looksAutoReply(mail.Header{"Precedence": []string{v}}, "hi") {
			t.Errorf("Precedence %q should be auto reply", v)
		}
	}
	if !looksAutoReply(mail.Header{"X-Autoreply": []string{"yes"}}, "hi") {
		t.Fatal("X-Autoreply should be auto reply")
	}
	switch mime.QEncoding.Encode("utf-8", "自动回复：假期") {
	case "":
		t.Fatal("unexpected empty encoded subject")
	}
	if !looksAutoReply(mail.Header{}, "AUTO-REPLY: away") || !looksAutoReply(mail.Header{}, "自动答复：已收到") {
		t.Fatal("subject prefixes should be auto reply")
	}
	if looksAutoReply(mail.Header{}, "Normal question") {
		t.Fatal("normal subject flagged as auto reply")
	}

	ids := messageIDs("reply <a@example.com> and <b@example.com>")
	if strings.Join(ids, ",") != "<a@example.com>,<b@example.com>" {
		t.Fatalf("messageIDs = %#v", ids)
	}
	if got := firstMessageID(" <one@example.com> "); got != "<one@example.com>" {
		t.Fatalf("firstMessageID = %q", got)
	}
	if got := firstMessageID("  plain-id  "); got != "plain-id" {
		t.Fatalf("firstMessageID fallback = %q", got)
	}
	encoded := mime.QEncoding.Encode("utf-8", "工单标题")
	if got := decodeHeader(encoded); got != "工单标题" {
		t.Fatalf("decodeHeader = %q", got)
	}
	if got := decodeHeader("plain"); got != "plain" {
		t.Fatalf("decodeHeader plain = %q", got)
	}

	html := `<style>.x{color:red}</style><script>alert(1)</script><p>Hello &amp; <b>world</b></p><br>line2<br/>line3`
	clean := stripHTML(html)
	if strings.Contains(clean, "alert") || strings.Contains(clean, "color:red") ||
		!strings.Contains(clean, "Hello & world") || !strings.Contains(clean, "line2\nline3") {
		t.Fatalf("stripHTML = %q", clean)
	}
	if got := toUTF8([]byte("caf\xe9"), "iso-8859-1"); string(got) != "café" {
		t.Fatalf("toUTF8 latin1 = %q", string(got))
	}
	if got := toUTF8([]byte("abc"), "unknown-charset"); string(got) != "abc" {
		t.Fatalf("toUTF8 unknown = %q", string(got))
	}
	if got := toUTF8([]byte("你好"), "utf-8"); string(got) != "你好" {
		t.Fatalf("toUTF8 utf-8 = %q", string(got))
	}
	if got := firstLine("  第一行很长 " + strings.Repeat("字", 100) + "\nsecond"); len([]rune(got)) != 80 {
		t.Fatalf("firstLine truncation len = %d", len([]rune(got)))
	}
	if got := firstLine("single\nsecond"); got != "single" {
		t.Fatalf("firstLine = %q", got)
	}

	raw := "From: Alice <Alice@Example.com>\r\n" +
		"To: support@example.com\r\n" +
		"Subject: Need help\r\n" +
		"Message-ID: <msg-1@example.com>\r\n" +
		"Content-Type: text/plain; charset=utf-8\r\n" +
		"\r\n" +
		"Hello team,\r\n> old quote\r\nThanks"
	parsed, err := parseInboundEmail([]byte(raw))
	if err != nil {
		t.Fatalf("parseInboundEmail: %v", err)
	}
	if parsed.From != "alice@example.com" || parsed.FromName != "Alice" ||
		parsed.Subject != "Need help" || parsed.MessageID != "<msg-1@example.com>" ||
		parsed.Body != "Hello team,\r\nThanks" || parsed.AutoReply {
		t.Fatalf("parsed = %+v", parsed)
	}

	htmlMail := "From: bob@example.com\r\nSubject: HTML\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hi <b>Bob</b></p><script>bad()</script>"
	hm, err := parseInboundEmail([]byte(htmlMail))
	if err != nil {
		t.Fatalf("parse html mail: %v", err)
	}
	if !strings.Contains(hm.Body, "Hi Bob") || strings.Contains(hm.Body, "bad()") {
		t.Fatalf("html mail body = %q", hm.Body)
	}

	multipartMail := "From: carol@example.com\r\nSubject: Multi\r\n" +
		"Content-Type: multipart/alternative; boundary=abc\r\n\r\n" +
		"--abc\r\nContent-Type: text/html\r\n\r\n<p>HTML only</p>\r\n" +
		"--abc\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlain wins\r\n--abc--\r\n"
	mp, err := parseInboundEmail([]byte(multipartMail))
	if err != nil {
		t.Fatalf("parse multipart: %v", err)
	}
	if mp.Body != "Plain wins" {
		t.Fatalf("multipart body = %q", mp.Body)
	}

	autoMail := "From: carol@example.com\r\nSubject: Auto-Reply: away\r\n\r\nI am away"
	am, err := parseInboundEmail([]byte(autoMail))
	if err != nil {
		t.Fatalf("parse auto reply: %v", err)
	}
	if !am.AutoReply {
		t.Fatal("auto reply subject not flagged")
	}

	for _, bad := range []string{"", "not a mail", "Subject: no from\r\n\r\nbody", "From: a@b.com\r\nSubject: empty\r\n\r\n"} {
		if _, err := parseInboundEmail([]byte(bad)); err == nil {
			t.Errorf("parseInboundEmail(%q) should fail", bad)
		} else {
			requireErrorKey(t, err, "ticket.inbound_parse_failed")
		}
	}
}

func TestTicketAttachmentHelpers(t *testing.T) {
	origCount, origBytes := attachmentQuota()
	t.Cleanup(func() { SetAttachmentQuota(origCount, origBytes) })

	if c, b := attachmentQuota(); c <= 0 || b <= 0 {
		t.Fatalf("default quota unexpectedly empty: %d/%d", c, b)
	}
	SetAttachmentQuota(5, 10<<20)
	if c, b := attachmentQuota(); c != 5 || b != 10<<20 {
		t.Fatalf("quota override = %d/%d", c, b)
	}
	SetAttachmentQuota(0, -1)
	if c, b := attachmentQuota(); c != attachmentQuotaMaxCountDefault || b != attachmentQuotaMaxBytesDefault {
		t.Fatalf("non-positive quota should reset defaults: %d/%d", c, b)
	}

	SetAttachmentQuota(2, 2<<20)
	err := attachmentQuotaErr(2, 0, 1)
	requireErrorKey(t, err, "ticket.attachment_quota_count")
	if re := err.(*response.Error); re.Reason != AttachmentQuotaCountReason {
		t.Fatalf("reason = %q", re.Reason)
	}
	if err := attachmentQuotaErr(1, 1<<20, 1<<20); err != nil {
		t.Fatalf("exact byte limit should pass: %v", err)
	}
	err = attachmentQuotaErr(1, 1<<20, (1<<20)+1)
	requireErrorKey(t, err, "ticket.attachment_quota_bytes")
	if re := err.(*response.Error); re.Reason != AttachmentQuotaBytesReason {
		t.Fatalf("reason = %q", re.Reason)
	} else if len(re.Args) != 2 || re.Args[0] != "3" || re.Args[1] != "2" {
		t.Fatalf("quota args = %#v", re.Args)
	}
	SetAttachmentQuota(origCount, origBytes)

	ceil := attachmentCeilings{image: 8 << 20, doc: 20 << 20, text: 2 << 20}
	cases := []struct {
		mime, name, ext string
		max             int64
		ok              bool
	}{
		{"image/png", "", ".png", ceil.image, true},
		{"IMAGE/JPEG", "x.JPG", ".jpg", ceil.image, true},
		{"image/gif", "", ".gif", ceil.image, true},
		{"image/webp", "", ".webp", ceil.image, true},
		{"application/pdf", "a.pdf", ".pdf", ceil.doc, true},
		{"text/plain", "a.txt", ".txt", ceil.text, true},
		{"application/zip", "report.DOCX", ".docx", ceil.doc, true},
		{"application/zip", "sheet.xlsx", ".xlsx", ceil.doc, true},
		{"application/zip", "slides.PPTX", ".pptx", ceil.doc, true},
		{"application/zip", "archive.rar", ".zip", ceil.doc, true},
		{"text/html", "a.html", "", 0, false},
	}
	for _, c := range cases {
		rule, ok := attachmentRuleFor(ceil, c.mime, c.name)
		if ok != c.ok || (ok && (rule.ext != c.ext || rule.max != c.max)) {
			t.Errorf("attachmentRuleFor(%q,%q) = %+v,%v; want ext=%q max=%d ok=%v", c.mime, c.name, rule, ok, c.ext, c.max, c.ok)
		}
	}
	if attachmentSizeOK(attachmentRule{max: 10}, 0) || attachmentSizeOK(attachmentRule{max: 10}, -1) ||
		!attachmentSizeOK(attachmentRule{max: 10}, 10) || attachmentSizeOK(attachmentRule{max: 10}, 11) {
		t.Fatal("attachmentSizeOK boundaries wrong")
	}
	if got := attachmentAccept(); got != "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,.zip,.docx,.xlsx,.pptx" {
		t.Fatalf("attachmentAccept = %q", got)
	}
	for in, want := range map[string]string{
		`C:\foo\bar.txt`:         "bar.txt",
		"/a/b/../../evil.txt":    "evil.txt",
		"bad\x00name\n.txt":      "badname.txt",
		"   ":                    "file",
		".":                      "file",
		"..":                     "file",
		strings.Repeat("a", 130): strings.Repeat("a", 120),
		"  普通 文件.json  ":         "普通 文件.json",
	} {
		if got := safeFilename(in); got != want {
			t.Errorf("safeFilename(%q) = %q, want %q", in, got, want)
		}
	}

	c := attachmentCeilingsFor(context.TODO())
	if c.image != attachmentImageBytes || c.doc != maxUploadBytes || c.text != attachmentTextBytes ||
		c.maxBody != max(attachmentTextBytes, max(c.image, c.doc)) {
		t.Fatalf("default ceilings = %+v", c)
	}
}

func TestTicketTicketAfterFindAndNotifyHelpers(t *testing.T) {
	tk := Ticket{Tags: ",vip,refund,", CustomValuesRaw: `{"tier":"vip"}`}
	if err := tk.AfterFind(nil); err != nil {
		t.Fatalf("AfterFind: %v", err)
	}
	if strings.Join(tk.TagList, ",") != "vip,refund" || tk.CustomValues["tier"] != "vip" {
		t.Fatalf("AfterFind = %+v", tk)
	}

	if got := reporterEmailOf(nil); got != "" {
		t.Fatalf("nil ticket email = %q", got)
	}
	if got := reporterEmailOf(&Ticket{ReporterEmail: "  a@example.com "}); got != "a@example.com" {
		t.Fatalf("explicit email = %q", got)
	}
	if got := reporterEmailOf(&Ticket{ReporterID: "b@example.com"}); got != "b@example.com" {
		t.Fatalf("fallback email = %q", got)
	}
	if got := reporterEmailOf(&Ticket{ReporterID: "user-1"}); got != "" {
		t.Fatalf("non-email reporter id = %q", got)
	}

	for _, c := range []struct {
		lang, kind, title, body string
	}{
		{"zh-CN", EmailCreated, "工单已受理：", "会尽快处理"},
		{"zh-CN", EmailReplied, "工单有新回复：", "回复 body"},
		{"zh-CN", EmailResolved, "工单已解决：", "重新打开"},
		{"zh-CN", EmailClosed, "工单已关闭：", "重新提交"},
		{"en-US", EmailCreated, "Ticket received:", "soon"},
		{"en-US", EmailReplied, "New reply on ticket", "回复 body"},
		{"en-US", EmailResolved, "Ticket resolved:", "reopen"},
		{"en-US", EmailClosed, "Ticket closed:", "submit a new ticket"},
	} {
		title, body := composeReporterMail(c.lang, c.kind, "TK1", "回复 body")
		if !strings.Contains(title, c.title) || !strings.Contains(body, c.body) ||
			!strings.Contains(title, "TK1") || !strings.Contains(body, "回复 body") {
			t.Errorf("composeReporterMail(%s,%s) = %q / %q", c.lang, c.kind, title, body)
		}
	}
	zhTitle, zhBody := composeReporterMail("zh-CN", "unknown", "TK2", "")
	if strings.Contains(zhTitle, "TK2") == false || !strings.Contains(zhBody, "工单 TK2") {
		t.Fatalf("empty preview zh mail = %q / %q", zhTitle, zhBody)
	}

	a, b := linkPairIDs(9, 3)
	if a != 3 || b != 9 {
		t.Fatalf("linkPairIDs = %d,%d", a, b)
	}
	a, b = linkPairIDs(3, 9)
	if a != 3 || b != 9 {
		t.Fatalf("linkPairIDs ordered = %d,%d", a, b)
	}
}
