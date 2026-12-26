package opcua

import (
	"testing"

	"github.com/gopcua/opcua/ua"

	"nexadmin/plugins/devicehub/driver"
)

func TestOPCUASecurityMode(t *testing.T) {
	for in, want := range map[string]ua.MessageSecurityMode{
		"":                     ua.MessageSecurityModeNone,
		"None":                 ua.MessageSecurityModeNone,
		"none":                 ua.MessageSecurityModeNone,
		" sign ":               ua.MessageSecurityModeSign,
		"SIGN":                 ua.MessageSecurityModeSign,
		"signandencrypt":       ua.MessageSecurityModeSignAndEncrypt,
		" SignAndEncrypt ":     ua.MessageSecurityModeSignAndEncrypt,
		"unknown-policy-value": ua.MessageSecurityModeNone,
	} {
		if got := securityMode(in); got != want {
			t.Errorf("securityMode(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestOPCUAVariantToValue(t *testing.T) {
	if got := variantToValue(nil); got != (driver.Value{}) {
		t.Fatalf("variantToValue(nil) = %+v", got)
	}
	cases := []struct {
		in   any
		want driver.Value
	}{
		{true, driver.Value{Num: 1}},
		{false, driver.Value{Num: 0}},
		{float32(1.5), driver.Value{Num: 1.5}},
		{float64(2.5), driver.Value{Num: 2.5}},
		{int8(-8), driver.Value{Num: -8}},
		{int16(-16), driver.Value{Num: -16}},
		{int32(-32), driver.Value{Num: -32}},
		{int64(-64), driver.Value{Num: -64}},
		{uint8(8), driver.Value{Num: 8}},
		{uint16(16), driver.Value{Num: 16}},
		{uint32(32), driver.Value{Num: 32}},
		{uint64(64), driver.Value{Num: 64}},
		{"hello", driver.Value{Str: "hello"}},
	}
	for _, c := range cases {
		v, err := ua.NewVariant(c.in)
		if err != nil {
			t.Fatalf("ua.NewVariant(%#v): %v", c.in, err)
		}
		if got := variantToValue(v); got != c.want {
			t.Errorf("variantToValue(%#v) = %+v, want %+v", c.in, got, c.want)
		}
	}

	list, err := ua.NewVariant([]int16{1, 2})
	if err != nil {
		t.Fatalf("variant list: %v", err)
	}
	if got, want := variantToValue(list), (driver.Value{Str: "[1 2]"}); got != want {
		t.Fatalf("variant list = %+v, want %+v", got, want)
	}
}

func TestOPCUAClientConfigDefaults(t *testing.T) {
	d, err := New(" opc.tcp://127.0.0.1:4840 ", nil)
	if err != nil {
		t.Fatalf("New default: %v", err)
	}
	s, ok := d.(*session)
	if !ok {
		t.Fatalf("New returned %T", d)
	}
	if s.endpoint != "opc.tcp://127.0.0.1:4840" || s.cfg.SecurityPolicy != "None" ||
		s.cfg.PollIntervalMs != 5000 || s.cfg.TimeoutMs != 5000 {
		t.Fatalf("default opcua config = endpoint=%q cfg=%+v", s.endpoint, s.cfg)
	}

	d, err = New("opc.tcp://127.0.0.1:4840", []byte(`{"securityPolicy":"Sign","username":"u","password":"p","pollIntervalMs":100,"timeoutMs":300}`))
	if err != nil {
		t.Fatalf("New custom: %v", err)
	}
	s = d.(*session)
	if s.cfg.SecurityPolicy != "Sign" || s.cfg.Username != "u" || s.cfg.Password != "p" ||
		s.cfg.PollIntervalMs != 100 || s.cfg.TimeoutMs != 300 {
		t.Fatalf("custom opcua config = %+v", s.cfg)
	}
}
