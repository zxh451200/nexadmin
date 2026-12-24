package i18neditor

import "testing"

func TestSamePlaceholders(t *testing.T) {
	cases := []struct {
		name   string
		source string
		value  string
		want   bool
	}{
		{"plain ok", "Hello", "こんにちは", true},
		{"named ok reorder", "{name} and {count}", "{count} と {name}", true},
		{"named missing", "Hello {name}", "こんにちは", false},
		{"named duplicated", "Hello {name}", "{name} {name}", false},
		{"double brace ok", "{{user}}", "{{user}}", true},
		{"printf ok ordered", "%s has %d", "%s と %d", true},
		{"printf index changed", "%s has %d", "%2$d / %1$s", false},
		{"printf type changed", "count: %d", "数: %s", false},
		{"printf escape ignored", "100%% done", "100%% 完了", true},
		{"printf escape vs real", "100%%", "100%s", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := samePlaceholders(tc.source, tc.value); got != tc.want {
				t.Fatalf("samePlaceholders(%q, %q) = %v, want %v", tc.source, tc.value, got, tc.want)
			}
		})
	}
}
