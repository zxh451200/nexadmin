package codegen

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestCodegenIdentifiersAndNaming(t *testing.T) {
	for _, s := range []string{"user", "user_name", "a", strings.Repeat("a", 48)} {
		if err := ValidIdent(s); err != nil {
			t.Errorf("ValidIdent(%q) = %v", s, err)
		}
	}
	for _, s := range []string{"", "User", "1user", "user-name", "user name", strings.Repeat("a", 49)} {
		if err := ValidIdent(s); err == nil {
			t.Errorf("ValidIdent(%q) unexpectedly succeeded", s)
		}
	}

	if err := ValidTable("biz_order"); err != nil {
		t.Fatalf("ValidTable(biz_order) = %v", err)
	}
	for _, s := range []string{"sys_user", "plg_demo", "biz_order_migrations", "gorm_migrations"} {
		if err := ValidTable(s); err == nil {
			t.Errorf("ValidTable(%q) unexpectedly succeeded", s)
		}
	}
	for _, s := range []string{"SYS_USER", "plg_demo", "biz_x_migrations", "gorm_migrations", "schema_migrations"} {
		if !IsFrameworkTable(s) {
			t.Errorf("IsFrameworkTable(%q) = false, want true", s)
		}
	}
	if IsFrameworkTable("biz_order") {
		t.Fatal("biz_order should not be a framework table")
	}

	for _, s := range []string{"order", "article", "user2"} {
		if err := ValidModule(s); err != nil {
			t.Errorf("ValidModule(%q) = %v", s, err)
		}
	}
	for _, s := range []string{"", "Order", "sys_order", "plg_order", "core", "user", "service", "type", strings.Repeat("a", 32)} {
		if err := ValidModule(s); err == nil {
			t.Errorf("ValidModule(%q) unexpectedly succeeded", s)
		}
	}
	for _, s := range []string{"example.com/app", "github.com/acme/nexadmin"} {
		if err := ValidGoModule(s); err != nil {
			t.Errorf("ValidGoModule(%q) = %v", s, err)
		}
	}
	for _, s := range []string{"", "https://example.com/app", "a/../b", "Example.com/app", strings.Repeat("a", 101)} {
		if err := ValidGoModule(s); err == nil {
			t.Errorf("ValidGoModule(%q) unexpectedly succeeded", s)
		}
	}

	if got, want := Pascal("owner_id"), "OwnerID"; got != want {
		t.Errorf("Pascal = %q, want %q", got, want)
	}
	if got, want := Pascal("user_url"), "UserURL"; got != want {
		t.Errorf("Pascal = %q, want %q", got, want)
	}
	if got, want := Camel("published_at"), "publishedAt"; got != want {
		t.Errorf("Camel = %q, want %q", got, want)
	}
	if got, want := Title("published_at"), "Published At"; got != want {
		t.Errorf("Title = %q, want %q", got, want)
	}
	for in, want := range map[string]string{
		"article": "articles", "box": "boxes", "class": "classes", "church": "churches",
		"category": "categories", "boy": "boys",
	} {
		if got := Plural(in); got != want {
			t.Errorf("Plural(%q) = %q, want %q", in, got, want)
		}
	}
	comment := "  第一行\n第二行\t`代码`\u2028结束  "
	if got, want := sanitizeComment(comment), "第一行 第二行 '代码' 结束"; got != want {
		t.Errorf("sanitizeComment = %q, want %q", got, want)
	}
	if got := sanitizeComment(strings.Repeat("字", 70)); len([]rune(got)) != 60 {
		t.Errorf("sanitizeComment length = %d, want 60", len([]rune(got)))
	}
}

func validTableDef() TableDef {
	return TableDef{
		Name:       "order",
		Tenant:     true,
		SoftDelete: true,
		Migration:  "12",
		Fields: []FieldDef{
			{Name: "title", Kind: KindString, Length: 80, Required: true, Comment: " 标题\n备注 "},
			{Name: "status", Kind: KindString, Dict: "order_status", Comment: "状态"},
			{Name: "price", Kind: KindFloat},
			{Name: "paid", Kind: KindBool},
		},
	}
}

func TestCodegenTableDefinitionAndMigrations(t *testing.T) {
	d := validTableDef()
	td, err := d.normalize()
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if td.table != "biz_order" || td.number != "012" || !td.tenant || !td.softDelete {
		t.Fatalf("normalized table = %+v", td)
	}
	if len(td.fields) != 4 || td.fields[0].length != 80 || td.fields[1].length != 64 || td.fields[1].dict != "order_status" {
		t.Fatalf("normalized fields = %+v", td.fields)
	}
	if td.fields[0].comment != "标题 备注" {
		t.Fatalf("field comment = %q", td.fields[0].comment)
	}

	raw := td.rawColumns()
	if len(raw) != 9 || raw[0].Name != "id" || !raw[0].PrimaryKey || raw[1].Name != "tenant_id" || raw[1].Nullable {
		t.Fatalf("raw columns head = %+v", raw[:2])
	}
	status := raw[3]
	if status.Name != "status" || status.Nullable || !status.HasDefault || status.Dict != "order_status" {
		t.Fatalf("dict raw column = %+v", status)
	}
	if raw[len(raw)-1].Name != "deleted_at" || !raw[len(raw)-1].Nullable {
		t.Fatalf("soft delete column = %+v", raw[len(raw)-1])
	}

	files := td.migrations()
	if len(files) != 3 {
		t.Fatalf("migration count = %d, want 3", len(files))
	}
	for _, f := range files {
		if !validOutPath(f.Path) || f.Lang != "sql" {
			t.Errorf("migration file = %+v", f)
		}
	}
	byEngine := map[string]string{}
	for _, f := range files {
		parts := strings.Split(f.Path, "/")
		byEngine[parts[2]] = f.Content
	}
	mysql := byEngine["mysql"]
	for _, want := range []string{
		"CREATE TABLE biz_order (", "tenant_id BIGINT NOT NULL", "title VARCHAR(80) NOT NULL",
		"status VARCHAR(64) NOT NULL DEFAULT ''", "price DOUBLE NOT NULL DEFAULT 0",
		"paid TINYINT(1) NOT NULL DEFAULT 0", "deleted_at DATETIME(3) NULL",
		"CREATE INDEX idx_biz_order_tenant ON biz_order (tenant_id)",
	} {
		if !strings.Contains(mysql, want) {
			t.Errorf("mysql migration missing %q:\n%s", want, mysql)
		}
	}
	postgres := byEngine["postgres"]
	for _, want := range []string{
		"price DOUBLE PRECISION NOT NULL DEFAULT 0", "paid BOOLEAN NOT NULL DEFAULT FALSE",
		"created_at TIMESTAMP(3) NOT NULL", "deleted_at TIMESTAMP(3) NULL",
	} {
		if !strings.Contains(postgres, want) {
			t.Errorf("postgres migration missing %q:\n%s", want, postgres)
		}
	}

	defaultTable := validTableDef()
	defaultTable.Name = "biz_order"
	defaultTable.Migration = ""
	defaultTable.Fields[0].Required = false
	td, err = defaultTable.normalize()
	if err != nil || td.table != "biz_order" || td.number != "001" {
		t.Fatalf("default migration number = %+v, %v", td, err)
	}
	if !strings.Contains(td.migrationSQL("mysql"), "VARCHAR(80) NULL") {
		t.Fatal("optional string field should be nullable")
	}

	invalid := []TableDef{
		{Name: "Bad-Name", Fields: []FieldDef{{Name: "name", Kind: KindString}}},
		{Name: "order"},
		{Name: "order", Migration: "abc", Fields: []FieldDef{{Name: "name", Kind: KindString}}},
		{Name: "order", Migration: "000", Fields: []FieldDef{{Name: "name", Kind: KindString}}},
		{Name: "order", Migration: "12345", Fields: []FieldDef{{Name: "name", Kind: KindString}}},
		{Name: "order", Fields: make([]FieldDef, maxDefFields+1)},
		{Name: "order", Fields: []FieldDef{{Name: "id", Kind: KindInt}}},
		{Name: "order", Fields: []FieldDef{{Name: "Bad", Kind: KindString}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindString}, {Name: "name", Kind: KindString}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: "json"}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindString, Length: maxVarchar + 1}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindString, Dict: "Bad-Dict"}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindString, Dict: "status", Length: 10}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindInt, Dict: "status"}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindInt, Length: 10}}},
		{Name: "order", Fields: []FieldDef{{Name: "name", Kind: KindInt, Required: true}}},
		{Name: "x_migrations", Fields: []FieldDef{{Name: "name", Kind: KindString}}},
	}
	for _, d := range invalid {
		if td, err := d.normalize(); err == nil {
			t.Errorf("normalize(%+v) unexpectedly succeeded: %+v", d, td)
		}
	}
}

func TestCodegenClassifyAndAnalyze(t *testing.T) {
	classifyCases := []struct {
		raw  RawColumn
		want Kind
	}{
		{RawColumn{Name: "id", TypeName: "BIGINT"}, KindInt},
		{RawColumn{Name: "user_id", TypeName: "bigint"}, KindID},
		{RawColumn{Name: "enabled", TypeName: "tinyint", FullType: "tinyint(1)"}, KindBool},
		{RawColumn{Name: "count", TypeName: "integer"}, KindInt},
		{RawColumn{Name: "score", TypeName: "double precision"}, KindFloat},
		{RawColumn{Name: "amount", TypeName: "numeric", FullType: "decimal(18,2)"}, KindDecimal},
		{RawColumn{Name: "name", TypeName: "varchar"}, KindString},
		{RawColumn{Name: "body", TypeName: "jsonb"}, KindText},
		{RawColumn{Name: "day", TypeName: "date"}, KindDate},
		{RawColumn{Name: "at", TypeName: "timestamptz"}, KindDateTime},
		{RawColumn{Name: "blob", TypeName: "bytea"}, KindNone},
	}
	for _, c := range classifyCases {
		if got := classify(c.raw); got != c.want {
			t.Errorf("classify(%+v) = %q, want %q", c.raw, got, c.want)
		}
	}

	raw := []RawColumn{
		{Name: "id", TypeName: "bigint", PrimaryKey: true},
		{Name: "tenant_id", TypeName: "bigint"},
		{Name: "parent_id", TypeName: "bigint"},
		{Name: "name", TypeName: "varchar", Length: 64, Nullable: true, Comment: "名称\n"},
		{Name: "created_at", TypeName: "datetime"},
		{Name: "updated_at", TypeName: "datetime"},
	}
	a, err := analyze("biz_category", raw)
	if err != nil {
		t.Fatalf("analyze: %v", err)
	}
	if a.Shape != ShapeTenant || !a.Tenant || !a.Tree || len(a.Cols) != len(raw) {
		t.Fatalf("analysis = %+v", a)
	}
	if !a.Cols[0].PrimaryKey || a.Cols[0].Kind != KindInt || a.Cols[2].Kind != KindID || a.Cols[3].Comment != "名称" {
		t.Fatalf("analysis columns = %+v", a.Cols)
	}

	bad := [][]RawColumn{
		nil,
		make([]RawColumn, 201),
		{{Name: "id", TypeName: "int", PrimaryKey: true}},
		{{Name: "id", TypeName: "bigint"}},
		{
			{Name: "id", TypeName: "bigint", PrimaryKey: true},
			{Name: "tenant_id", TypeName: "int"},
		},
	}
	for i, columns := range bad {
		if _, err := analyze("biz_bad", columns); err == nil {
			t.Errorf("analyze bad case %d unexpectedly succeeded", i)
		}
	}
	if _, err := analyze("sys_user", raw); err == nil {
		t.Fatal("analyze framework table unexpectedly succeeded")
	}

	tables := businessTables([]string{"biz_order", "sys_user", "biz_order", "Bad", "plg_demo", "biz_item"})
	if got, want := strings.Join(tables, ","), "biz_item,biz_order"; got != want {
		t.Fatalf("businessTables = %q, want %q", got, want)
	}
}

func stringColumnInfo() ColumnInfo {
	return ColumnInfo{Name: "title", Kind: KindString, Supported: true, Length: 32, Nullable: true}
}

func TestCodegenColumnConfigValidation(t *testing.T) {
	col := stringColumnInfo()
	cfg, err := validateColumnCfg(&col, ColumnConfig{Name: "title", Query: true, Form: true, Label: " 标题 "})
	if err != nil {
		t.Fatalf("validateColumnCfg defaults: %v", err)
	}
	if cfg.QueryOp != "like" || cfg.Control != "input" || cfg.Label != "标题" {
		t.Fatalf("validated defaults = %+v", cfg)
	}

	dictCfg, err := validateColumnCfg(&col, ColumnConfig{Name: "title", Form: true, Control: "dict", Dict: "order_status", MaxLength: 32})
	if err != nil || dictCfg.Control != "dict" || dictCfg.Dict != "order_status" {
		t.Fatalf("dict cfg = %+v, %v", dictCfg, err)
	}

	boolCol := ColumnInfo{Name: "paid", Kind: KindBool, Supported: true}
	if cfg, err := validateColumnCfg(&boolCol, ColumnConfig{Name: "paid", Form: true, Control: "switch", DefaultValue: "true"}); err != nil || cfg.Control != "switch" {
		t.Fatalf("bool cfg = %+v, %v", cfg, err)
	}
	intCol := ColumnInfo{Name: "count", Kind: KindInt, Supported: true}
	if cfg, err := validateColumnCfg(&intCol, ColumnConfig{Name: "count", Query: true, QueryOp: "between", Form: true, Control: "number", DefaultValue: "10"}); err != nil || cfg.QueryOp != "between" {
		t.Fatalf("int cfg = %+v, %v", cfg, err)
	}
	dateCol := ColumnInfo{Name: "day", Kind: KindDate, Supported: true}
	if _, err := validateColumnCfg(&dateCol, ColumnConfig{Name: "day", Form: true, Required: true, Control: "date", DefaultValue: "2026-01-02"}); err != nil {
		t.Fatalf("date cfg: %v", err)
	}

	bad := []struct {
		col ColumnInfo
		cfg ColumnConfig
	}{
		{boolCol, ColumnConfig{Name: "paid", Query: true, QueryOp: "ne"}},
		{intCol, ColumnConfig{Name: "count", Query: true, QueryOp: "like"}},
		{intCol, ColumnConfig{Name: "count", Required: true}},
		{col, ColumnConfig{Name: "title", Required: true}},
		{col, ColumnConfig{Name: "title", Form: true, Required: true, Control: "switch"}},
		{intCol, ColumnConfig{Name: "count", Query: true, QueryOp: "like"}},
		{intCol, ColumnConfig{Name: "count", Form: true, Control: "dict", Dict: "status"}},
		{intCol, ColumnConfig{Name: "count", Form: true, MinLength: 1}},
		{intCol, ColumnConfig{Name: "count", Form: true, Pattern: "[0-9]+"}},
		{col, ColumnConfig{Name: "title", Form: true, Control: "dict", Dict: "Bad-Dict"}},
		{col, ColumnConfig{Name: "title", MaxLength: 40}},
		{col, ColumnConfig{Name: "title", MinLength: 10, MaxLength: 5}},
		{col, ColumnConfig{Name: "title", Pattern: "a,b"}},
		{col, ColumnConfig{Name: "title", Pattern: "("}},
		{col, ColumnConfig{Name: "title", DefaultValue: strings.Repeat("x", 33)}},
		{col, ColumnConfig{Name: "title", MinLength: 5, DefaultValue: "abc"}},
		{col, ColumnConfig{Name: "title", Pattern: "^[0-9]+$", DefaultValue: "abc"}},
		{boolCol, ColumnConfig{Name: "paid", Form: true, Control: "switch", DefaultValue: "yes"}},
		{intCol, ColumnConfig{Name: "count", Form: true, Required: true, Control: "number", DefaultValue: "bad"}},
		{ColumnInfo{Name: "price", Kind: KindFloat, Supported: true}, ColumnConfig{Name: "price", Form: true, Required: true, Control: "number", DefaultValue: "bad"}},
		{ColumnInfo{Name: "amount", Kind: KindDecimal, Supported: true}, ColumnConfig{Name: "amount", Form: true, Required: true, Control: "number", DefaultValue: "1.2.3"}},
	}
	for _, c := range bad {
		if got, err := validateColumnCfg(&c.col, c.cfg); err == nil {
			t.Errorf("validateColumnCfg(%+v, %+v) unexpectedly succeeded: %+v", c.col, c.cfg, got)
		}
	}
}

func TestCodegenBuildSpecAndSubSpec(t *testing.T) {
	a := &Analysis{
		Table: "biz_order", Shape: ShapeTenant, Tenant: true, SoftDelete: true,
		Cols: []ColumnInfo{
			{Name: "id", Kind: KindInt, PrimaryKey: true, System: true, Supported: true},
			{Name: "tenant_id", Kind: KindID, System: true, Supported: true},
			{Name: "title", Kind: KindString, Supported: true, Length: 64, Nullable: true},
			{Name: "amount", Kind: KindDecimal, Supported: true, Precision: 18, Scale: 2},
			{Name: "created_at", Kind: KindDateTime, System: true, Supported: true},
		},
	}
	cfg := []ColumnConfig{
		{Name: "amount", List: true, Query: true, QueryOp: "between", Form: true, Required: true, Control: "number", Sort: 1},
		{Name: "title", List: true, Query: true, QueryOp: "like", Form: true, Control: "input", Sort: 2, Label: "标题"},
	}
	s, err := buildSpec(a, "example.com/app", "order", "", cfg)
	if err != nil {
		t.Fatalf("buildSpec: %v", err)
	}
	if s.Profile != ProfileFull || s.Module != "order" || s.Pascal != "Order" || s.Plural != "orders" ||
		s.Table != "biz_order" || s.Shape != ShapeTenant || !s.Tenant || !s.SoftDelete || !s.HasBackend() || !s.HasFrontend() {
		t.Fatalf("spec = %+v", s)
	}
	if len(s.Fields) != 2 || s.Fields[0].Name != "amount" || s.Fields[1].Name != "title" {
		t.Fatalf("sorted fields = %+v", s.Fields)
	}
	if s.Fields[0].GoType != "string" || s.Fields[1].GoType != "string" || s.Fields[1].TSType != "string" {
		t.Fatalf("field types = %+v", s.Fields)
	}
	if s.HasFormTime() || s.HasTimeList() || s.TreeLabel() != "title" {
		t.Fatalf("spec helper results wrong: %+v", s)
	}

	if _, err := buildSpec(a, "example.com/app", "order", "bad", nil); err == nil {
		t.Fatal("invalid profile unexpectedly succeeded")
	}
	if _, err := buildSpec(a, "example.com/app", "Bad", "", nil); err == nil {
		t.Fatal("invalid module unexpectedly succeeded")
	}
	duplicate := []ColumnConfig{{Name: "title"}, {Name: "title"}}
	if _, err := buildSpec(a, "example.com/app", "order", "", duplicate); err == nil {
		t.Fatal("duplicate config unexpectedly succeeded")
	}
	unknown := []ColumnConfig{{Name: "missing"}}
	if _, err := buildSpec(a, "example.com/app", "order", "", unknown); err == nil {
		t.Fatal("unknown column config unexpectedly succeeded")
	}
	systemCfg := []ColumnConfig{{Name: "id", List: true}}
	if _, err := buildSpec(a, "example.com/app", "order", "", systemCfg); err == nil {
		t.Fatal("system column config unexpectedly succeeded")
	}
	many := make([]ColumnConfig, 201)
	if _, err := buildSpec(a, "example.com/app", "order", "", many); err == nil {
		t.Fatal("too many configs unexpectedly succeeded")
	}

	subA := &Analysis{
		Table: "biz_order_item", Shape: ShapeTenant, Tenant: true,
		Cols: []ColumnInfo{
			{Name: "id", Kind: KindInt, PrimaryKey: true, System: true, Supported: true},
			{Name: "order_id", Kind: KindID, Supported: true},
			{Name: "name", Kind: KindString, Supported: true, Length: 64, Nullable: true},
			{Name: "qty", Kind: KindInt, Supported: true},
			{Name: "created_at", Kind: KindDateTime, System: true, Supported: true},
		},
	}
	sub, err := buildSubSpec(subA, "order_id", []ColumnConfig{
		{Name: "name", Form: true, Required: true, Control: "input"},
		{Name: "qty", Form: true, Control: "number"},
	}, "Order")
	if err != nil {
		t.Fatalf("buildSubSpec: %v", err)
	}
	if sub.Table != "biz_order_item" || sub.Pascal != "Item" || sub.JSONPlural != "items" ||
		sub.FK != "order_id" || sub.FKPascal != "OrderID" || !sub.Tenant || len(sub.Fields) != 2 {
		t.Fatalf("sub spec = %+v", sub)
	}
	if !sub.HasStamps() || !sub.HasStringForm() || !sub.FormFields()[0].Form || sub.HasDecimal() {
		t.Fatalf("sub helpers wrong: %+v", sub)
	}
	if _, err := buildSubSpec(subA, "Bad", nil, "Order"); err == nil {
		t.Fatal("invalid fk unexpectedly succeeded")
	}
	if _, err := buildSubSpec(subA, "name", nil, "Order"); err == nil {
		t.Fatal("non-ID fk unexpectedly succeeded")
	}
	tree := *subA
	tree.Tree = true
	if _, err := buildSubSpec(&tree, "order_id", nil, "Order"); err == nil {
		t.Fatal("tree table sub spec unexpectedly succeeded")
	}
}

func TestCodegenRenderHelpersAndZip(t *testing.T) {
	validPaths := []string{
		"internal/modules/order/handler.go",
		"web/src/pages/order/OrderPage.tsx",
		"migrations/business/mysql/001_biz_order.sql",
	}
	for _, p := range validPaths {
		if !validOutPath(p) {
			t.Errorf("validOutPath(%q) = false", p)
		}
	}
	invalidPaths := []string{
		"", "../secret", "internal/modules/Bad/x.go", "internal/modules/order/../../x.go",
		"internal/modules/order/x.go/", "migrations/business/oracle/001_biz_order.sql",
		"migrations/business/mysql/01_biz_order.sql",
	}
	for _, p := range invalidPaths {
		if validOutPath(p) {
			t.Errorf("validOutPath(%q) = true", p)
		}
	}

	if got, want := tsStr("a'b\\c\n<>"), `'a\'b\\c\u000a\u003c\u003e'`; got != want {
		t.Errorf("tsStr = %q, want %q", got, want)
	}

	f := Field{
		Name: "title", Kind: KindString, Title: "Title", Required: true,
		MinLength: 2, MaxLength: 20, MaxLen: 32, DefaultValue: "abc",
	}
	if got := bindTag(f); got != ` binding:"required,min=2,max=20"` {
		t.Errorf("bindTag = %q", got)
	}
	if minLength(Field{Required: true}) != 1 || minLength(Field{MinLength: 3}) != 3 {
		t.Error("minLength wrong")
	}
	if maxLength(Field{Kind: KindString, MaxLen: 32}) != 32 || maxLength(Field{MaxLength: 10, MaxLen: 32}) != 10 {
		t.Error("maxLength wrong")
	}
	if got := formEmpty(Field{Kind: KindBool, DefaultValue: "1"}); got != "true" {
		t.Errorf("formEmpty bool = %q", got)
	}
	if got := formEmpty(Field{Kind: KindString, DefaultValue: "it's"}); got != `'it\'s'` {
		t.Errorf("formEmpty string = %q", got)
	}
	if got := formEmpty(Field{}); got != "''" {
		t.Errorf("formEmpty default = %q", got)
	}

	queryTypes := map[Kind]string{
		KindInt: "*int64", KindFloat: "*float64", KindDecimal: "*string", KindID: "*idgen.ID",
		KindBool: "*bool", KindDate: "*time.Time", KindString: "string",
	}
	for kind, want := range queryTypes {
		if got := queryType(Field{Kind: kind}); got != want {
			t.Errorf("queryType(%s) = %q, want %q", kind, got, want)
		}
	}
	for in, want := range map[string]string{"ne": "Neq", "gt": "Gt", "ge": "Gte", "lt": "Lt", "le": "Lte", "eq": "Eq", "like": "Eq"} {
		if got := clauseOp(in); got != want {
			t.Errorf("clauseOp(%q) = %q, want %q", in, got, want)
		}
	}
	for in, want := range map[string]string{"ne": "!==", "gt": ">", "ge": ">=", "lt": "<", "le": "<=", "eq": "==="} {
		if got := jsOp(in); got != want {
			t.Errorf("jsOp(%q) = %q, want %q", in, got, want)
		}
	}

	dict := Field{Kind: KindString, Control: "dict", Dict: "order_status", Title: "状态"}
	if !dict.IsDict() || mockValue(dict, 1) != "'disabled'" || mockValue(dict, 2) != "'active'" {
		t.Errorf("dict mock values wrong: %q / %q", mockValue(dict, 1), mockValue(dict, 2))
	}
	if got, want := mockValue(Field{Kind: KindInt}, 3), "30"; got != want {
		t.Errorf("mockValue int = %q, want %q", got, want)
	}
	if mockEmpty(Field{Kind: KindInt, Nullable: true}) != "null" || mockEmpty(Field{Kind: KindInt}) != "0" {
		t.Error("mockEmpty int wrong")
	}
	if got := (Field{Label: "名称", Comment: "注释", Title: "Title"}).LabelZh(); got != "名称" {
		t.Errorf("LabelZh with label = %q", got)
	}
	if got := (Field{Comment: "注释", Title: "Title"}).LabelZh(); got != "注释" {
		t.Errorf("LabelZh with comment = %q", got)
	}

	s := &Spec{Module: "order", Tree: true, Fields: []Field{{Name: "title", Camel: "title", Title: "Title", Kind: KindString, Form: true, Required: true}}}
	zh := localeJSON(s, true)
	if !strings.Contains(zh, `"description": "管理 Order"`) {
		t.Fatalf("localeJSON zh unexpected: %s", zh)
	}
	if !strings.Contains(zh, `"titleRequired": "Title不能为空"`) || !strings.Contains(zh, `"treeRoot": "（根节点）"`) {
		t.Fatalf("localeJSON zh fields unexpected: %s", zh)
	}
	en := localeJSON(s, false)
	if !strings.Contains(en, `"description": "Manage order"`) || !strings.Contains(en, `"titleRequired": "Title is required"`) {
		t.Fatalf("localeJSON en unexpected: %s", en)
	}

	out := &Output{Files: []File{{Path: "internal/modules/order/readme.txt", Content: "hello"}, {Path: "../bad", Content: "x"}}}
	if _, err := out.Zip(); err == nil {
		t.Fatal("Zip with unsafe path unexpectedly succeeded")
	}
	out.Files = out.Files[:1]
	raw, err := out.Zip()
	if err != nil {
		t.Fatalf("Zip: %v", err)
	}
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil || len(zr.File) != 1 || zr.File[0].Name != "internal/modules/order/readme.txt" {
		t.Fatalf("zip entries = %+v, %v", zr.File, err)
	}
}
