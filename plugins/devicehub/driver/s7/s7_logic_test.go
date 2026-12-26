package s7

import "testing"

func TestS7ParseAddresses(t *testing.T) {
	cases := []struct {
		addr string
		want area
	}{
		{"DB1.DBX0.0", area{kind: 'd', db: 1, byte: 0, bit: 0, size: 1, wl: 1}},
		{"db10.dbx7.7", area{kind: 'd', db: 10, byte: 7, bit: 7, size: 1, wl: 1}},
		{"DB5.DBW20", area{kind: 'd', db: 5, byte: 20, bit: 0, size: 2, wl: 1}},
		{"DB1.DBD4", area{kind: 'd', db: 1, byte: 4, bit: 0, size: 4, wl: 1}},
		{" M0.0 ", area{kind: 'm', byte: 0, bit: 0, size: 1}},
		{"m10.5", area{kind: 'm', byte: 10, bit: 5, size: 1}},
		{"MB10", area{kind: 'm', byte: 10, size: 1}},
		{"MW10", area{kind: 'm', byte: 10, size: 2}},
		{"MD20", area{kind: 'm', byte: 20, size: 4}},
		{"I0.0", area{kind: 'i', byte: 0, bit: 0, size: 1}},
		{"QB0", area{kind: 'q', byte: 0, size: 1}},
		{"QW2", area{kind: 'q', byte: 2, size: 2}},
		{"T1", area{kind: 't', byte: 1, size: 2}},
		{"C1", area{kind: 'c', byte: 1, size: 2}},
	}
	for _, c := range cases {
		got, err := parse(c.addr, "")
		if err != nil {
			t.Errorf("parse(%q): %v", c.addr, err)
			continue
		}
		if got != c.want {
			t.Errorf("parse(%q) = %+v, want %+v", c.addr, got, c.want)
		}
	}

	bad := []string{
		"", "DB0.DBW0", "DB1", "DB1.DBW", "DB1.DBX0.8", "DB1.DBS0", "DB1.DBXa.0",
		"X0.0", "M-1", "M0.8", "M0.x", "MW", "T-1",
	}
	for _, addr := range bad {
		if got, err := parse(addr, ""); err == nil {
			t.Errorf("parse(%q) unexpectedly succeeded: %+v", addr, got)
		}
	}
}

func TestS7GetBit(t *testing.T) {
	b := byte(0xAA) // 1010 1010
	for pos, want := range []bool{false, true, false, true, false, true, false, true} {
		if got := getBit(b, uint(pos)); got != want {
			t.Errorf("getBit(0xAA,%d) = %v, want %v", pos, got, want)
		}
	}
}

func TestS7NewConfigDefaultsAndOverrides(t *testing.T) {
	d, err := New(" 127.0.0.1:102 ", nil)
	if err != nil {
		t.Fatalf("New default: %v", err)
	}
	s, ok := d.(*session)
	if !ok {
		t.Fatalf("New returned %T", d)
	}
	if s.cfg.Rack != 0 || s.cfg.Slot != 1 || s.cfg.PollIntervalMs != 5000 || s.cfg.TimeoutMs != 2000 {
		t.Fatalf("default s7 config = %+v", s.cfg)
	}

	d, err = New("127.0.0.1:102", []byte(`{"rack":1,"slot":2,"pollIntervalMs":100,"timeoutMs":300}`))
	if err != nil {
		t.Fatalf("New custom: %v", err)
	}
	s = d.(*session)
	if s.cfg.Rack != 1 || s.cfg.Slot != 2 || s.cfg.PollIntervalMs != 100 || s.cfg.TimeoutMs != 300 {
		t.Fatalf("custom s7 config = %+v", s.cfg)
	}

	d, err = New("127.0.0.1:102", []byte(`{"rack":1,"slot":2,"pollIntervalMs":-1,"timeoutMs":0}`))
	if err != nil {
		t.Fatalf("New fallback: %v", err)
	}
	s = d.(*session)
	if s.cfg.Rack != 1 || s.cfg.Slot != 2 || s.cfg.PollIntervalMs != 5000 || s.cfg.TimeoutMs != 2000 {
		t.Fatalf("fallback s7 config = %+v", s.cfg)
	}
}
