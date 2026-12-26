package modbus

import (
	"testing"

	"nexadmin/plugins/devicehub/driver"
)

func TestModbusConfigParsing(t *testing.T) {
	raw := parseConfigRaw([]byte(`{"unitId":7,"pollIntervalMs":250,"timeoutMs":1000}`))
	if raw.UnitID != 7 || raw.PollIntervalMs != 250 || raw.TimeoutMs != 1000 {
		t.Fatalf("parseConfigRaw = %+v", raw)
	}
	if got := parseConfigRaw([]byte(`{bad`)); got != (Config{}) {
		t.Fatalf("bad JSON raw = %+v", got)
	}

	def := parseConfig(nil)
	if def.UnitID != 1 || def.PollIntervalMs != 5000 || def.TimeoutMs != 2000 {
		t.Fatalf("default config = %+v", def)
	}
	if got := parseConfig([]byte(`{bad`)); got != def {
		t.Fatalf("bad JSON defaults = %+v", got)
	}
	if got := parseConfig([]byte(`{"unitId":0,"pollIntervalMs":-1,"timeoutMs":0}`)); got != def {
		t.Fatalf("non-positive defaults = %+v", got)
	}
	custom := parseConfig([]byte(`{"unitId":9,"pollIntervalMs":100,"timeoutMs":300}`))
	if custom.UnitID != 9 || custom.PollIntervalMs != 100 || custom.TimeoutMs != 300 {
		t.Fatalf("custom config = %+v", custom)
	}
}

func TestModbusAddressParsing(t *testing.T) {
	cases := []struct {
		in     string
		prefix string
		offset uint16
		ok     bool
	}{
		{"hr:40001", "hr", 40000, true},
		{" HR:40001 ", "hr", 40000, true},
		{"ir:30001", "ir", 30000, true},
		{"co:1", "co", 0, true},
		{"di:1", "di", 0, true},
		{"hr:0x10B4", "hr", 4275, true},
		{"ir:0X1", "ir", 0, true},
		{"hr:0", "", 0, false},
		{"co:-1", "", 0, false},
		{"hr:abc", "", 0, false},
		{"hr:0x", "", 0, false},
		{"xx:1", "", 0, false},
		{"40001", "", 0, false},
		{"", "", 0, false},
	}
	for _, c := range cases {
		prefix, offset, err := addr(c.in)
		if c.ok {
			if err != nil || prefix != c.prefix || offset != c.offset {
				t.Errorf("addr(%q) = %q,%d,%v; want %q,%d,nil", c.in, prefix, offset, err, c.prefix, c.offset)
			}
		} else if err == nil {
			t.Errorf("addr(%q) unexpectedly succeeded: %q,%d", c.in, prefix, offset)
		}
	}
}

func TestModbusDecodeAndRegisterCount(t *testing.T) {
	cases := []struct {
		dt   string
		raw  []byte
		want driver.Value
	}{
		{"bool", []byte{0}, driver.Value{Num: 0}},
		{"bool", []byte{1}, driver.Value{Num: 1}},
		{"int16", []byte{0xFF, 0xFE}, driver.Value{Num: -2}},
		{"uint16", []byte{0xFF, 0xFF}, driver.Value{Num: 65535}},
		{"int32", []byte{0xFF, 0xFF, 0xFF, 0xFF}, driver.Value{Num: -1}},
		{"float32", []byte{0x3F, 0xC0, 0x00, 0x00}, driver.Value{Num: 1.5}},
		{"", []byte{0x3F, 0xC0, 0x00, 0x00}, driver.Value{Num: 1.5}},
	}
	for _, c := range cases {
		got, err := decode(c.dt, c.raw)
		if err != nil || got != c.want {
			t.Errorf("decode(%q,%v) = %+v,%v; want %+v", c.dt, c.raw, got, err, c.want)
		}
	}
	for _, c := range []struct {
		dt  string
		raw []byte
	}{
		{"bool", nil},
		{"int16", []byte{1}},
		{"uint16", []byte{1}},
		{"int32", []byte{1, 2}},
		{"float32", []byte{1, 2}},
	} {
		if _, err := decode(c.dt, c.raw); err == nil {
			t.Errorf("decode(%q, short) should fail", c.dt)
		}
	}
	if _, err := decode("float64", make([]byte, 4)); err == nil {
		t.Fatal("unknown data type should fail")
	}

	for dt, want := range map[string]uint16{
		"bool": 1, "int16": 1, "uint16": 1, "int32": 2, "float32": 2, "unknown": 2,
	} {
		if got := regsOf(dt); got != want {
			t.Errorf("regsOf(%q) = %d, want %d", dt, got, want)
		}
	}
}
