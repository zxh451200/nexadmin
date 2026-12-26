package mqtt

import (
	"context"
	"testing"

	"nexadmin/plugins/devicehub/driver"
)

func TestMQTTDecodePayload(t *testing.T) {
	cases := []struct {
		raw  string
		want driver.Value
	}{
		{`{"v":1.5}`, driver.Value{Num: 1.5}},
		{`{"v":"1.5"}`, driver.Value{Num: 1.5}},
		{`{"v":"  padded  "}`, driver.Value{Str: "padded"}},
		{`{"v":true}`, driver.Value{Num: 1}},
		{`{"v":false}`, driver.Value{Num: 0}},
		{`{"v":null}`, driver.Value{}},
		{`{"v":{}}`, driver.Value{}},
		{`12.5`, driver.Value{Num: 12.5}},
		{`  42  `, driver.Value{Num: 42}},
		{`hello world`, driver.Value{Str: "hello world"}},
		{`  hello  `, driver.Value{Str: "hello"}},
		{``, driver.Value{}},
		{`   `, driver.Value{}},
		{`{"x":1}`, driver.Value{Str: `{"x":1}`}},
		{`{bad`, driver.Value{Str: `{bad`}},
	}
	for _, c := range cases {
		if got := decodePayload([]byte(c.raw)); got != c.want {
			t.Errorf("decodePayload(%q) = %+v, want %+v", c.raw, got, c.want)
		}
	}
}

func TestMQTTClientConfigAndURL(t *testing.T) {
	d, err := newClient(" broker:1883 ", nil)
	if err != nil {
		t.Fatalf("newClient default: %v", err)
	}
	c := d.(*client)
	if c.endpoint != "broker:1883" || c.prefix != "devicehub/up" ||
		c.cfg.OfflineAfterSeconds != 60 || c.UpstreamPrefix() != "devicehub/up" {
		t.Fatalf("default mqtt client = endpoint=%q prefix=%q cfg=%+v", c.endpoint, c.prefix, c.cfg)
	}
	if c.lastMsgAt.IsZero() {
		t.Fatal("lastMsgAt should start at creation time")
	}
	if got := c.brokerURL(); got != "tcp://broker:1883" {
		t.Fatalf("brokerURL default scheme = %q", got)
	}

	d, err = newClient("mqtts://broker:8883", []byte(`{"username":"u","password":"p","upstreamPrefix":" /custom/ ","offlineAfterSeconds":15}`))
	if err != nil {
		t.Fatalf("newClient custom: %v", err)
	}
	c = d.(*client)
	if c.endpoint != "mqtts://broker:8883" || c.prefix != "/custom" ||
		c.cfg.Username != "u" || c.cfg.Password != "p" || c.cfg.OfflineAfterSeconds != 15 {
		t.Fatalf("custom mqtt client = endpoint=%q prefix=%q cfg=%+v", c.endpoint, c.prefix, c.cfg)
	}
	if got := c.brokerURL(); got != "mqtts://broker:8883" {
		t.Fatalf("brokerURL explicit scheme = %q", got)
	}

	// 尚未建连时的只读/写入失败路径不需要网络。
	if err := c.Ping(); err == nil {
		t.Fatal("Ping without connection should fail")
	}
	if _, err := c.Read(context.TODO(), "x", "float32"); err == nil {
		t.Fatal("Read on push driver should fail")
	}
}
