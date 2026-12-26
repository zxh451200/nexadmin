package audit

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"nexadmin/core/tenant"
	"nexadmin/pkg/idgen"
)

type errorValuer struct{}

func (errorValuer) Value() (driver.Value, error) { return nil, errors.New("boom") }

func TestAuditSensitiveFieldsAndNormalize(t *testing.T) {
	sensitive := []string{"password", "user_password", "passwd", "pwdHash", "api_secret", "access_token", "X-Credential-ID", "api-key", "private_key", "accesskey"}
	for _, field := range sensitive {
		if !IsSensitive(field) {
			t.Errorf("IsSensitive(%q) = false", field)
		}
	}
	for _, field := range []string{"name", "username", "title", "status", "created_at", "keynote"} {
		if IsSensitive(field) {
			t.Errorf("IsSensitive(%q) = true", field)
		}
	}

	now := time.Date(2026, 1, 2, 3, 4, 5, 123456789, time.FixedZone("CST", 8*3600))
	if got := normalizeValue(now); got != "2026-01-01T19:04:05.123456789Z" {
		t.Errorf("normalizeValue(time) = %#v", got)
	}
	if got := normalizeValue([]byte("bytes")); got != "bytes" {
		t.Errorf("normalizeValue([]byte) = %#v", got)
	}
	if got := normalizeValue(sql.NullString{String: "ok", Valid: true}); got != "ok" {
		t.Errorf("normalizeValue(sql.NullString) = %#v", got)
	}
	if got := normalizeValue(sql.NullString{}); got != nil {
		t.Errorf("normalizeValue(invalid NullString) = %#v", got)
	}
	if got := normalizeValue(errorValuer{}); got != nil {
		t.Errorf("normalizeValue(errorValuer) = %#v", got)
	}
	var nilPtr *int
	if normalizeValue(nil) != nil || normalizeValue(nilPtr) != nil {
		t.Fatal("nil values should normalize to nil")
	}
	n := 7
	if got := normalizeValue(&n); got != 7 {
		t.Errorf("normalizeValue(pointer) = %#v", got)
	}
	if got := normalizeValue(struct{ A int }{A: 3}); got != "{3}" {
		t.Errorf("normalizeValue(struct) = %#v", got)
	}
	row := normalizeRow(map[string]any{"b": []byte("x"), "a": &n})
	if row["a"] != 7 || row["b"] != "x" {
		t.Fatalf("normalizeRow = %#v", row)
	}
}

func TestAuditDiffAndFieldNames(t *testing.T) {
	if !sameValue(nil, nil) || sameValue(nil, "") || !sameValue(1, "1") {
		t.Fatal("sameValue mismatch")
	}
	long := strings.Repeat("字", maxValueRunes+5)
	if got, ok := clip(long).(string); !ok || utf8.RuneCountInString(got) != maxValueRunes+1 || !strings.HasSuffix(got, "…") {
		t.Fatalf("clip long = %#v", clip(long))
	}
	if got := clip(strings.Repeat("a", maxValueRunes)); got != strings.Repeat("a", maxValueRunes) {
		t.Fatal("clip should leave max-length string unchanged")
	}
	if prepare("password", "secret") != Masked || prepare("name", "alice") != "alice" || prepare("name", nil) != nil {
		t.Fatal("prepare masking wrong")
	}

	oldRow := map[string]any{
		"id": int64(1), "name": "old", "password": "p1", "updated_at": "2026-01-01", "same": "x",
	}
	newRow := map[string]any{
		"id": int64(1), "name": "new", "password": "p2", "updated_at": "2026-01-02", "same": "x", "added": true,
	}
	changes := Diff(oldRow, newRow)
	if len(changes) != 3 {
		t.Fatalf("changes = %#v, want name/password/added", changes)
	}
	if _, ok := changes["updated_at"]; ok {
		t.Fatal("updated_at should be ignored")
	}
	if _, ok := changes["same"]; ok {
		t.Fatal("unchanged field should be ignored")
	}
	if changes["name"].Old != "old" || changes["name"].New != "new" {
		t.Fatalf("name change = %+v", changes["name"])
	}
	if changes["password"].Old != Masked || changes["password"].New != Masked {
		t.Fatalf("password change = %+v", changes["password"])
	}
	if changes["added"].Old != nil || changes["added"].New != true {
		t.Fatalf("added change = %+v", changes["added"])
	}

	removed := Diff(map[string]any{"secret": "s", "name": "n"}, nil)
	if len(removed) != 2 || removed["secret"].Old != Masked || removed["secret"].New != nil || removed["name"].Old != "n" {
		t.Fatalf("removed changes = %#v", removed)
	}
	created := Diff(nil, map[string]any{"name": "n", "password": "p"})
	if len(created) != 2 || created["password"].New != Masked || created["name"].New != "n" {
		t.Fatalf("created changes = %#v", created)
	}
	if got := FieldNames(changes); got != "added,name,password" {
		t.Fatalf("FieldNames = %q", got)
	}
	if got := FieldNames(map[string]Change{}); got != "" {
		t.Fatalf("FieldNames empty = %q", got)
	}
	many := map[string]Change{}
	for i := 0; i < 120; i++ {
		many[fmt.Sprintf("field_%03d", i)] = Change{}
	}
	longNames := FieldNames(many)
	if len(longNames) > maxFieldsLen || !strings.HasSuffix(longNames, "...") || !utf8.ValidString(longNames) {
		t.Fatalf("FieldNames long = len %d, valid %v, suffix %q", len(longNames), utf8.ValidString(longNames), longNames[len(longNames)-3:])
	}
}

func TestAuditScopeAndSelection(t *testing.T) {
	excluded := []string{"plg_audit_log", "PLG_AUDIT_CONFIG", "sys_oper_log", "biz_x_logs", "biz_x_log_item", "biz_history", "biz_histories", "schema_migrations", "gorm_migrations"}
	for _, table := range excluded {
		if !Excluded(table) {
			t.Errorf("Excluded(%q) = false", table)
		}
	}
	if Excluded("biz_order") || Excluded("") {
		t.Fatal("normal tables should not be excluded")
	}

	available := Available([]string{"biz_b", "biz_a", "biz_a", "", "sys_oper_log", "biz_c_log"})
	if got := strings.Join(available, ","); got != "biz_a,biz_b" {
		t.Fatalf("Available = %q", got)
	}

	scope := NewScope()
	if scope.Audited(1, "biz_a") {
		t.Fatal("default scope should audit nothing")
	}
	scope.Set(1, []string{"biz_a", "biz_b"})
	scope.Set(1, []string{"plg_audit_log"})
	if scope.Audited(1, "biz_a") || scope.Audited(1, "plg_audit_log") {
		t.Fatal("excluded table must still be rejected by Audited")
	}
	scope.Set(1, []string{"biz_a", "plg_audit_log"})
	if !scope.Audited(1, "biz_a") || scope.Audited(2, "biz_a") || scope.Audited(1, "plg_audit_log") {
		t.Fatal("scope Set/Audited mismatch")
	}
	scope.Set(1, nil)
	if scope.Audited(1, "biz_a") {
		t.Fatal("empty Set should clear tenant")
	}

	scope.Replace(map[int64][]string{1: {"biz_b"}, 2: {"biz_c"}, 3: nil})
	if !scope.Audited(1, "biz_b") || scope.Audited(1, "biz_a") || !scope.Audited(2, "biz_c") {
		t.Fatal("scope Replace mismatch")
	}
	scope.Replace(nil)
	if scope.Audited(1, "biz_b") {
		t.Fatal("Replace(nil) should clear scope")
	}

	clean, bad := CleanSelection([]string{" biz_b ", "biz_a", "biz_b", "", "sys_oper_log", "missing"}, []string{"biz_a", "biz_b"})
	if strings.Join(clean, ",") != "biz_a,biz_b" {
		t.Fatalf("CleanSelection clean = %v", clean)
	}
	if strings.Join(bad, ",") != "sys_oper_log,missing" {
		t.Fatalf("CleanSelection bad = %v", bad)
	}
}

func TestAuditContextAndSmallHelpers(t *testing.T) {
	if got := trim("hello", 10); got != "hello" {
		t.Errorf("trim short = %q", got)
	}
	if got := trim("你好世界", 4); got != "你" || !utf8.ValidString(got) {
		t.Errorf("trim utf8 = %q", got)
	}
	if got := trim("abcdef", 3); got != "abc" {
		t.Errorf("trim ascii = %q", got)
	}
	if got := likeEscape(`a%b_c\d`); got != `a\%b\_c\\d` {
		t.Errorf("likeEscape = %q", got)
	}
	if d, ok := parseDay("2026-01-02"); !ok || d.Format("2006-01-02") != "2026-01-02" || d.Location() != time.UTC {
		t.Fatalf("parseDay valid = %v, %v", d, ok)
	}
	if _, ok := parseDay("2026-1-2"); ok {
		t.Fatal("parseDay accepted non-padded date")
	}

	actions, ok := auditActions("create,update,delete")
	if !ok || strings.Join(actions, ",") != "create,update,delete" {
		t.Fatalf("auditActions valid = %v, %v", actions, ok)
	}
	if actions, ok := auditActions("create,bogus"); ok || actions != nil {
		t.Fatalf("auditActions invalid = %v, %v", actions, ok)
	}
	if actions, ok := auditActions(""); !ok || len(actions) != 0 {
		t.Fatalf("auditActions empty = %v, %v", actions, ok)
	}

	if got := decodeTables(`["biz_a","biz_b"]`); strings.Join(got, ",") != "biz_a,biz_b" {
		t.Fatalf("decodeTables = %v", got)
	}
	if decodeTables("not json") != nil || decodeTables("null") != nil {
		t.Fatalf("decodeTables invalid should be nil")
	}

	base := context.Background()
	if id, name := operatorFrom(base); id != 0 || name != SystemOperator {
		t.Fatalf("default operator = %d, %q", id, name)
	}
	withOp := WithOperator(base, 7, "alice")
	if id, name := operatorFrom(withOp); id != 7 || name != "alice" {
		t.Fatalf("operator = %d, %q", id, name)
	}
	if id, name := operatorFrom(WithOperator(base, 0, "")); id != 0 || name != SystemOperator {
		t.Fatalf("blank operator fallback = %d, %q", id, name)
	}
	if skipped(base) || !skipped(markSkip(base)) {
		t.Fatal("markSkip/skipped mismatch")
	}
	if tenantOf(base) != int64(tenant.DefaultID) {
		t.Fatalf("default tenant = %d", tenantOf(base))
	}
	if got := tenantOf(tenant.With(base, idgen.ID(99))); got != 99 {
		t.Fatalf("tenantOf = %d", got)
	}

	if row := map[string]any{"id": 5}; pkKey(row, []string{"id"}) != "5" || pkString(row, []string{"id"}) != "5" {
		t.Fatal("single pk helpers mismatch")
	}
	composite := map[string]any{"a": 1, "b": "x"}
	if pkKey(composite, []string{"a", "b"}) != "1\x1fx" || pkString(composite, []string{"a", "b"}) != "a=1,b=x" {
		t.Fatalf("composite pk = %q / %q", pkKey(composite, []string{"a", "b"}), pkString(composite, []string{"a", "b"}))
	}

	ctx := WithOperator(tenant.With(base, idgen.ID(42)), 9, "bob")
	ch := make(chan event, 1)
	r := &Recorder{ch: ch}
	r.enqueue(ctx, "biz_order", "1", ActionUpdate, nil)
	if r.Dropped() != 0 || len(ch) != 0 {
		t.Fatal("empty diff should not enqueue")
	}
	r.enqueue(ctx, "biz_order", "1", ActionUpdate, map[string]Change{"name": {Old: "a", New: "b"}})
	if r.Dropped() != 0 {
		t.Fatal("first event should enqueue")
	}
	r.enqueue(ctx, "biz_order", "2", ActionCreate, map[string]Change{"name": {Old: nil, New: "c"}})
	if r.Dropped() != 1 {
		t.Fatalf("Dropped = %d, want 1", r.Dropped())
	}
	ev := <-ch
	if ev.tenant != 42 || ev.table != "biz_order" || ev.pk != "1" || ev.action != ActionUpdate || ev.opID != 9 || ev.opName != "bob" {
		t.Fatalf("enqueued event = %+v", ev)
	}
}
