package report

import (
	"errors"
	"math"
	"strings"
	"testing"
	"time"

	"nexadmin/core/response"
)

func requireReportKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected report error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("expected error key %q, got %q", key, re.Key)
	}
}

func TestDenyIdentifiers(t *testing.T) {
	for _, s := range []string{"a", "users", "a1_b", "a" + strings.Repeat("b", 62)} {
		if !validIdent(s) {
			t.Errorf("validIdent(%q) = false, want true", s)
		}
	}
	for _, s := range []string{"", "Users", "1abc", "a-b", "a.b", "a;b", "a b", strings.Repeat("a", 64)} {
		if validIdent(s) {
			t.Errorf("validIdent(%q) = true, want false", s)
		}
	}

	if got := strings.Join(idSegments(` "Public".`+"`sys_user`"+` `), "|"); got != "public|sys_user" {
		t.Fatalf("idSegments = %q", got)
	}

	deniedTables := []string{
		"sys_user", "SYS_CONFIG", "`sys_user`", `"public"."sys_user"`, "[sys_config]",
		"information_schema.columns", "mysql.user", "pg_catalog.pg_class", "sqlite_master",
		"gorm_migrations", "plg_report_dataset", "biz_user_password", "biz_api_token",
		"app_migration_log", "a..b", "``",
	}
	for _, table := range deniedTables {
		if !deniedTable(table) {
			t.Errorf("deniedTable(%q) = false, want true", table)
		}
	}
	allowedTables := []string{
		"biz_order", "biz_footprint", "sys_login_log", "sys_oper_log",
		"sys_send_log", "sys_client_error",
	}
	for _, table := range allowedTables {
		if deniedTable(table) {
			t.Errorf("deniedTable(%q) = true, want false", table)
		}
	}

	deniedCols := []string{
		"password", "user_password", "passwd", "pwd_hash", "api_secret", "access_token",
		"credential_id", "user_cipher", "signature", "api_key", "access_key", "private_key",
		"encrypted", "totp_seed", "auth_code", "mfa_secret", "session_id", "cookie", "pin",
		"jwt_token", "users.password", `"user"."passwd"`, "key", "seed", "salt", "otp", "sign",
	}
	for _, col := range deniedCols {
		if !deniedColumn(col) {
			t.Errorf("deniedColumn(%q) = false, want true", col)
		}
	}
	allowedCols := []string{
		"name", "username", "title", "created_at", "status", "footprint", "monkey", "keynote", "signage",
	}
	for _, col := range allowedCols {
		if deniedColumn(col) {
			t.Errorf("deniedColumn(%q) = true, want false", col)
		}
	}
}

func orderRawSource() rawSource {
	return rawSource{
		Table: "biz_order", TenantColumn: "tenant_id", OwnerColumn: "owner_id", UsernameColumn: "creator_name",
		Columns: []rawColumn{
			{Name: "id", Label: "编号", Type: TypeNumber},
			{Name: "customer_id", Label: "客户", Type: TypeNumber},
			{Name: "dept_id", Label: "部门", Type: TypeNumber},
			{Name: "amount", Label: "金额", Type: TypeNumber},
			{Name: "remark", Label: "备注", Type: TypeString},
			{Name: "created_at", Label: "创建时间", Type: TypeTime},
			{Name: "paid_at", Type: TypeTime},
			{Name: "paid", Label: "已支付", Type: TypeBool},
		},
	}
}

func TestBuildSourceAndRegistry(t *testing.T) {
	s, err := buildSource(orderRawSource())
	if err != nil {
		t.Fatalf("buildSource valid: %v", err)
	}
	if s.Label != "biz_order" || s.TenantCol != "tenant_id" || s.OwnerCol != "owner_id" || s.UsernameCol != "creator_name" {
		t.Fatalf("built source = %+v", s)
	}
	if c, ok := s.Col("paid_at"); !ok || c.Label != "paid_at" {
		t.Fatalf("label fallback column = %+v, %v", c, ok)
	}
	if _, ok := s.Col("missing"); ok {
		t.Fatal("unknown column should not resolve")
	}

	baseCols := []rawColumn{{Name: "name", Label: "名称", Type: TypeString}}
	cases := []struct {
		name string
		raw  rawSource
	}{
		{"invalid table", rawSource{Table: "Biz-Order", TenantColumn: "tenant_id", Columns: baseCols}},
		{"denied table", rawSource{Table: "sys_user", TenantColumn: "tenant_id", Columns: baseCols}},
		{"global with tenant column", rawSource{Table: "biz_a", Global: true, TenantColumn: "tenant_id", Columns: baseCols}},
		{"missing tenant column", rawSource{Table: "biz_a", Columns: baseCols}},
		{"invalid tenant column", rawSource{Table: "biz_a", TenantColumn: "Bad-Col", Columns: baseCols}},
		{"denied tenant column", rawSource{Table: "biz_a", TenantColumn: "password", Columns: baseCols}},
		{"invalid owner column", rawSource{Table: "biz_a", TenantColumn: "tenant_id", OwnerColumn: "bad-col", Columns: baseCols}},
		{"denied username column", rawSource{Table: "biz_a", TenantColumn: "tenant_id", UsernameColumn: "token", Columns: baseCols}},
		{"no columns", rawSource{Table: "biz_a", TenantColumn: "tenant_id"}},
		{"invalid column", rawSource{Table: "biz_a", TenantColumn: "tenant_id", Columns: []rawColumn{{Name: "Bad", Type: TypeString}}}},
		{"denied column", rawSource{Table: "biz_a", TenantColumn: "tenant_id", Columns: []rawColumn{{Name: "password", Type: TypeString}}}},
		{"unknown type", rawSource{Table: "biz_a", TenantColumn: "tenant_id", Columns: []rawColumn{{Name: "name", Type: "json"}}}},
		{"duplicate column", rawSource{Table: "biz_a", TenantColumn: "tenant_id", Columns: []rawColumn{{Name: "name", Type: TypeString}, {Name: "name", Type: TypeString}}}},
		{"tenant column selectable", rawSource{Table: "biz_a", TenantColumn: "tenant_id", Columns: []rawColumn{{Name: "tenant_id", Type: TypeString}}}},
	}
	for _, c := range cases {
		if s, err := buildSource(c.raw); err == nil {
			t.Errorf("%s: buildSource unexpectedly succeeded: %+v", c.name, s)
		}
	}

	global, err := buildSource(rawSource{Table: "biz_public", Global: true, Columns: baseCols})
	if err != nil || global.TenantCol != "" {
		t.Fatalf("global source = %+v, %v", global, err)
	}

	overlay := rawSource{Table: "biz_order", TenantColumn: "tenant_id", Label: "新订单", Columns: baseCols}
	var warned []string
	reg := newRegistry([]rawSource{orderRawSource(), {Table: "sys_user", TenantColumn: "tenant_id", Columns: baseCols}, overlay}, func(table string, err error) {
		warned = append(warned, table)
	})
	if len(warned) != 1 || warned[0] != "sys_user" {
		t.Fatalf("warned tables = %#v", warned)
	}
	if _, ok := reg.Get("sys_user"); ok {
		t.Fatal("denied source should not be registered")
	}
	if got, _ := reg.Get("biz_order"); got == nil || got.Label != "新订单" {
		t.Fatalf("later duplicate should override: %+v", got)
	}
	if got, _ := newRegistry(nil, nil).Get("x"); got != nil {
		t.Fatalf("nil registry lookup = %+v", got)
	}

	defaults := newRegistry(defaultRaw(), func(table string, err error) {
		t.Errorf("default source %q rejected: %v", table, err)
	})
	list := defaults.List()
	if len(list) < 4 {
		t.Fatalf("default sources = %d, want at least 4", len(list))
	}
	for i := 1; i < len(list); i++ {
		if list[i-1].Table > list[i].Table {
			t.Fatalf("registry list not sorted: %s before %s", list[i-1].Table, list[i].Table)
		}
	}
	if _, ok := defaults.Get("sys_oper_log"); !ok {
		t.Fatal("default registry missing sys_oper_log")
	}

	settings := clampSettings(rawConfig{MaxRows: MaxLimit + 1, QueryTimeout: maxTimeout + time.Second})
	if settings.MaxRows != MaxLimit || settings.Timeout != maxTimeout {
		t.Fatalf("clamped upper settings = %+v", settings)
	}
	settings = clampSettings(rawConfig{MaxRows: 10, QueryTimeout: 2 * time.Second})
	if settings.MaxRows != 10 || settings.Timeout != 2*time.Second {
		t.Fatalf("clamped custom settings = %+v", settings)
	}
	settings = clampSettings(rawConfig{})
	if settings.MaxRows != MaxLimit || settings.Timeout != defaultTimeout {
		t.Fatalf("clamped zero settings = %+v", settings)
	}
}

func TestTargetJoinsAndDatasetTarget(t *testing.T) {
	baseCols := func() []rawColumn {
		return []rawColumn{
			{Name: "name", Type: TypeString},
		}
	}
	registry := newRegistry([]rawSource{
		orderRawSource(),
		{Table: "biz_customer", TenantColumn: "tenant_id", Columns: []rawColumn{
			{Name: "id", Type: TypeNumber},
			{Name: "name", Type: TypeString},
		}},
		{Table: "biz_dept", TenantColumn: "tenant_id", Columns: []rawColumn{
			{Name: "id", Type: TypeNumber},
			{Name: "name", Type: TypeString},
		}},
		{Table: "biz_region", TenantColumn: "tenant_id", Columns: baseCols()},
	}, func(table string, err error) {
		t.Fatalf("registry rejected %s: %v", table, err)
	})

	for _, c := range []struct {
		table string
		cols  []string
		key   string
	}{
		{"sys_user", []string{"id"}, "report.source_or_column_unavailable"},
		{"missing_table", []string{"id"}, "report.source_or_column_unavailable"},
		{"biz_order", nil, "report.dataset_columns_required"},
		{"biz_order", []string{"missing"}, "report.source_or_column_unavailable"},
		{"biz_order", []string{"id", "Bad"}, "report.source_or_column_unavailable"},
	} {
		if _, err := registry.Target(c.table, c.cols); err == nil {
			t.Errorf("Target(%q, %v) unexpectedly succeeded", c.table, c.cols)
		} else {
			requireReportKey(t, err, c.key)
		}
	}

	tg, err := registry.Target("biz_order", []string{"paid", "id", "amount"})
	if err != nil {
		t.Fatalf("Target valid: %v", err)
	}
	cols := tg.Columns()
	if len(cols) != 3 || cols[0].Name != "id" || cols[1].Name != "amount" || cols[2].Name != "paid" {
		t.Fatalf("target columns should follow source order: %+v", cols)
	}

	joinTarget := func(cols ...string) *Target {
		t.Helper()
		tgt, err := registry.Target("biz_order", cols)
		if err != nil {
			t.Fatalf("Target(%v): %v", cols, err)
		}
		return tgt
	}
	jt := joinTarget("id", "customer_id", "dept_id")
	if err := jt.AddJoin(registry, Join{Table: "biz_customer", Left: "customer_id", Right: "id"}); err != nil {
		t.Fatalf("AddJoin customer: %v", err)
	}
	if table, c, ok := jt.resolveCol("biz_customer.id"); !ok || table != "biz_customer" || c.Name != "id" {
		t.Fatalf("resolve joined right column = %q, %+v, %v", table, c, ok)
	}
	if table, c, ok := jt.resolveCol("customer_id"); !ok || table != "" || c.Name != "customer_id" {
		t.Fatalf("resolve main column = %q, %+v, %v", table, c, ok)
	}
	for _, ref := range []string{"biz_customer.Bad", "biz_customer.password", "biz_customer.missing", "biz_dept.name"} {
		if err := jt.AddJoinedRef(ref); err == nil {
			t.Errorf("AddJoinedRef(%q) unexpectedly succeeded", ref)
		} else {
			requireReportKey(t, err, "report.source_or_column_unavailable")
		}
	}
	if err := jt.AddJoinedRef("biz_customer.name"); err != nil {
		t.Fatalf("AddJoinedRef valid: %v", err)
	}
	if table, c, ok := jt.resolveCol("biz_customer.name"); !ok || table != "biz_customer" || c.Name != "name" {
		t.Fatalf("resolve added ref = %q, %+v, %v", table, c, ok)
	}

	// 重复关联、关联主表、引用未选主表列/不存在列都拒绝。
	for _, j := range []Join{
		{Table: "biz_customer", Left: "customer_id", Right: "id"},
		{Table: "biz_order", Left: "customer_id", Right: "id"},
		{Table: "sys_user", Left: "customer_id", Right: "id"},
		{Table: "biz_dept", Left: "amount", Right: "id"},
		{Table: "biz_dept", Left: "dept_id", Right: "missing"},
		{Table: "biz_dept", Left: "missing", Right: "id"},
		{Table: "biz_dept", Left: "dept_id", Right: "biz_dept.id"},
	} {
		candidate := joinTarget("id", "customer_id", "dept_id")
		if err := candidate.AddJoin(registry, Join{Table: "biz_customer", Left: "customer_id", Right: "id"}); err != nil {
			t.Fatalf("setup join: %v", err)
		}
		if err := candidate.AddJoin(registry, j); err == nil {
			t.Errorf("AddJoin(%+v) unexpectedly succeeded", j)
		} else {
			requireReportKey(t, err, "report.source_or_column_unavailable")
		}
	}

	local := jt
	local.joins = nil
	local.joined = map[string]*joinedTable{}
	if err := local.AddJoin(registry, Join{Table: "biz_customer", Left: "customer_id", Right: "id"}); err != nil {
		t.Fatalf("fresh join 1: %v", err)
	}
	if err := local.AddJoin(registry, Join{Table: "biz_dept", Left: "dept_id", Right: "id"}); err != nil {
		t.Fatalf("fresh join 2: %v", err)
	}
	err = local.AddJoin(registry, Join{Table: "biz_region", Left: "dept_id", Right: "name"})
	requireReportKey(t, err, "report.joins_too_many")

	// DatasetTarget 把带点列登记到已声明的关联上；未声明关联的带点列整体拒绝。
	dt, err := registry.DatasetTarget("biz_order", []string{"id", "customer_id", "biz_customer.name", "biz_customer.id"}, []Join{
		{Table: "biz_customer", Left: "customer_id", Right: "id"},
	})
	if err != nil {
		t.Fatalf("DatasetTarget valid: %v", err)
	}
	if _, c, ok := dt.resolveCol("biz_customer.name"); !ok || c.Name != "name" {
		t.Fatalf("DatasetTarget missing joined ref = %+v, %v", c, ok)
	}
	for _, c := range []struct {
		cols  []string
		joins []Join
		key   string
	}{
		{[]string{"id", "biz_customer.name"}, []Join{{Table: "biz_customer", Left: "customer_id", Right: "id"}}, "report.source_or_column_unavailable"},
		{[]string{"id", "biz_customer.name"}, nil, "report.source_or_column_unavailable"},
		{[]string{"id", "customer_id", "biz_customer.missing"}, []Join{{Table: "biz_customer", Left: "customer_id", Right: "id"}}, "report.source_or_column_unavailable"},
		{[]string{"id", "customer_id"}, []Join{{Table: "biz_customer", Left: "dept_id", Right: "id"}}, "report.source_or_column_unavailable"},
	} {
		if _, err := registry.DatasetTarget("biz_order", c.cols, c.joins); err == nil {
			t.Errorf("DatasetTarget(%v, %+v) unexpectedly succeeded", c.cols, c.joins)
		} else {
			requireReportKey(t, err, c.key)
		}
	}
}

func reportTarget(t *testing.T) *Target {
	t.Helper()
	registry := newRegistry([]rawSource{orderRawSource()}, func(table string, err error) {
		t.Fatalf("registry rejected %s: %v", table, err)
	})
	tg, err := registry.Target("biz_order", []string{"id", "amount", "remark", "created_at", "paid_at", "paid"})
	if err != nil {
		t.Fatalf("Target: %v", err)
	}
	return tg
}

func TestReportFilterSQLAndCoerce(t *testing.T) {
	tg := reportTarget(t)
	q := func(s string) string { return "`" + s + "`" }

	cond, args, err := tg.filterSQL(Filter{Column: "remark", Op: "=", Value: "abc"}, q)
	if err != nil || cond != "`biz_order`.`remark` = ?" || len(args) != 1 || args[0] != "abc" {
		t.Fatalf("string filter = %q, %#v, %v", cond, args, err)
	}
	cond, args, err = tg.filterSQL(Filter{Column: "remark", Op: "in", Value: []any{"a", "b"}}, q)
	if err != nil || cond != "`biz_order`.`remark` IN ?" {
		t.Fatalf("in filter = %q, %v", cond, err)
	}
	if vals, ok := args[0].([]any); !ok || len(vals) != 2 || vals[0] != "a" || vals[1] != "b" {
		t.Fatalf("in args = %#v", args)
	}
	cond, args, err = tg.filterSQL(Filter{Column: "remark", Op: "like", Value: `50%_\x`}, q)
	if err != nil || cond != "LOWER(`biz_order`.`remark`) LIKE LOWER(?)" || args[0] != `%50\%\_\\x%` {
		t.Fatalf("like filter = %q, %#v, %v", cond, args, err)
	}
	cond, args, err = tg.filterSQL(Filter{Column: "amount", Op: ">", Value: 3.0}, q)
	if err != nil || cond != "`biz_order`.`amount` > ?" || args[0] != int64(3) {
		t.Fatalf("numeric compare = %q, %#v, %v", cond, args, err)
	}
	cond, args, err = tg.filterSQL(Filter{Column: "created_at", Op: ">=", Value: "2026-01-02T03:04:05Z"}, q)
	wantTime := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	if err != nil || cond != "`biz_order`.`created_at` >= ?" {
		t.Fatalf("time compare = %q, %v", cond, err)
	}
	if got, ok := args[0].(time.Time); !ok || !got.Equal(wantTime) {
		t.Fatalf("time arg = %#v, want %s", args[0], wantTime)
	}
	cond, args, err = tg.filterSQL(Filter{Column: "amount", Op: "between", Value: []any{1.0, 2.5}}, q)
	if err != nil || cond != "`biz_order`.`amount` BETWEEN ? AND ?" || len(args) != 2 || args[0] != int64(1) || args[1] != 2.5 {
		t.Fatalf("between = %q, %#v, %v", cond, args, err)
	}

	bad := []struct {
		filter Filter
		key    string
	}{
		{Filter{Column: "missing", Op: "=", Value: 1}, "report.source_or_column_unavailable"},
		{Filter{Column: "remark", Op: "LIKE", Value: "x"}, "report.filter_operator_not_allowed"},
		{Filter{Column: "remark", Op: "in", Value: "not-list"}, "report.filter_in_values_invalid"},
		{Filter{Column: "remark", Op: "in", Value: []any{}}, "report.filter_in_values_invalid"},
		{Filter{Column: "remark", Op: "in", Value: make([]any, maxInValues+1)}, "report.filter_in_values_invalid"},
		{Filter{Column: "remark", Op: "like", Value: 123}, "report.filter_like_value_invalid"},
		{Filter{Column: "remark", Op: "like", Value: strings.Repeat("x", maxStrLen+1)}, "report.filter_like_value_invalid"},
		{Filter{Column: "amount", Op: "like", Value: "x"}, "report.filter_like_text_only"},
		{Filter{Column: "remark", Op: ">", Value: "x"}, "report.filter_compare_numeric_or_time_only"},
		{Filter{Column: "remark", Op: "between", Value: []any{1, 2}}, "report.filter_between_numeric_or_time_only"},
		{Filter{Column: "amount", Op: "between", Value: []any{1}}, "report.filter_between_two_values"},
		{Filter{Column: "remark", Op: "=", Value: []any{"a"}}, "report.filter_operator_single_value"},
		{Filter{Column: "amount", Op: "=", Value: true}, "report.filter_value_type_mismatch"},
		{Filter{Column: "remark", Op: "=", Value: strings.Repeat("x", maxStrLen+1)}, "report.filter_value_type_mismatch"},
	}
	for _, c := range bad {
		if _, _, err := tg.filterSQL(c.filter, q); err == nil {
			t.Errorf("filterSQL(%+v) unexpectedly succeeded", c.filter)
		} else {
			requireReportKey(t, err, c.key)
		}
	}

	coerceCases := []struct {
		name string
		col  Column
		in   any
		want any
	}{
		{"string", Column{Type: TypeString}, "abc", "abc"},
		{"number int float", Column{Type: TypeNumber}, 42.0, int64(42)},
		{"number float", Column{Type: TypeNumber}, 1.5, 1.5},
		{"number int string", Column{Type: TypeNumber}, " 42 ", int64(42)},
		{"number float string", Column{Type: TypeNumber}, " 1.25 ", 1.25},
		{"time date", Column{Type: TypeTime}, "2026-01-02", time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)},
		{"time space layout", Column{Type: TypeTime}, "2026-01-02 03:04:05", time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)},
		{"bool true string", Column{Type: TypeBool}, "TRUE", true},
		{"bool zero", Column{Type: TypeBool}, 0.0, false},
		{"bool one", Column{Type: TypeBool}, 1.0, true},
		{"bool false string", Column{Type: TypeBool}, "false", false},
	}
	for _, c := range coerceCases {
		got, err := coerce(c.col, c.in)
		if err != nil {
			t.Errorf("coerce %s: %v", c.name, err)
			continue
		}
		if c.name == "time date" || c.name == "time space layout" {
			if tm, ok := got.(time.Time); !ok || !tm.Equal(c.want.(time.Time)) {
				t.Errorf("coerce %s = %#v, want %#v", c.name, got, c.want)
			}
			continue
		}
		if got != c.want {
			t.Errorf("coerce %s = %#v, want %#v", c.name, got, c.want)
		}
	}

	badCoerce := []struct {
		col Column
		in  any
	}{
		{Column{Type: TypeString}, 123},
		{Column{Type: TypeString}, strings.Repeat("x", maxStrLen+1)},
		{Column{Type: TypeNumber}, math.NaN()},
		{Column{Type: TypeNumber}, math.Inf(1)},
		{Column{Type: TypeNumber}, "bad"},
		{Column{Type: TypeNumber}, "NaN"},
		{Column{Type: TypeNumber}, true},
		{Column{Type: TypeTime}, "not-time"},
		{Column{Type: TypeTime}, 123},
		{Column{Type: TypeBool}, "maybe"},
		{Column{Type: TypeBool}, 2.0},
		{Column{Type: "unknown"}, "x"},
	}
	for _, c := range badCoerce {
		if got, err := coerce(c.col, c.in); err == nil {
			t.Errorf("coerce(%+v, %#v) unexpectedly succeeded: %#v", c.col, c.in, got)
		} else {
			requireReportKey(t, err, "report.filter_value_type_mismatch")
		}
	}

	for input, want := range map[string]time.Time{
		"2026-01-02":                time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC),
		"2026-01-02T03:04:05Z":      time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
		"2026-01-02T03:04:05+08:00": time.Date(2026, 1, 1, 19, 4, 5, 0, time.UTC),
		"2026-01-02 03:04:05":       time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
	} {
		got, ok := parseTime(input)
		if !ok || !got.Equal(want) || got.Location() != time.UTC {
			t.Errorf("parseTime(%q) = %s, %v; want %s UTC", input, got, ok, want)
		}
	}
	if _, ok := parseTime("bad"); ok {
		t.Fatal("parseTime(bad) should fail")
	}
}

func TestReportCompareHelpers(t *testing.T) {
	tg := reportTarget(t)
	date := func(s string) time.Time {
		tm, ok := parseTime(s)
		if !ok {
			t.Fatalf("bad test date %q", s)
		}
		return tm
	}

	_, win := currentWindow(tg, []Filter{
		{Column: "amount", Op: ">=", Value: "1"},
		{Column: "created_at", Op: ">=", Value: "2026-01-02"},
		{Column: "created_at", Op: ">", Value: "2026-01-03"},
		{Column: "created_at", Op: "<=", Value: "2026-01-15"},
		{Column: "created_at", Op: "<", Value: "2026-01-12"},
	})
	if win == nil || !win.lo.Equal(date("2026-01-03")) || !win.hi.Equal(date("2026-01-12")) {
		t.Fatalf("intersection window = %+v", win)
	}
	// 前一列只有下界没有上界，跳到后一列有完整窗口的时间列。
	col, win := currentWindow(tg, []Filter{
		{Column: "paid_at", Op: ">=", Value: "2026-01-01"},
		{Column: "created_at", Op: "between", Value: []any{"2026-01-01", "2026-01-05"}},
	})
	if col != "created_at" || win == nil || !win.lo.Equal(date("2026-01-01")) || !win.hi.Equal(date("2026-01-05")) {
		t.Fatalf("between window = %q, %+v", col, win)
	}
	noWindow := [][]Filter{
		{{Column: "created_at", Op: ">=", Value: "2026-01-01"}},
		{{Column: "created_at", Op: "<=", Value: "2026-01-01"}},
		{{Column: "created_at", Op: ">=", Value: "2026-01-02"}, {Column: "created_at", Op: "<=", Value: "2026-01-02"}},
		{{Column: "created_at", Op: ">=", Value: "bad"}, {Column: "created_at", Op: "<=", Value: "2026-01-02"}},
		{{Column: "created_at", Op: "between", Value: []any{"2026-01-02", "2026-01-01"}}},
		{{Column: "created_at", Op: "between", Value: []any{"2026-01-01"}}},
		{{Column: "amount", Op: "between", Value: []any{"1", "2"}}},
		{{Column: "created_at", Op: "=", Value: "2026-01-02"}},
		{{Column: "missing", Op: ">=", Value: "2026-01-01"}, {Column: "missing", Op: "<=", Value: "2026-01-02"}},
	}
	for i, filters := range noWindow {
		if col, win := currentWindow(tg, filters); win != nil {
			t.Errorf("no-window case %d returned %q, %+v", i, col, win)
		}
	}

	original := []Filter{
		{Column: "created_at", Op: ">=", Value: "2026-01-01T00:00:00Z"},
		{Column: "created_at", Op: "between", Value: []any{"2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z"}},
		{Column: "remark", Op: "=", Value: "keep"},
		{Column: "created_at", Op: "like", Value: "untouched"},
		{Column: "created_at", Op: "=", Value: "2026-01-02T00:00:00Z"},
	}
	shifted := shiftWindowFilters(original, "created_at", &timeWindow{lo: date("2026-01-01"), hi: date("2026-01-03")}, ComparePeriod)
	if shifted[0].Value != "2025-12-30T00:00:00Z" {
		t.Fatalf("period shifted lower bound = %#v", shifted[0].Value)
	}
	if arr, ok := shifted[1].Value.([]any); !ok || arr[0] != "2025-12-30T00:00:00Z" || arr[1] != "2026-01-01T00:00:00Z" {
		t.Fatalf("period shifted between = %#v", shifted[1].Value)
	}
	if shifted[2].Value != "keep" || shifted[3].Value != "untouched" || shifted[4].Value != "2026-01-02T00:00:00Z" {
		t.Fatalf("non-window filters changed: %#v", shifted)
	}
	if original[0].Value != "2026-01-01T00:00:00Z" {
		t.Fatal("shiftWindowFilters mutated input slice")
	}
	shifted = shiftWindowFilters(original, "created_at", &timeWindow{lo: date("2026-01-01"), hi: date("2026-01-03")}, CompareYear)
	if shifted[0].Value != "2025-01-01T00:00:00Z" {
		t.Fatalf("year shifted lower bound = %#v", shifted[0].Value)
	}
	if arr, ok := shifted[1].Value.([]any); !ok || arr[0] != "2025-01-01T00:00:00Z" || arr[1] != "2025-01-03T00:00:00Z" {
		t.Fatalf("year shifted between = %#v", shifted[1].Value)
	}

	info := compareInfo(ComparePeriod, 120, 100, false)
	if info.Mode != ComparePeriod || info.Current != 120 || info.Previous != nil || info.DeltaPct != nil {
		t.Fatalf("compare without previous = %+v", info)
	}
	info = compareInfo(ComparePeriod, 120, 100, true)
	if info.Previous == nil || *info.Previous != 100 || info.DeltaPct == nil || *info.DeltaPct != 20 {
		t.Fatalf("compare +20%% = %+v", info)
	}
	info = compareInfo(CompareYear, 1, 3, true)
	if info.DeltaPct == nil || *info.DeltaPct != -66.7 {
		t.Fatalf("compare -66.7%% = %+v", info)
	}
	info = compareInfo(ComparePeriod, -50, -100, true)
	if info.DeltaPct == nil || *info.DeltaPct != 50 {
		t.Fatalf("compare negative previous = %+v", info)
	}
	info = compareInfo(ComparePeriod, 10, 0, true)
	if info.Previous == nil || *info.Previous != 0 || info.DeltaPct != nil {
		t.Fatalf("compare zero previous = %+v", info)
	}

	for _, c := range []struct {
		res   *Result
		val   float64
		found bool
	}{
		{nil, 0, false},
		{&Result{}, 0, false},
		{&Result{Rows: []map[string]any{{"m0": int64(0)}}}, 0, true},
		{&Result{Rows: []map[string]any{{"m0": 1.5}}}, 1.5, true},
		{&Result{Rows: []map[string]any{{"m0": nil}}}, 0, false},
		{&Result{Rows: []map[string]any{{"m0": "1"}}}, 0, false},
		{&Result{Rows: []map[string]any{{"other": 1}}}, 0, false},
	} {
		got, ok := firstMeasure(c.res)
		if ok != c.found || got != c.val {
			t.Errorf("firstMeasure(%+v) = %v, %v; want %v, %v", c.res, got, ok, c.val, c.found)
		}
	}
}

func TestReportConfigValidation(t *testing.T) {
	var strict struct {
		X int `json:"x"`
	}
	if err := decodeStrict("", &strict); err != nil || strict.X != 0 {
		t.Fatalf("decodeStrict empty = %+v, %v", strict, err)
	}
	if err := decodeStrict(`{"x":1}`, &strict); err != nil || strict.X != 1 {
		t.Fatalf("decodeStrict valid = %+v, %v", strict, err)
	}
	if err := decodeStrict(`{"x":1,"unknown":2}`, &strict); err == nil {
		t.Fatal("decodeStrict should reject unknown fields")
	}
	if err := decodeStrict(`{bad`, &strict); err == nil {
		t.Fatal("decodeStrict should reject malformed JSON")
	}

	for _, sec := range []int{0, minRefreshSec, maxRefreshSec} {
		if err := validateRefreshSec(sec); err != nil {
			t.Errorf("validateRefreshSec(%d) = %v, want nil", sec, err)
		}
	}
	for _, sec := range []int{-1, 1, minRefreshSec - 1, maxRefreshSec + 1} {
		requireReportKey(t, validateRefreshSec(sec), "report.refresh_interval_invalid")
	}
	if _, err := encodeJSON(ReportConfig{RefreshSec: 1}); err == nil {
		t.Fatal("encodeJSON invalid report refresh should fail")
	} else {
		requireReportKey(t, err, "report.refresh_interval_invalid")
	}
	if s, err := encodeJSON(ReportConfig{RefreshSec: 5}); err != nil || !strings.Contains(s, `"refreshSec":5`) {
		t.Fatalf("encodeJSON valid = %q, %v", s, err)
	}
	if s, err := encodeJSON(map[string]int{"x": 1}); err != nil || s != `{"x":1}` {
		t.Fatalf("encodeJSON map = %q, %v", s, err)
	}

	if !badText("", 5, true) || badText("", 5, false) || !badText("   ", 5, true) {
		t.Fatal("badText required/empty checks wrong")
	}
	if badText("abc", 3, false) || !badText("abcd", 3, false) || !badText("中文测试", 3, false) {
		t.Fatal("badText length checks wrong")
	}

	if err := validateColors(nil); err != nil {
		t.Fatalf("empty colors: %v", err)
	}
	validColors := []string{"chart-1", "primary", "success"}
	if err := validateColors(validColors); err != nil {
		t.Fatalf("valid colors: %v", err)
	}
	requireReportKey(t, validateColors([]string{"red"}), "report.color_token_required")
	requireReportKey(t, validateColors(make([]string, 13)), "report.color_too_many")

	spec := func(nd, nm int) Spec {
		return Spec{Dimensions: make([]Dim, nd), Measures: make([]Measure, nm)}
	}
	for _, c := range []struct {
		typ string
		sp  Spec
		key string
	}{
		{ChartBar, spec(1, 1), ""},
		{ChartLine, spec(1, 1), ""},
		{ChartArea, spec(1, 1), ""},
		{ChartBar, spec(0, 1), "report.chart_axes_required"},
		{ChartBar, spec(1, 0), "report.chart_axes_required"},
		{ChartPie, spec(1, 1), ""},
		{ChartPie, spec(2, 1), "report.pie_axes_required"},
		{ChartPie, spec(1, 2), "report.pie_axes_required"},
		{ChartMetric, spec(0, 1), ""},
		{ChartMetric, spec(1, 1), "report.metric_measure_required"},
		{ChartMetric, spec(0, 2), "report.metric_measure_required"},
		{ChartTable, spec(1, 0), ""},
		{ChartTable, spec(0, 0), "report.table_columns_required"},
		{"radar", spec(1, 1), "report.chart_type_invalid"},
	} {
		err := validateChartShape(c.typ, c.sp)
		if c.key == "" {
			if err != nil {
				t.Errorf("validateChartShape(%s, %+v) = %v, want nil", c.typ, c.sp, err)
			}
		} else {
			requireReportKey(t, err, c.key)
		}
	}

	validItems := []ScreenItem{
		{ChartID: "c1", X: 0, Y: 0, W: 6, H: 4, Title: "标题"},
		{ChartID: "c2", X: 6, Y: 0, W: 6, H: 4}, // 紧贴边界不算重叠
	}
	if err := validateScreenItems(validItems); err != nil {
		t.Fatalf("valid screen items: %v", err)
	}
	geometryBad := []ScreenItem{
		{ChartID: "", W: 1, H: 1},
		{ChartID: "c", W: 0, H: 1},
		{ChartID: "c", W: 1, H: 0},
		{ChartID: "c", X: -1, W: 1, H: 1},
		{ChartID: "c", Y: -1, W: 1, H: 1},
		{ChartID: "c", X: 20, W: 5, H: 1},
		{ChartID: "c", Y: 199, W: 1, H: 2},
	}
	for _, item := range geometryBad {
		requireReportKey(t, validateScreenItems([]ScreenItem{item}), "report.screen_layout_overflow")
	}
	requireReportKey(t, validateScreenItems([]ScreenItem{
		{ChartID: "c", W: 1, H: 1, Title: strings.Repeat("字", 101)},
	}), "report.widget_title_too_long")
	requireReportKey(t, validateScreenItems([]ScreenItem{
		{ChartID: "c1", X: 0, Y: 0, W: 5, H: 5},
		{ChartID: "c2", X: 4, Y: 4, W: 2, H: 2},
	}), "report.screen_widgets_overlap")
	requireReportKey(t, validateScreenItems(make([]ScreenItem, maxScreenItems+1)), "report.screen_widgets_too_many")

	if got := asciiName("报表 a.csv\té"); got != "__ a.csv__" {
		t.Fatalf("asciiName = %q", got)
	}
	if got := urlEscape("a b/c"); got != "a%20b%2Fc" {
		t.Fatalf("urlEscape = %q", got)
	}
	for _, mode := range []string{CompareOff, ComparePeriod, CompareYear} {
		if !compareModes[mode] {
			t.Errorf("compareModes missing %q", mode)
		}
	}
	if compareModes["other"] {
		t.Fatal("compareModes unexpectedly allows other")
	}
}
