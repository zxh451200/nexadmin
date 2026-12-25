package notifytemplate

import "testing"

func TestTemplateTableName(t *testing.T) {
	if got := (Template{}).TableName(); got != "sys_notify_template" {
		t.Fatalf("TableName() = %q, want sys_notify_template", got)
	}
}

func TestEscapeLike(t *testing.T) {
	cases := map[string]string{
		"plain":      "plain",
		"50%_off":    `50\%\_off`,
		`back\slash`: `back\\slash`,
		"a%b_c\\d":   `a\%b\_c\\d`,
	}
	for in, want := range cases {
		if got := escapeLike(in); got != want {
			t.Errorf("escapeLike(%q) = %q, want %q", in, got, want)
		}
	}
}
