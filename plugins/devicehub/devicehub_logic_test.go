package devicehub

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func decodeJSONMap(t *testing.T, raw string) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatalf("invalid JSON %q: %v", raw, err)
	}
	return out
}

func f64ptr(v float64) *float64 { return &v }

func TestDeviceConfigMaskAndMerge(t *testing.T) {
	if got := maskDeviceConfig(""); got != "" {
		t.Fatalf("empty config = %q", got)
	}
	noSecret := `{"host":"127.0.0.1","port":502}`
	if got := maskDeviceConfig(noSecret); got != noSecret {
		t.Fatalf("config without password should be unchanged: %q", got)
	}
	for _, unchanged := range []string{`{bad`, `null`, `[]`, `{"password":""}`, `{"password":null}`} {
		if got := maskDeviceConfig(unchanged); got != unchanged {
			t.Errorf("maskDeviceConfig(%q) = %q, want unchanged", unchanged, got)
		}
	}
	masked := maskDeviceConfig(`{"password":"real-secret","host":"h","port":502}`)
	out := decodeJSONMap(t, masked)
	if out["password"] != configSecretMask || out["host"] != "h" || out["port"] != float64(502) {
		t.Fatalf("masked config = %#v", out)
	}
	caseMasked := decodeJSONMap(t, maskDeviceConfig(`{"Password":"real","user":"u"}`))
	if caseMasked["Password"] != configSecretMask || caseMasked["user"] != "u" {
		t.Fatalf("case-insensitive password not masked: %#v", caseMasked)
	}
	numMasked := decodeJSONMap(t, maskDeviceConfig(`{"password":123}`))
	if numMasked["password"] != configSecretMask {
		t.Fatalf("non-string non-null password not masked: %#v", numMasked)
	}

	unchangedIncoming := `{"host":"h","password":"new-pass"}`
	if got := mergeMaskedConfig(unchangedIncoming, `{"password":"old"}`); got != unchangedIncoming {
		t.Fatalf("incoming without mask changed: %q", got)
	}
	restored := decodeJSONMap(t, mergeMaskedConfig(`{"Password":"***","host":"new"}`, `{"password":"old-secret"}`))
	if restored["Password"] != "old-secret" || restored["host"] != "new" {
		t.Fatalf("restored password = %#v", restored)
	}
	restoredCase := decodeJSONMap(t, mergeMaskedConfig(`{"password":"***"}`, `{"Password":"old-secret"}`))
	if restoredCase["password"] != "old-secret" {
		t.Fatalf("case-insensitive restore = %#v", restoredCase)
	}
	removed := decodeJSONMap(t, mergeMaskedConfig(`{"password":"***","host":"h"}`, `{"user":"u"}`))
	if _, ok := removed["password"]; ok || removed["host"] != "h" {
		t.Fatalf("mask without stored password should be deleted: %#v", removed)
	}
	removed = decodeJSONMap(t, mergeMaskedConfig(`{"password":"***"}`, `{bad`))
	if _, ok := removed["password"]; ok {
		t.Fatalf("malformed stored config should delete mask: %#v", removed)
	}
	removed = decodeJSONMap(t, mergeMaskedConfig(`{"password":"***"}`, `{"password":"***"}`))
	if _, ok := removed["password"]; ok {
		t.Fatalf("stored placeholder must not be restored: %#v", removed)
	}
	otherMask := `{"note":"***","password":"new"}`
	if got := mergeMaskedConfig(otherMask, `{"password":"old"}`); got != otherMask {
		t.Fatalf("mask marker outside password should not rewrite config: %q", got)
	}
	badIncoming := `{"password":"***",bad`
	if got := mergeMaskedConfig(badIncoming, `{"password":"old"}`); got != badIncoming {
		t.Fatalf("malformed incoming should be returned as-is: %q", got)
	}
}

func TestDeviceValidationSetsAndPolling(t *testing.T) {
	for _, p := range []string{"modbus-tcp", "modbus-rtu", "mqtt", "s7", "opcua"} {
		if !validProtocols[p] {
			t.Errorf("protocol %q missing", p)
		}
	}
	if validProtocols["modbus"] || validProtocols[""] {
		t.Fatal("unexpected protocol accepted")
	}
	for _, dt := range []string{"bool", "int16", "uint16", "int32", "float32"} {
		if !validDataTypes[dt] {
			t.Errorf("data type %q missing", dt)
		}
	}
	if validDataTypes["float64"] || validDataTypes[""] {
		t.Fatal("unexpected data type accepted")
	}

	def := 5 * time.Second
	if got := pollCycle(def, nil); got != def {
		t.Fatalf("pollCycle no points = %v", got)
	}
	if got := pollCycle(def, []Point{{PollMs: 0}, {PollMs: 2000}, {PollMs: -5}}); got != 2*time.Second {
		t.Fatalf("pollCycle min point = %v", got)
	}
	if got := pollCycle(def, []Point{{PollMs: 500}}); got != 500*time.Millisecond {
		t.Fatalf("pollCycle point = %v", got)
	}
	if got := pollCycle(100*time.Millisecond, []Point{{PollMs: 10}}); got != 200*time.Millisecond {
		t.Fatalf("pollCycle floor = %v", got)
	}
	if got := pollCycle(10*time.Second, []Point{{PollMs: 1}}); got != 200*time.Millisecond {
		t.Fatalf("pollCycle floor from point = %v", got)
	}

	if got := devicePollInterval(&Device{Config: `{"pollIntervalMs":2500}`}); got != 2500*time.Millisecond {
		t.Fatalf("devicePollInterval custom = %v", got)
	}
	for _, cfg := range []string{"", `{}`, `{bad`, `{"pollIntervalMs":-1}`} {
		if got := devicePollInterval(&Device{Config: cfg}); got != 5*time.Second {
			t.Errorf("devicePollInterval(%q) = %v, want 5s", cfg, got)
		}
	}
}

func TestDeviceHistoryHelpers(t *testing.T) {
	if got := historyStep(0); got != time.Second {
		t.Fatalf("historyStep(0) = %v", got)
	}
	if got := historyStep(800 * time.Second); got != time.Second {
		t.Fatalf("historyStep(800s) = %v", got)
	}
	if got := historyStep(801 * time.Second); got != 2*time.Second {
		t.Fatalf("historyStep(801s) = %v", got)
	}
	if got := historyStep(48 * time.Hour); got != 5*time.Minute {
		t.Fatalf("historyStep(48h) = %v", got)
	}
	if got := historyStep(10000 * time.Hour); got != 24*time.Hour {
		t.Fatalf("historyStep(huge) = %v", got)
	}
	for step, want := range map[time.Duration]string{
		24 * time.Hour:   "24h",
		2 * time.Hour:    "2h",
		90 * time.Minute: "90m",
		5 * time.Minute:  "5m",
		30 * time.Second: "30s",
	} {
		if got := historyIntervalLabel(step); got != want {
			t.Errorf("historyIntervalLabel(%v) = %q, want %q", step, got, want)
		}
	}

	base := time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)
	readings := []Reading{
		{TS: base.Add(10 * time.Second), NumValue: f64ptr(10)},
		{TS: base.Add(50 * time.Second), NumValue: f64ptr(30)},
		{TS: base.Add(60 * time.Second), NumValue: nil, StrValue: "ignore"},
		{TS: base.Add(60 * time.Second), NumValue: f64ptr(5)},
		{TS: base.Add(90 * time.Second), NumValue: f64ptr(-5)},
	}
	rows := downsampleHistory(readings, time.Minute)
	if len(rows) != 2 {
		t.Fatalf("downsample rows = %#v", rows)
	}
	if !rows[0].TS.Equal(base) || rows[0].Min != 10 || rows[0].Max != 30 || rows[0].Avg != 20 {
		t.Fatalf("bucket 0 = %+v", rows[0])
	}
	if !rows[1].TS.Equal(base.Add(time.Minute)) || rows[1].Min != -5 || rows[1].Max != 5 || rows[1].Avg != 0 {
		t.Fatalf("bucket 1 = %+v", rows[1])
	}
	if got := downsampleHistory(nil, time.Minute); got == nil || len(got) != 0 {
		t.Fatalf("downsample nil = %#v", got)
	}
}

func TestDeviceAlarmOpsAndRawValues(t *testing.T) {
	ops := []struct {
		op           string
		v, threshold float64
		want         bool
	}{
		{"gt", 2, 1, true}, {"gt", 1, 1, false},
		{"lt", 0, 1, true}, {"lt", 1, 1, false},
		{"ge", 1, 1, true}, {"ge", 0, 1, false},
		{"le", 1, 1, true}, {"le", 2, 1, false},
		{"eq", 1, 1, true}, {"eq", 1.1, 1, false},
		{"ne", 1.1, 1, true}, {"ne", 1, 1, false},
		{"unknown", 100, 0, false},
	}
	for _, c := range ops {
		if got := opMatches(c.op, c.v, c.threshold); got != c.want {
			t.Errorf("opMatches(%q,%v,%v) = %v, want %v", c.op, c.v, c.threshold, got, c.want)
		}
	}
	for op, want := range map[string]string{
		"gt": ">", "lt": "<", "ge": ">=", "le": "<=", "eq": "=", "ne": "≠", "other": "other",
	} {
		if got := opLabel(op); got != want {
			t.Errorf("opLabel(%q) = %q, want %q", op, got, want)
		}
	}
	if abs(-2.5) != 2.5 || abs(0) != 0 || abs(1.5) != 1.5 {
		t.Fatal("abs wrong")
	}
	for in, want := range map[string]float64{
		"12.5": 12.5, "-3": -3, "0": 0, "": 0, "bad": 0, " 1 ": 0,
	} {
		if got := rawValue(in); got != want {
			t.Errorf("rawValue(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestDeviceHistoryLabelAndJSONHelperSanity(t *testing.T) {
	if strings.TrimSpace(historyIntervalLabel(time.Hour)) != "1h" {
		t.Fatal("1h label unexpected")
	}
	var out struct {
		A int `json:"a"`
	}
	if err := jsonUnmarshal(`{"a":7}`, &out); err != nil || out.A != 7 {
		t.Fatalf("jsonUnmarshal = %+v, %v", out, err)
	}
}
