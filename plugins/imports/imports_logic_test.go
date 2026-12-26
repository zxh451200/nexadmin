package imports

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"unicode/utf16"
)

func decodeCSV(t *testing.T, data []byte) [][]string {
	t.Helper()
	data = bytes.TrimPrefix(data, []byte(utf8BOM))
	records, err := csv.NewReader(bytes.NewReader(data)).ReadAll()
	if err != nil {
		t.Fatalf("read csv: %v\n%s", err, data)
	}
	return records
}

func TestImportTemplateAndDisplayWidth(t *testing.T) {
	src := Source{
		Name:  "demo",
		Title: "示例",
		Columns: []Column{
			{Key: "name", Label: "姓名", Required: true, Example: "张三"},
			{Key: "age", Label: "年龄", Example: "18"},
		},
	}

	raw := BuildTemplateCSV(context.Background(), src)
	if !bytes.HasPrefix(raw, []byte(utf8BOM)) {
		t.Fatal("template csv should start with UTF-8 BOM")
	}
	records := decodeCSV(t, raw)
	if len(records) != 2 {
		t.Fatalf("template rows = %d, want 2", len(records))
	}
	if strings.Join(records[0], ",") != "姓名(必填),年龄" || strings.Join(records[1], ",") != "张三,18" {
		t.Fatalf("template csv = %#v", records)
	}

	xlsx, err := BuildTemplateXLSX(context.Background(), src)
	if err != nil {
		t.Fatalf("BuildTemplateXLSX: %v", err)
	}
	rows, err := ParseUpload(src, xlsx, "模板.XLSX")
	if err != nil {
		t.Fatalf("ParseUpload xlsx template: %v", err)
	}
	if len(rows) != 1 || rows[0]["name"] != "张三" || rows[0]["age"] != "18" {
		t.Fatalf("xlsx template parsed rows = %#v", rows)
	}

	for in, want := range map[string]int{
		"":     0,
		"abc":  3,
		"中文":   4,
		"中a文":  5,
		"ｗｉｄｅ": 8,
	} {
		if got := displayWidth(in); got != want {
			t.Errorf("displayWidth(%q) = %d, want %d", in, got, want)
		}
	}
}

func TestParseCSVMappingAndExtraColumns(t *testing.T) {
	withExtra := Source{
		Name: "contacts",
		Columns: []Column{
			{Key: "name", Label: "姓名", Required: true, Aliases: []string{"Name"}},
			{Key: "age", Label: "年龄"},
		},
		ExtraKey: "extra",
	}
	input := utf8BOM + " 姓名(必填) ,年龄,备注\n 张三 , 18 , VIP \n,,,\nName,20,老客户\n"
	rows, err := ParseUpload(withExtra, []byte(input), "contacts.csv")
	if err != nil {
		t.Fatalf("ParseUpload: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("rows = %d, want 2 (blank row skipped): %#v", len(rows), rows)
	}
	if rows[0]["name"] != "张三" || rows[0]["age"] != "18" {
		t.Fatalf("row 0 = %#v", rows[0])
	}
	var extra map[string]string
	if err := json.Unmarshal([]byte(rows[0]["extra"]), &extra); err != nil || extra["备注"] != "VIP" {
		t.Fatalf("row 0 extra = %q, %v", rows[0]["extra"], err)
	}
	if rows[1]["name"] != "Name" || rows[1]["age"] != "20" {
		t.Fatalf("alias header row = %#v", rows[1])
	}

	// 未声明 ExtraKey 时，未识别的列直接丢弃。
	withExtra.ExtraKey = ""
	rows, err = ParseUpload(withExtra, []byte(input), "contacts.csv")
	if err != nil {
		t.Fatalf("ParseUpload without extra: %v", err)
	}
	if _, ok := rows[0]["extra"]; ok || len(rows[0]) != 2 {
		t.Fatalf("unexpected extra column when ExtraKey empty: %#v", rows[0])
	}
}

func TestParseCSVUTF16AndLimits(t *testing.T) {
	src := Source{Name: "demo", Columns: []Column{{Key: "name", Label: "姓名"}}}
	text := "姓名,年龄\n张三,18\n"
	units := utf16.Encode([]rune(text))
	buf := &bytes.Buffer{}
	buf.Write([]byte{0xFF, 0xFE}) // UTF-16LE BOM
	for _, u := range units {
		buf.WriteByte(byte(u))
		buf.WriteByte(byte(u >> 8))
	}
	rows, err := ParseUpload(src, buf.Bytes(), "utf16.csv")
	if err != nil || len(rows) != 1 || rows[0]["name"] != "张三" {
		t.Fatalf("ParseUpload UTF-16 = %#v, %v", rows, err)
	}

	if _, err := ParseUpload(src, nil, "empty.csv"); err == nil {
		t.Fatal("empty csv should fail")
	}
	if _, err := ParseUpload(src, []byte("姓名\n\""), "bad.csv"); err == nil {
		t.Fatal("malformed csv should fail")
	}

	tooMany := "姓名\n" + strings.Repeat("x\n", AsyncMaxRows+1)
	if _, err := ParseUpload(src, []byte(tooMany), "big.csv"); !errors.Is(err, ErrTooManyRows) {
		t.Fatalf("oversized csv error = %v, want ErrTooManyRows", err)
	}
}

func TestImportErrorAndRetryCSV(t *testing.T) {
	src := Source{
		Name: "demo",
		Columns: []Column{
			{Key: "name", Label: "姓名", Required: true},
			{Key: "age", Label: "年龄"},
		},
	}
	errs := []RowError{
		{Row: 2, Key: "name", Message: "=bad", Data: map[string]string{"name": "=cmd", "age": " 18 "}},
		{Row: 3, Key: "name", Message: "missing"}, // 没有原始数据，修复文件里跳过
	}

	retry := BuildRetryCSV(context.Background(), src, errs)
	if !bytes.HasPrefix(retry, []byte(utf8BOM)) {
		t.Fatal("retry csv should start with UTF-8 BOM")
	}
	got := decodeCSV(t, retry)
	if len(got) != 2 {
		t.Fatalf("retry rows = %#v", got)
	}
	if strings.Join(got[0], ",") != "姓名(必填),年龄" || strings.Join(got[1], ",") != "'=cmd, 18 " {
		t.Fatalf("retry csv = %#v", got)
	}

	report := BuildErrorsCSV([]RowError{
		{Row: 3, Key: "=SUM(A1)", Message: "@cmd"},
		{Row: 4, Key: "age", Message: "普通错误"},
	})
	got = decodeCSV(t, report)
	if len(got) != 3 || strings.Join(got[0], ",") != "row,key,message" {
		t.Fatalf("errors csv header = %#v", got)
	}
	if strings.Join(got[1], ",") != "3,'=SUM(A1),'@cmd" || strings.Join(got[2], ",") != "4,age,普通错误" {
		t.Fatalf("errors csv rows = %#v", got)
	}

	cases := map[string]string{
		"":        "",
		"普通":      "普通",
		"=1+1":    "'=1+1",
		"+1":      "'+1",
		"-1":      "'-1",
		"@x":      "'@x",
		"\t=1":    "'\t=1",
		"\r=1":    "'\r=1",
		"middle=": "middle=",
	}
	for in, want := range cases {
		if got := csvCell(in); got != want {
			t.Errorf("csvCell(%q) = %q, want %q", in, got, want)
		}
	}
}
