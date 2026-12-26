package crm

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

func requireCRMErrorKey(t *testing.T, err error, key string) {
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

func crmStrPtr(s string) *string { return &s }

func TestCRMNormalizeISOCountry(t *testing.T) {
	for in, want := range map[string]string{
		"":     "",
		"  ":   "",
		"cn":   "CN",
		" Us ": "US",
		"jp":   "JP",
	} {
		got, ok := normalizeISOCountry(in)
		if !ok || got != want {
			t.Errorf("normalizeISOCountry(%q) = %q,%v; want %q,true", in, got, ok, want)
		}
	}
	for _, in := range []string{"USA", "C", "C1", "中国", "U S"} {
		if got, ok := normalizeISOCountry(in); ok || got != "" {
			t.Errorf("normalizeISOCountry(%q) = %q,%v; want empty,false", in, got, ok)
		}
	}
}

func TestCRMTagsAndCustomerAfterFind(t *testing.T) {
	got, err := normalizeTags([]string{" vip ", "", "VIP-2", "vip", "  "})
	if err != nil {
		t.Fatalf("normalizeTags: %v", err)
	}
	if strings.Join(got, "|") != "vip|VIP-2" {
		t.Fatalf("normalizeTags = %#v", got)
	}
	if _, err := normalizeTags([]string{"a,b"}); err != nil {
		requireCRMErrorKey(t, err, "crm.tag_invalid")
	}
	if _, err := normalizeTags([]string{strings.Repeat("字", maxTagRunes+1)}); err != nil {
		requireCRMErrorKey(t, err, "crm.tag_invalid")
	}
	many := make([]string, 0, maxTags+1)
	for i := 0; i < maxTags+1; i++ {
		many = append(many, "t"+string(rune('a'+i)))
	}
	if _, err := normalizeTags(many); err != nil {
		requireCRMErrorKey(t, err, "crm.tag_invalid")
	}
	if canonicalTags(nil) != "" || canonicalTags([]string{"vip", "ka"}) != ",vip,ka," {
		t.Fatalf("canonicalTags wrong")
	}
	if parts := splitTags(" ,a,, b ,"); strings.Join(parts, "|") != "a|b" {
		t.Fatalf("splitTags = %#v", parts)
	}

	c := Customer{Tags: ",vip,ka,", CustomValuesRaw: `{"tier":"vip","score":2.5}`}
	if err := c.AfterFind(nil); err != nil {
		t.Fatalf("AfterFind: %v", err)
	}
	if strings.Join(c.TagList, "|") != "vip|ka" || c.CustomValues["tier"] != "vip" || c.CustomValues["score"] != 2.5 {
		t.Fatalf("AfterFind = %+v", c)
	}
}

func TestCRMFieldNormalizeAndValues(t *testing.T) {
	f := Field{Code: " customer_tier ", Label: " 客户等级 ", Type: "", Sort: -2}
	if err := f.normalize(); err != nil {
		t.Fatalf("normalize text field: %v", err)
	}
	if f.Code != "customer_tier" || f.Label != "客户等级" || f.Type != FieldTypeText || f.Sort != 0 || f.Options != "" {
		t.Fatalf("normalized text field = %+v", f)
	}

	sel := Field{Code: "tier", Label: "等级", Type: FieldTypeSelect, OptionList: []string{" vip ", "", "vip", "normal"}}
	if err := sel.normalize(); err != nil {
		t.Fatalf("normalize select: %v", err)
	}
	if sel.Options != "vip,normal" || strings.Join(sel.OptionList, "|") != "vip|normal" {
		t.Fatalf("select options = %q / %#v", sel.Options, sel.OptionList)
	}
	readBack := Field{Options: sel.Options}
	if err := readBack.AfterFind(nil); err != nil || strings.Join(readBack.OptionList, "|") != "vip|normal" {
		t.Fatalf("AfterFind = %#v, %v", readBack.OptionList, err)
	}

	bad := []Field{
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
	tooMany := Field{Code: "ok", Label: "x", Type: FieldTypeSelect}
	for i := 0; i < maxFieldOptionCount+1; i++ {
		tooMany.OptionList = append(tooMany.OptionList, "opt"+string(rune('A'+i%26))+string(rune('0'+i/26)))
	}
	bad = append(bad, tooMany)
	for i := range bad {
		if err := bad[i].normalize(); err == nil {
			t.Errorf("invalid field %d normalized without error", i)
		}
	}

	text := Field{Type: FieldTypeText}
	if v, err := text.ValidateValue("  hello  "); err != nil || v != "hello" {
		t.Fatalf("text = %#v, %v", v, err)
	}
	if v, err := text.ValidateValue("   "); err != nil || v != nil {
		t.Fatalf("blank text = %#v, %v", v, err)
	}
	if _, err := text.ValidateValue(123); err != nil {
		requireCRMErrorKey(t, err, "crm.field_value_invalid")
	}
	if _, err := text.ValidateValue(strings.Repeat("字", maxFieldTextRunes+1)); err != nil {
		requireCRMErrorKey(t, err, "crm.field_value_invalid")
	}

	num := Field{Type: FieldTypeNumber}
	for raw, want := range map[any]float64{
		float64(1.5): 1.5, float32(2.5): 2.5, int(3): 3, int32(4): 4, int64(5): 5,
		json.Number("6.25"): 6.25, " 7.5 ": 7.5,
	} {
		got, err := num.ValidateValue(raw)
		if err != nil || got != want {
			t.Errorf("number %#v = %#v, %v; want %v", raw, got, err, want)
		}
	}
	if v, err := num.ValidateValue("  "); err != nil || v != nil {
		t.Fatalf("blank number = %#v, %v", v, err)
	}
	for _, raw := range []any{"NaN", "Inf", "-Inf", "1e13", "-1000000000001", "1 2", "abc", true, json.Number("bad")} {
		if _, err := num.ValidateValue(raw); err == nil {
			t.Errorf("number %#v should be rejected", raw)
		} else {
			requireCRMErrorKey(t, err, "crm.field_value_invalid")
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
		} else {
			requireCRMErrorKey(t, err, "crm.field_value_invalid")
		}
	}

	date := Field{Type: FieldTypeDate}
	if v, err := date.ValidateValue(" 2026-01-02 "); err != nil || v != "2026-01-02" {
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
	if v, err := boolean.ValidateValue("  "); err != nil || v != nil {
		t.Fatalf("blank bool = %#v, %v", v, err)
	}
	for _, raw := range []any{"1", "yes", "on", 1} {
		if _, err := boolean.ValidateValue(raw); err == nil {
			t.Errorf("bool %#v should be rejected", raw)
		}
	}
	unknown := Field{Type: "bogus"}
	if _, err := unknown.ValidateValue("x"); err != nil {
		requireCRMErrorKey(t, err, "crm.field_type_invalid")
	}
}

func TestCRMCustomValues(t *testing.T) {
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
		t.Fatalf("values = %#v", out)
	}
	if _, ok := out["off"]; ok {
		t.Fatal("disabled field should be omitted")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{"tier": "vip", "unknown": 1}); err != nil {
		requireCRMErrorKey(t, err, "crm.field_code_invalid")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{"tier": "vip", "off": "x"}); err != nil {
		requireCRMErrorKey(t, err, "crm.field_code_invalid")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{}); err != nil {
		requireCRMErrorKey(t, err, "crm.field_required")
	}
	if _, err := ValidateCustomValues(defs, map[string]any{"tier": "bad"}); err != nil {
		requireCRMErrorKey(t, err, "crm.field_value_invalid")
	}
	empty, err := ValidateCustomValues([]Field{{Code: "x", Type: FieldTypeText, Enabled: true}}, nil)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty values = %#v, %v", empty, err)
	}

	if raw, err := EncodeCustomValues(nil); err != nil || raw != "{}" {
		t.Fatalf("encode empty = %q, %v", raw, err)
	}
	raw, err := EncodeCustomValues(map[string]any{"tier": "vip", "score": 2.5})
	if err != nil || raw != `{"score":2.5,"tier":"vip"}` {
		t.Fatalf("encode = %q, %v", raw, err)
	}
	if _, err := EncodeCustomValues(map[string]any{"bad": func() {}}); err != nil {
		requireCRMErrorKey(t, err, "crm.field_value_invalid")
	}
	for _, bad := range []string{"", "  ", "null", "{bad", "[1,2]", "42"} {
		if got := DecodeCustomValues(bad); got == nil || len(got) != 0 {
			t.Errorf("DecodeCustomValues(%q) = %#v; want empty non-nil map", bad, got)
		}
	}
	got := DecodeCustomValues(`{"a":1,"b":"x"}`)
	if got["a"] != float64(1) || got["b"] != "x" {
		t.Fatalf("DecodeCustomValues = %#v", got)
	}
}

func TestCRMCustomerInputNormalize(t *testing.T) {
	person := CustomerInput{
		Name: "  张三  ", Code: " C001 ", Level: " a ", Type: " PERSON ",
		Country: " cn ", Nationality: " us ", IdType: " PASSPORT ", IdNo: " E123456 ",
		TaxNo: "should-clear", Industry: "clear", Address: "clear",
		ExternalSource: " hotel ", ExternalNo: " M001 ", Status: "",
		Phone: " 138 ", Email: " a@b.c ", Remark: " hi ",
	}
	if err := person.normalize(); err != nil {
		t.Fatalf("normalize person: %v", err)
	}
	if person.Name != "张三" || person.Code != "C001" || person.Level != "A" || person.Type != TypePerson ||
		person.Country != "CN" || person.Nationality != "US" || person.IdType != IdTypePassport ||
		person.IdNo != "E123456" || person.TaxNo != "" || person.Industry != "" || person.Address != "" ||
		person.ExternalSource != "hotel" || person.ExternalNo != "M001" || person.Status != StatusActive ||
		person.Phone != "138" || person.Email != "a@b.c" || person.Remark != "hi" {
		t.Fatalf("normalized person = %+v", person)
	}

	masked := CustomerInput{Name: "李四", Type: TypePerson, IdType: IdTypeIDCard, IdNo: "110105********002X"}
	if err := masked.normalize(); err != nil {
		t.Fatalf("masked id normalize: %v", err)
	}
	if masked.IdNo != "110105********002X" {
		t.Fatalf("masked id changed: %q", masked.IdNo)
	}

	company := CustomerInput{
		Name: "  示例公司 ", Type: " Company ", Country: "jp",
		Nationality: "us", IdType: IdTypePassport, IdNo: "E1",
		TaxNo: " 9133abc ", Industry: " 软件 ", Address: " 杭州 ",
	}
	if err := company.normalize(); err != nil {
		t.Fatalf("normalize company: %v", err)
	}
	if company.Type != TypeCompany || company.Country != "JP" || company.Nationality != "" ||
		company.IdType != "" || company.IdNo != "" || company.TaxNo != "9133ABC" ||
		company.Industry != "软件" || company.Address != "杭州" || company.Status != StatusActive {
		t.Fatalf("normalized company = %+v", company)
	}

	badCases := []struct {
		name string
		in   CustomerInput
		key  string
	}{
		{"missing name", CustomerInput{Name: "  "}, "crm.name_required"},
		{"bad type", CustomerInput{Name: "x", Type: "vip"}, "crm.type_invalid"},
		{"bad country", CustomerInput{Name: "x", Country: "CHN"}, "crm.country_invalid"},
		{"bad nationality", CustomerInput{Name: "x", Nationality: "USA"}, "crm.nationality_invalid"},
		{"bad id type", CustomerInput{Name: "x", IdType: "visa"}, "crm.id_type_invalid"},
		{"id type without no", CustomerInput{Name: "x", IdType: IdTypePassport}, "crm.id_pair_invalid"},
		{"id no without type", CustomerInput{Name: "x", IdNo: "E123"}, "crm.id_pair_invalid"},
		{"bad id card", CustomerInput{Name: "x", IdType: IdTypeIDCard, IdNo: "12345"}, "crm.id_no_invalid"},
		{"source without no", CustomerInput{Name: "x", ExternalSource: "hotel"}, "crm.external_invalid"},
		{"no without source", CustomerInput{Name: "x", ExternalNo: "M1"}, "crm.external_invalid"},
		{"unknown source", CustomerInput{Name: "x", ExternalSource: "erp", ExternalNo: "E1"}, "crm.external_invalid"},
		{"bad status", CustomerInput{Name: "x", Status: "deleted"}, "crm.status_invalid"},
	}
	for _, c := range badCases {
		in := c.in
		if err := in.normalize(); err != nil {
			requireCRMErrorKey(t, err, c.key)
		} else {
			t.Errorf("%s: expected error %q, got nil", c.name, c.key)
		}
	}

	if got := truncate("中文abc", 2); got != "中文" {
		t.Fatalf("truncate runes = %q", got)
	}
	if got := truncate("abc", 10); got != "abc" {
		t.Fatalf("truncate short = %q", got)
	}
	if got := customerCode(idgen.ID(36)); got != "C-10" {
		t.Fatalf("customerCode(36) = %q", got)
	}
}

func TestCRMMergeHelpers(t *testing.T) {
	target := Customer{
		Type: TypePerson, Name: "主", Level: "A", Phone: "111", Country: "CN",
		ExternalSource: crmStrPtr("hotel"), ExternalNo: crmStrPtr("OLD"),
		CustomValues: map[string]any{"tier": "vip", "old": "keep"},
	}
	source := Customer{
		Type: TypePerson, Name: "从", Level: "B", Phone: "222", Owner: "alice",
		Email: "a@example.com", Remark: "备注", Country: "US", Nationality: "US",
		IdType: IdTypePassport, IdNo: "E1", TaxNo: "SHOULD-NOT-FILL",
		ExternalSource: crmStrPtr("mall"), ExternalNo: crmStrPtr("NEW"),
		CustomValues: map[string]any{"tier": "normal", "score": float64(3), "a_extra": true},
	}
	fills := mergeFills(&target, &source)
	if _, ok := fills["level"]; ok {
		t.Errorf("non-empty target field overwritten: %#v", fills)
	}
	if _, ok := fills["phone"]; ok {
		t.Errorf("non-empty target phone overwritten: %#v", fills)
	}
	for col, want := range map[string]string{
		"owner": "alice", "email": "a@example.com", "remark": "备注",
		"nationality": "US", "id_type": IdTypePassport, "id_no": "E1",
	} {
		if fills[col] != want {
			t.Errorf("fill %s = %#v, want %q (all=%#v)", col, fills[col], want, fills)
		}
	}
	if _, ok := fills["country"]; ok {
		t.Errorf("non-empty target country should be kept: %#v", fills)
	}
	if _, ok := fills["tax_no"]; ok {
		t.Errorf("company field should not fill person target: %#v", fills)
	}
	if _, ok := fills["external_source"]; ok {
		t.Errorf("existing external anchor should be kept: %#v", fills)
	}

	// 不同类型不互填类型化身份字段；主客户外部锚点为空的空则整体迁移。
	companyTarget := Customer{Type: TypeCompany, Name: "公司", CustomValues: map[string]any{}}
	personSource := Customer{Type: TypePerson, Name: "人", IdNo: "E1", IdType: IdTypePassport, TaxNo: "TAX", ExternalSource: crmStrPtr("order")}
	fills = mergeFills(&companyTarget, &personSource)
	if _, ok := fills["id_no"]; ok {
		t.Errorf("cross-type id_no filled: %#v", fills)
	}
	if _, ok := fills["id_type"]; ok {
		t.Errorf("cross-type id_type filled: %#v", fills)
	}
	if _, ok := fills["tax_no"]; ok {
		t.Errorf("company tax_no should not come from person source: %#v", fills)
	}
	if fills["external_source"] != "order" {
		t.Errorf("external_source = %#v", fills["external_source"])
	}
	if _, ok := fills["external_no"]; ok {
		t.Errorf("nil external_no should not be filled: %#v", fills)
	}

	merged, added := mergeCustomValues(&target, &source)
	if merged["tier"] != "vip" || merged["old"] != "keep" || merged["score"] != float64(3) ||
		merged["a_extra"] != true || len(merged) != 4 {
		t.Fatalf("merged custom = %#v", merged)
	}
	if strings.Join(added, "|") != "a_extra|score" {
		t.Fatalf("added custom codes = %#v", added)
	}
	if target.CustomValues["tier"] != "vip" {
		t.Fatal("mergeCustomValues mutated target map")
	}
}

func TestCRMFormatAliasesActivityAndOpportunity(t *testing.T) {
	if got := formatCustomValue("vip"); got != "vip" {
		t.Fatalf("format string = %q", got)
	}
	if got := formatCustomValue(2.5); got != "2.5" {
		t.Fatalf("format float = %q", got)
	}
	if got := formatCustomValue(true); got != "true" {
		t.Fatalf("format bool = %q", got)
	}

	for raw, want := range map[string]string{
		"": "person", " PERSON ": "person", "个人": "person", "自然人": "person",
		"company": "company", " corp ": "company", "企业": "company", "单位": "company",
	} {
		got, err := parseTypeAlias(raw, TypePerson, customerTypeAliases, "crm.type_invalid")
		if err != nil || got != want {
			t.Errorf("parseTypeAlias(%q) = %q,%v; want %q", raw, got, err, want)
		}
	}
	if _, err := parseTypeAlias("person", TypePerson, customerTypeAliases, "crm.type_invalid"); err != nil {
		t.Fatalf("empty default path failed: %v", err)
	}
	if got, err := parseTypeAlias(" 护照 ", "", idTypeAliases, "crm.id_type_invalid"); err != nil || got != IdTypePassport {
		t.Fatalf("Chinese id alias = %q,%v", got, err)
	}
	if _, err := parseTypeAlias("visa", "", idTypeAliases, "crm.id_type_invalid"); err != nil {
		requireCRMErrorKey(t, err, "crm.id_type_invalid")
	}

	act := ActivityInput{CustomerID: idgen.ID(1), Kind: "  ", Content: "  回访  ", NextAt: " 2026-01-02 "}
	if err := act.normalize(); err != nil {
		t.Fatalf("normalize activity: %v", err)
	}
	if act.Kind != KindNote || act.Content != "回访" || act.NextAt != "2026-01-02" {
		t.Fatalf("normalized activity = %+v", act)
	}
	if err := (&ActivityInput{CustomerID: 1, Kind: "fax", Content: "x"}).normalize(); err != nil {
		requireCRMErrorKey(t, err, "crm.activity_kind_invalid")
	}
	if err := (&ActivityInput{CustomerID: 1, Content: " "}).normalize(); err != nil {
		requireCRMErrorKey(t, err, "crm.activity_content_required")
	}
	if err := (&ActivityInput{CustomerID: 1, Content: "x", NextAt: "2026/01/02"}).normalize(); err != nil {
		requireCRMErrorKey(t, err, "crm.date_invalid")
	}
	if err := (&ActivityInput{CustomerID: 1, Kind: KindCall, Content: "x"}).normalize(); err != nil {
		t.Fatalf("valid call activity: %v", err)
	}

	opp := OpportunityInput{CustomerID: 1, Title: "  商机  ", Stage: "", AmountMinor: 100, Currency: "usd"}
	if err := opp.normalize(); err != nil {
		t.Fatalf("normalize opportunity: %v", err)
	}
	if opp.Title != "商机" || opp.Stage != StageLead || opp.AmountMinor != 100 || opp.Currency != "USD" {
		t.Fatalf("normalized opportunity = %+v", opp)
	}
	opp2 := OpportunityInput{CustomerID: 1, Title: "x", Currency: ""}
	if err := opp2.normalize(); err != nil || opp2.Currency != "CNY" || opp2.Stage != StageLead {
		t.Fatalf("defaults = %+v, %v", opp2, err)
	}
	if err := (&OpportunityInput{CustomerID: 1, Title: " "}).normalize(); err != nil {
		requireCRMErrorKey(t, err, "crm.title_required")
	}
	if err := (&OpportunityInput{CustomerID: 1, Title: "x", Stage: "closed"}).normalize(); err != nil {
		requireCRMErrorKey(t, err, "crm.stage_invalid")
	}
	if err := (&OpportunityInput{CustomerID: 1, Title: "x", AmountMinor: -1}).normalize(); err != nil {
		requireCRMErrorKey(t, err, "crm.amount_invalid")
	}

	for _, c := range []struct {
		q    OpportunityQuery
		want string
	}{
		{OpportunityQuery{}, "id DESC"},
		{OpportunityQuery{Sort: "unknown", Desc: true}, "id DESC"},
		{OpportunityQuery{Sort: "title;drop table", Desc: true}, "id DESC"},
		{OpportunityQuery{Sort: "title", Desc: true}, "title DESC, id DESC"},
		{OpportunityQuery{Sort: "amount_minor", Desc: false}, "amount_minor ASC, id DESC"},
		{OpportunityQuery{Sort: "owner", Desc: false}, "owner ASC, id DESC"},
		{OpportunityQuery{Sort: "created_at", Desc: true}, "created_at DESC, id DESC"},
	} {
		if got := c.q.orderOf(); got != c.want {
			t.Errorf("orderOf(%+v) = %q, want %q", c.q, got, c.want)
		}
	}
	for _, st := range []string{StageWon, StageLost} {
		if !isFinalStage(st) {
			t.Errorf("isFinalStage(%q) = false", st)
		}
	}
	for _, st := range []string{StageLead, StageQualified, StageProposal, StageNegotiate, ""} {
		if isFinalStage(st) {
			t.Errorf("isFinalStage(%q) = true", st)
		}
	}
}
