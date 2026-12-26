package scim

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

const patchOpSchema = "urn:ietf:params:scim:api:messages:2.0:PatchOp"

func requireSCIMProtocolError(t *testing.T, err error, kind string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected SCIM protocol error kind %q, got nil", kind)
	}
	var pe *protocolError
	if !errors.As(err, &pe) {
		t.Fatalf("expected *protocolError, got %T: %v", err, err)
	}
	if pe.kind != kind {
		t.Fatalf("expected error kind %q, got %q (%s)", kind, pe.kind, pe.detail)
	}
}

func decodePatch(t *testing.T, raw string) patchRequest {
	t.Helper()
	var p patchRequest
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		t.Fatalf("decode patch %s: %v", raw, err)
	}
	return p
}

func TestSCIMDupKeyAndTokenHelpers(t *testing.T) {
	dupErrors := []string{
		"Error 1062 (23000): Duplicate entry 'alice' for key 'uk_username'",
		"ERROR: duplicate key value violates unique constraint \"plg_scim_group_pkey\" (SQLSTATE 23505)",
		"sqlstate 23505",
	}
	for _, msg := range dupErrors {
		if !dupKey(errors.New(msg)) {
			t.Errorf("dupKey(%q) = false, want true", msg)
		}
	}
	for _, msg := range []string{"connection refused", "timeout", ""} {
		if dupKey(errors.New(msg)) {
			t.Errorf("dupKey(%q) = true, want false", msg)
		}
	}
	if dupKey(nil) {
		t.Fatal("dupKey(nil) should be false")
	}

	h1 := hashToken("nxscim_secret")
	if len(h1) != 64 || h1 != hashToken("nxscim_secret") || h1 == hashToken("nxscim_other") {
		t.Fatalf("hashToken not deterministic: %q", h1)
	}
	tok, err := newToken()
	if err != nil || !strings.HasPrefix(tok, "nxscim_") || len(tok) != len("nxscim_")+64 {
		t.Fatalf("newToken = %q, %v", tok, err)
	}
	tok2, err := newToken()
	if err != nil || tok2 == tok {
		t.Fatalf("second newToken = %q, %v", tok2, err)
	}
	if hashToken(tok) == hashToken(tok2) {
		t.Fatal("different tokens should not collide")
	}
}

func TestSCIMEqualityFilter(t *testing.T) {
	allowed := map[string]string{"username": "username", "externalid": "external_id", "active": "status"}
	column, value, err := parseEquality(`userName eq "alice"`, allowed)
	if err != nil || column != "username" || value != "alice" {
		t.Fatalf("parseEquality basic = %q,%q,%v", column, value, err)
	}
	// 属性名与操作符大小写不敏感，JSON 字符串里的转义按 JSON 规则解码。
	column, value, err = parseEquality(` USERNAME EQ "a\"b\\c" `, allowed)
	if err != nil || column != "username" || value != `a"b\c` {
		t.Fatalf("parseEquality escaped = %q,%q,%v", column, value, err)
	}
	if column, value, err := parseEquality(`externalId eq "ext-1"`, allowed); err != nil || column != "external_id" || value != "ext-1" {
		t.Fatalf("parseEquality externalId = %q,%q,%v", column, value, err)
	}

	bad := []string{
		``,
		`userName eq alice`,                  // 值必须是 JSON 字符串
		`userName sw "a"`,                    // 只支持 eq
		`userName eq "a" and active eq true`, // 不支持组合条件
		`userName eq "a` + "\n" + `"`,        // 控制字符不允许
		`user_name eq "a"`,                   // 属性名格式不合法
		`department eq "eng"`,                // 属性不在白名单
		`userName eq "unterminated`,
	}
	for _, raw := range bad {
		if _, _, err := parseEquality(raw, allowed); err != nil {
			requireSCIMProtocolError(t, err, "invalidFilter")
		} else {
			t.Errorf("parseEquality(%q) unexpectedly succeeded", raw)
		}
	}
}

func TestSCIMValidatePatch(t *testing.T) {
	valid := `{"schemas":["` + patchOpSchema + `"],"Operations":[
		{"op":"replace","path":"displayName","value":"X"},
		{"op":"ADD","value":{"userName":"bob"}},
		{"op":"remove","path":"externalId"}
	]}`
	p := decodePatch(t, valid)
	if err := validatePatch(p); err != nil {
		t.Fatalf("valid patch rejected: %v", err)
	}

	bad := []struct {
		raw  string
		kind string
	}{
		{`{"Operations":[{"op":"replace","path":"displayName","value":"X"}]}`, "invalidSyntax"},
		{`{"schemas":["urn:wrong"],"Operations":[{"op":"replace","path":"displayName","value":"X"}]}`, "invalidSyntax"},
		{`{"schemas":["` + patchOpSchema + `","` + patchOpSchema + `"],"Operations":[{"op":"replace","path":"displayName","value":"X"}]}`, "invalidSyntax"},
		{`{"schemas":["` + patchOpSchema + `"],"Operations":[]}`, "invalidSyntax"},
		{`{"schemas":["` + patchOpSchema + `"],"Operations":[{"op":"add","path":"displayName"}]}`, "invalidValue"},
		{`{"schemas":["` + patchOpSchema + `"],"Operations":[{"op":"replace","path":"displayName"}]}`, "invalidValue"},
		{`{"schemas":["` + patchOpSchema + `"],"Operations":[{"op":"remove","path":"  "}]}`, "noTarget"},
		{`{"schemas":["` + patchOpSchema + `"],"Operations":[{"op":"move","path":"displayName","value":"X"}]}`, "invalidSyntax"},
	}
	for _, c := range bad {
		p := decodePatch(t, c.raw)
		if err := validatePatch(p); err != nil {
			requireSCIMProtocolError(t, err, c.kind)
		} else {
			t.Errorf("validatePatch(%s) unexpectedly succeeded", c.raw)
		}
	}

	// 自定义 UnmarshalJSON 拒绝未知字段。
	var p2 patchRequest
	if err := json.Unmarshal([]byte(`{"schemas":[],"Operations":[],"unknown":1}`), &p2); err == nil {
		t.Fatal("patch with unknown field should be rejected")
	}
}

func TestSCIMUserAttributesAndPatch(t *testing.T) {
	in := &userResource{}
	if err := userAttribute(in, "replace", `URN:IETF:PARAMS:SCIM:SCHEMAS:CORE:2.0:USER:userName`, "alice"); err != nil || in.UserName != "alice" {
		t.Fatalf("replace userName with schema prefix = %q, %v", in.UserName, err)
	}
	if err := userAttribute(in, "replace", "displayName", "Alice"); err != nil || in.DisplayName != "Alice" {
		t.Fatalf("replace displayName = %q, %v", in.DisplayName, err)
	}
	if err := userAttribute(in, "add", "externalId", "ext-1"); err != nil || in.ExternalID != "ext-1" {
		t.Fatalf("add externalId = %q, %v", in.ExternalID, err)
	}
	if err := userAttribute(in, "replace", "active", false); err != nil || in.Active == nil || *in.Active {
		t.Fatalf("replace active = %v, %v", in.Active, err)
	}
	if err := userAttribute(in, "remove", "externalId", nil); err != nil || in.ExternalID != "" {
		t.Fatalf("remove externalId = %q, %v", in.ExternalID, err)
	}

	bad := []struct {
		op, path string
		value    any
		kind     string
	}{
		{"replace", "userName", 123, "invalidValue"},
		{"replace", "active", "true", "invalidValue"},
		{"remove", "userName", nil, "mutability"},
		{"remove", "active", nil, "mutability"},
		{"remove", "displayName", "x", "invalidValue"},
		{"replace", "department", "eng", "invalidPath"},
	}
	for _, c := range bad {
		err := userAttribute(&userResource{}, c.op, c.path, c.value)
		requireSCIMProtocolError(t, err, c.kind)
	}

	// pathless patch 把 value 对象的每个键当作要改的属性。
	p := decodePatch(t, `{"schemas":["`+patchOpSchema+`"],"Operations":[
		{"op":"replace","value":{"userName":"bob","displayName":"Bob","active":true,"externalId":"e9"}}
	]}`)
	target := &userResource{}
	if err := patchUserResource(target, p); err != nil {
		t.Fatalf("pathless patch: %v", err)
	}
	if target.UserName != "bob" || target.DisplayName != "Bob" || target.Active == nil || !*target.Active || target.ExternalID != "e9" {
		t.Fatalf("pathless patched user = %+v", target)
	}
	for _, raw := range []string{
		`{"schemas":["` + patchOpSchema + `"],"Operations":[{"op":"replace","value":"scalar"}]}`,
		`{"schemas":["` + patchOpSchema + `"],"Operations":[{"op":"replace","value":{}}]}`,
	} {
		err := patchUserResource(&userResource{}, decodePatch(t, raw))
		requireSCIMProtocolError(t, err, "invalidValue")
	}
}

func TestSCIMContactsUnmarshalAndValidate(t *testing.T) {
	var c contactDTO
	if err := json.Unmarshal([]byte(`{"VALUE":"a@example.com","Type":"WORK","Primary":true}`), &c); err != nil {
		t.Fatalf("valid contact: %v", err)
	}
	if c.Value != "a@example.com" || c.Type != "work" || c.Primary == nil || !*c.Primary {
		t.Fatalf("decoded contact = %+v", c)
	}
	// 省略 type/primary 时归一化为 work + primary=true。
	c = contactDTO{}
	if err := json.Unmarshal([]byte(`{"value":"a@example.com"}`), &c); err != nil {
		t.Fatalf("minimal contact: %v", err)
	}
	if c.Type != "work" || c.Primary == nil || !*c.Primary {
		t.Fatalf("minimal contact normalized = %+v", c)
	}

	badContacts := []string{
		`[]`,
		`{"value":"a@example.com","type":"home"}`,
		`{"value":"a@example.com","primary":false}`,
		`{"value":"a@example.com","primary":null}`,
		`{"value":"a@example.com","other":"x"}`,
		`{"value":"  "}`,
		`{"value":123}`,
		`{"value":"a@example.com","Value":"b@example.com"}`,
		`{"value":"a@example.com","type":null}`,
	}
	for _, raw := range badContacts {
		var got contactDTO
		if err := json.Unmarshal([]byte(raw), &got); err != nil {
			requireSCIMProtocolError(t, err, "invalidValue")
		} else {
			t.Errorf("contact %s unexpectedly accepted: %+v", raw, got)
		}
	}

	primaryTrue := true
	user := &userResource{
		Emails:       []contactDTO{{Value: "a@example.com", Type: "WORK", Primary: &primaryTrue}},
		PhoneNumbers: []contactDTO{{Value: "13800000000"}},
	}
	if err := validateUserContacts(user); err != nil {
		t.Fatalf("validateUserContacts valid: %v", err)
	}
	if user.Emails[0].Type != "work" || user.Emails[0].Primary == nil || !*user.Emails[0].Primary {
		t.Fatalf("normalized email = %+v", user.Emails[0])
	}
	if user.PhoneNumbers[0].Type != "work" || user.PhoneNumbers[0].Primary == nil || !*user.PhoneNumbers[0].Primary {
		t.Fatalf("normalized phone = %+v", user.PhoneNumbers[0])
	}

	primaryFalse := false
	badUsers := []*userResource{
		{Emails: []contactDTO{{Value: "a@example.com"}, {Value: "b@example.com"}}},
		{Emails: []contactDTO{{Value: "  "}}},
		{Emails: []contactDTO{{Value: "a@example.com", Type: "home"}}},
		{Emails: []contactDTO{{Value: "a@example.com", Primary: &primaryFalse}}},
		{PhoneNumbers: []contactDTO{{Value: "1"}, {Value: "2"}}},
	}
	for i, u := range badUsers {
		if err := validateUserContacts(u); err != nil {
			requireSCIMProtocolError(t, err, "invalidValue")
		} else {
			t.Errorf("validateUserContacts(%d) unexpectedly accepted %+v", i, u)
		}
	}
}

func TestSCIMPatchContact(t *testing.T) {
	email := func(v string) []contactDTO { return []contactDTO{workContact(v)} }

	in := &userResource{Emails: email("a@example.com")}
	if handled, err := patchContact(in, "replace", "emails", []any{map[string]any{"value": "b@example.com"}}); !handled || err != nil {
		t.Fatalf("replace emails list = %v, %v", handled, err)
	}
	if len(in.Emails) != 1 || in.Emails[0].Value != "b@example.com" {
		t.Fatalf("emails after replace = %+v", in.Emails)
	}
	// 同值 add 允许；异值 add 超单值上限。
	if _, err := patchContact(in, "add", "emails", []any{map[string]any{"value": "b@example.com"}}); err != nil {
		t.Fatalf("add same email: %v", err)
	}
	_, err := patchContact(in, "add", "emails", []any{map[string]any{"value": "c@example.com"}})
	requireSCIMProtocolError(t, err, "invalidValue")
	// 空数组 add 是 no-op。
	if handled, err := patchContact(in, "add", "emails", []any{}); !handled || err != nil || len(in.Emails) != 1 {
		t.Fatalf("add empty list changed contacts: %v, %v, %+v", handled, err, in.Emails)
	}
	// 数组超过一个元素拒绝。
	_, err = patchContact(in, "replace", "emails", []any{
		map[string]any{"value": "x@example.com"},
		map[string]any{"value": "y@example.com"},
	})
	requireSCIMProtocolError(t, err, "invalidValue")

	// 属性级 patch：value / type / primary。
	if handled, err := patchContact(in, "replace", "emails.value", "d@example.com"); !handled || err != nil || in.Emails[0].Value != "d@example.com" {
		t.Fatalf("replace emails.value = %+v, %v, %v", in.Emails, handled, err)
	}
	if _, err := patchContact(in, "replace", "emails.type", "WORK"); err != nil {
		t.Fatalf("replace emails.type work: %v", err)
	}
	if _, err := patchContact(in, "replace", "emails.primary", true); err != nil {
		t.Fatalf("replace emails.primary true: %v", err)
	}
	for _, c := range []struct {
		op, path string
		value    any
		kind     string
	}{
		{"replace", "emails.type", "home", "invalidValue"},
		{"replace", "emails.primary", false, "invalidValue"},
		{"replace", "emails.value", "  ", "invalidValue"},
		{"replace", "emails.value", 1, "invalidValue"},
		{"remove", "emails.type", nil, "mutability"},
		{"remove", "emails.primary", nil, "mutability"},
	} {
		if _, err := patchContact(in, c.op, c.path, c.value); err != nil {
			requireSCIMProtocolError(t, err, c.kind)
		} else {
			t.Errorf("patchContact(%s %s) unexpectedly succeeded", c.op, c.path)
		}
	}

	// 无联系人时属性级修改：value 可创建，type/primary 需要已有联系人。
	empty := &userResource{}
	if _, err := patchContact(empty, "replace", "emails.value", "new@example.com"); err != nil {
		requireSCIMProtocolError(t, err, "noTarget")
	}
	if _, err := patchContact(empty, "add", "emails.value", "new@example.com"); err != nil || len(empty.Emails) != 1 || empty.Emails[0].Value != "new@example.com" {
		t.Fatalf("add emails.value creates contact = %+v, %v", empty.Emails, err)
	}
	if _, err := patchContact(empty, "add", "emails.type", "work"); err != nil {
		requireSCIMProtocolError(t, err, "noTarget")
	}
	// 已有联系人时 add 异值 value 超上限。
	_, err = patchContact(empty, "add", "emails.value", "other@example.com")
	requireSCIMProtocolError(t, err, "invalidValue")

	// 带过滤器的路径只在选择器命中时生效。
	if _, err := patchContact(empty, "replace", `emails[type eq "work"].value`, "work2@example.com"); err != nil || empty.Emails[0].Value != "work2@example.com" {
		t.Fatalf("filtered value replace = %+v, %v", empty.Emails, err)
	}
	if _, err := patchContact(empty, "replace", `emails[type eq "home"].value`, "x@example.com"); err != nil {
		requireSCIMProtocolError(t, err, "noTarget")
	}
	if _, err := patchContact(empty, "replace", `emails[value eq "work2@example.com"]`, map[string]any{"value": "match@example.com"}); err != nil || empty.Emails[0].Value != "match@example.com" {
		t.Fatalf("filtered attribute replace = %+v, %v", empty.Emails, err)
	}
	if _, err := patchContact(empty, "replace", `emails[value eq "nope"]`, map[string]any{"value": "match@example.com"}); err != nil {
		requireSCIMProtocolError(t, err, "noTarget")
	}
	if _, err := patchContact(empty, "remove", `emails[value eq "nope"]`, nil); err != nil {
		requireSCIMProtocolError(t, err, "noTarget")
	}

	// 过滤 add 在没有联系人时可以通过 type eq "work" 新建。
	fresh := &userResource{}
	if _, err := patchContact(fresh, "add", `emails[type eq "work"]`, map[string]any{"value": "fresh@example.com"}); err != nil || len(fresh.Emails) != 1 || fresh.Emails[0].Value != "fresh@example.com" {
		t.Fatalf("filtered add create = %+v, %v", fresh.Emails, err)
	}
	if _, err := patchContact(&userResource{}, "add", `emails[type eq "home"]`, map[string]any{"value": "x@example.com"}); err != nil {
		requireSCIMProtocolError(t, err, "noTarget")
	}

	// remove 清空联系人；非邮件/电话路径不由这里处理。
	if _, err := patchContact(in, "remove", "emails.value", nil); err != nil || len(in.Emails) != 0 {
		t.Fatalf("remove emails.value = %+v, %v", in.Emails, err)
	}
	// 已清空后再 remove 整个 emails 属于无目标。
	if handled, err := patchContact(in, "remove", "emails", nil); !handled || err == nil {
		t.Fatalf("remove missing emails = handled %v, %v", handled, err)
	} else {
		requireSCIMProtocolError(t, err, "noTarget")
	}
	if handled, err := patchContact(in, "replace", "userName", "x"); handled || err != nil {
		t.Fatalf("non-contact path should be unhandled: %v, %v", handled, err)
	}
}

func TestSCIMGroupAttributeAndPatch(t *testing.T) {
	group := func(t *testing.T, raw string) *groupResource {
		t.Helper()
		var g groupResource
		if err := json.Unmarshal([]byte(raw), &g); err != nil {
			t.Fatalf("decode group: %v", err)
		}
		return &g
	}

	g := &groupResource{}
	if err := groupAttribute(g, "replace", `URN:IETF:PARAMS:SCIM:SCHEMAS:CORE:2.0:GROUP:displayName`, "研发部"); err != nil || g.DisplayName != "研发部" {
		t.Fatalf("replace displayName = %q, %v", g.DisplayName, err)
	}
	if err := groupAttribute(g, "add", "externalId", "g-1"); err != nil || g.ExternalID != "g-1" {
		t.Fatalf("add externalId = %q, %v", g.ExternalID, err)
	}
	if err := groupAttribute(g, "remove", "externalId", nil); err != nil || g.ExternalID != "" {
		t.Fatalf("remove externalId = %q, %v", g.ExternalID, err)
	}
	for _, c := range []struct {
		op, path string
		value    any
		kind     string
	}{
		{"remove", "displayName", nil, "mutability"},
		{"replace", "displayName", 123, "invalidValue"},
		{"replace", "externalId", false, "invalidValue"},
		{"replace", "department", "x", "invalidPath"},
	} {
		err := groupAttribute(&groupResource{}, c.op, c.path, c.value)
		requireSCIMProtocolError(t, err, c.kind)
	}

	// members：replace 归一化 id 并保留 display。
	g = group(t, `{"displayName":"研发部","members":[{"value":"1","display":"A"}]}`)
	if err := groupAttribute(g, "replace", "members", []any{map[string]any{"value": "0123", "display": "Bob"}}); err != nil {
		t.Fatalf("replace members: %v", err)
	}
	if len(g.Members) != 1 || g.Members[0].Value != "123" || g.Members[0].Display != "Bob" {
		t.Fatalf("members after replace = %+v", g.Members)
	}
	if err := groupAttribute(g, "add", "members", []any{map[string]any{"value": "456"}}); err != nil {
		t.Fatalf("add members: %v", err)
	}
	if len(g.Members) != 2 || g.Members[1].Value != "456" {
		t.Fatalf("members after add = %+v", g.Members)
	}
	if err := groupAttribute(g, "remove", `members[value eq "123"]`, nil); err != nil {
		t.Fatalf("remove member by selector: %v", err)
	}
	if len(g.Members) != 1 || g.Members[0].Value != "456" {
		t.Fatalf("members after selector remove = %+v", g.Members)
	}
	if err := groupAttribute(g, "remove", "members", []any{map[string]any{"value": "456"}}); err != nil {
		t.Fatalf("remove members by array: %v", err)
	}
	if len(g.Members) != 0 {
		t.Fatalf("members after array remove = %+v", g.Members)
	}
	if err := groupAttribute(g, "replace", "members", []any{map[string]any{"value": "1"}}); err != nil {
		t.Fatalf("replace members again: %v", err)
	}
	if err := groupAttribute(g, "remove", "members", nil); err != nil || g.Members != nil {
		t.Fatalf("remove all members = %+v, %v", g.Members, err)
	}

	badMembers := []struct {
		op, path string
		value    any
		kind     string
	}{
		{"replace", "members", "not-array", "invalidValue"},
		{"replace", "members", []any{"not-object"}, "invalidValue"},
		{"replace", "members", []any{map[string]any{"display": "x"}}, "invalidValue"},
		{"replace", "members", []any{map[string]any{"value": ""}}, "invalidValue"},
		{"replace", "members", []any{map[string]any{"value": "0"}}, "invalidValue"},
		{"replace", "members", []any{map[string]any{"value": "-1"}}, "invalidValue"},
		{"replace", "members", []any{map[string]any{"value": "abc"}}, "invalidValue"},
		{"replace", "members", []any{map[string]any{"value": "1", "email": "x"}}, "invalidPath"},
		{"replace", "members", []any{map[string]any{"value": "1", "display": 5}}, "invalidValue"},
		{"remove", `members[value eq "abc"]`, nil, "invalidValue"},
		{"remove", `members[value eq "1"].x`, nil, "invalidPath"},
		{"remove", `members[value eq "1"]`, []any{}, "invalidValue"}, // remove 时只有 path=members 允许带 value
		{"replace", `members[value eq "1"]`, nil, "invalidPath"},
	}
	for _, c := range badMembers {
		err := groupAttribute(&groupResource{}, c.op, c.path, c.value)
		requireSCIMProtocolError(t, err, c.kind)
	}

	// pathless group patch 与 patchGroupResource 入口。
	p := decodePatch(t, `{"schemas":["`+patchOpSchema+`"],"Operations":[{"op":"replace","value":{"displayName":"新部门","externalId":"g2"}}]}`)
	target := &groupResource{}
	if err := patchGroupResource(target, p); err != nil || target.DisplayName != "新部门" || target.ExternalID != "g2" {
		t.Fatalf("pathless group patch = %+v, %v", target, err)
	}
	err := patchGroupResource(&groupResource{}, decodePatch(t, `{"schemas":["`+patchOpSchema+`"],"Operations":[{"op":"replace","value":{}}]}`))
	requireSCIMProtocolError(t, err, "invalidValue")
}
