package pay

import (
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
)

func testPublicKeyPEM(t *testing.T, key *rsa.PrivateKey) string {
	t.Helper()
	der, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der}))
}

// alipay test helpers -------------------------------------------------------

func alipayTestForm(t *testing.T, key *rsa.PrivateKey, now time.Time) url.Values {
	t.Helper()
	form := url.Values{}
	form.Set("app_id", "app-1")
	form.Set("seller_id", "seller-1")
	form.Set("out_trade_no", "PAY1")
	form.Set("trade_no", "ALI-TXN-1")
	form.Set("trade_status", "TRADE_SUCCESS")
	form.Set("total_amount", "12.34")
	form.Set("notify_id", "notify-1")
	form.Set("notify_time", now.In(alipayLoc).Format(alipayTimeLayout))
	form.Set("sign", rsaSignSHA256(key, alipayCanonical(form, true)))
	form.Set("sign_type", "RSA2")
	return form
}

func callbackInput(channel string, form url.Values) CallbackInput {
	return CallbackInput{Channel: channel, Body: []byte(form.Encode())}
}

func TestAlipayVerifyCallback(t *testing.T) {
	key := testRSAKey(t)
	cfg := map[string]string{
		"alipayPublicKey": testPublicKeyPEM(t, key),
		"appId":           "app-1",
		"sellerId":        "seller-1",
	}

	t.Run("合法成功通知", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now())
		res, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg)
		if err != nil {
			t.Fatalf("合法通知验签失败: %v", err)
		}
		if !res.Paid || res.Failed {
			t.Fatalf("TRADE_SUCCESS 应判为支付成功，实得 %+v", res)
		}
		if res.PaymentNo != "PAY1" || res.ChannelTxnID != "ALI-TXN-1" || res.AmountMinor != 1234 {
			t.Fatalf("回调结果字段不符: %+v", res)
		}
	})

	t.Run("篡改金额后验签失败", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now())
		form.Set("total_amount", "0.01")
		if _, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg); err == nil {
			t.Fatal("篡改金额后应验签失败")
		}
	})

	t.Run("缺签名拒绝", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now())
		form.Del("sign")
		if _, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg); err == nil {
			t.Fatal("缺签名应拒绝")
		}
	})

	t.Run("拒绝 sign_type 降级", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now())
		// 按 RSA2 签名但声明 RSA：必须在验签前就被拒，不做降级兼容。
		form.Set("sign_type", "RSA")
		if _, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg); err == nil {
			t.Fatal("sign_type 非 RSA2 应拒绝")
		}
	})

	t.Run("app_id 不一致拒绝", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now())
		form.Set("app_id", "app-2")
		form.Set("sign", rsaSignSHA256(key, alipayCanonical(form, true)))
		if _, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg); err == nil {
			t.Fatal("app_id 与配置不一致应拒绝")
		}
	})

	t.Run("未来时间超窗按过期哨兵返回", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now().Add(CallbackClockSkew+2*time.Minute))
		_, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg)
		if err == nil || !errors.Is(err, errNotifyStale) {
			t.Fatalf("超前超过 %s 应返回 errNotifyStale，实得 %v", CallbackClockSkew, err)
		}
	})

	t.Run("过去的合法重投不拒收", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now().Add(-6*time.Hour))
		res, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg)
		if err != nil {
			t.Fatalf("支付宝过去的合法重投不应被时间窗拒绝: %v", err)
		}
		if !res.Paid {
			t.Fatalf("重投的 TRADE_SUCCESS 应判为支付成功，实得 %+v", res)
		}
	})

	t.Run("未知交易状态拒绝", func(t *testing.T) {
		form := alipayTestForm(t, key, time.Now())
		form.Set("trade_status", "SOMETHING_ELSE")
		form.Set("sign", rsaSignSHA256(key, alipayCanonical(form, true)))
		if _, err := (alipayProvider{}).VerifyCallback(callbackInput("alipay", form), cfg); err == nil {
			t.Fatal("未知 trade_status 应拒绝")
		}
	})
}

// epay test helpers ---------------------------------------------------------

func epayTestValues(t *testing.T, params map[string]string, key string) url.Values {
	t.Helper()
	copied := map[string]string{}
	for k, v := range params {
		copied[k] = v
	}
	copied["sign"] = epaySign(copied, key)
	copied["sign_type"] = "MD5"
	form := url.Values{}
	for k, v := range copied {
		form.Set(k, v)
	}
	return form
}

func epayBaseParams() map[string]string {
	return map[string]string{
		"pid":          "1001",
		"type":         "alipay",
		"out_trade_no": "PAY1",
		"trade_no":     "EPAY-TXN-1",
		"trade_status": "TRADE_SUCCESS",
		"money":        "12.34",
	}
}

func TestEpayVerifyCallback(t *testing.T) {
	const secret = "epay-secret"
	cfg := map[string]string{"key": secret}

	t.Run("合法成功通知", func(t *testing.T) {
		form := epayTestValues(t, epayBaseParams(), secret)
		res, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg)
		if err != nil {
			t.Fatalf("合法通知验签失败: %v", err)
		}
		if !res.Paid || res.PaymentNo != "PAY1" || res.ChannelTxnID != "EPAY-TXN-1" || res.AmountMinor != 1234 {
			t.Fatalf("回调结果不符: %+v", res)
		}
	})

	t.Run("篡改金额后验签失败", func(t *testing.T) {
		form := epayTestValues(t, epayBaseParams(), secret)
		form.Set("money", "0.01")
		if _, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg); err == nil {
			t.Fatal("篡改金额后应验签失败")
		}
	})

	t.Run("密钥不一致拒绝", func(t *testing.T) {
		form := epayTestValues(t, epayBaseParams(), "other-secret")
		if _, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg); err == nil {
			t.Fatal("错误密钥签出的通知应拒绝")
		}
	})

	t.Run("timestamp 过去超窗拒绝", func(t *testing.T) {
		params := epayBaseParams()
		params["timestamp"] = strconv.FormatInt(time.Now().Add(-CallbackClockSkew-time.Minute).Unix(), 10)
		form := epayTestValues(t, params, secret)
		if _, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg); err == nil {
			t.Fatal("timestamp 超过双向时间窗应拒绝")
		}
	})

	t.Run("timestamp 未来超窗拒绝", func(t *testing.T) {
		params := epayBaseParams()
		params["timestamp"] = strconv.FormatInt(time.Now().Add(CallbackClockSkew+time.Minute).Unix(), 10)
		form := epayTestValues(t, params, secret)
		if _, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg); err == nil {
			t.Fatal("未来 timestamp 超窗应拒绝")
		}
	})

	t.Run("time 历史业务时间不按过期拒收", func(t *testing.T) {
		params := epayBaseParams()
		params["time"] = time.Now().Add(-6 * time.Hour).In(epayBizLoc).Format("2006-01-02 15:04:05")
		form := epayTestValues(t, params, secret)
		res, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg)
		if err != nil {
			t.Fatalf("time 历史业务时间不应按过期拒绝: %v", err)
		}
		if !res.Paid {
			t.Fatalf("TRADE_SUCCESS 应判为支付成功，实得 %+v", res)
		}
	})

	t.Run("不存在 signature 字段的旧通知照常放行", func(t *testing.T) {
		form := epayTestValues(t, epayBaseParams(), secret)
		res, err := (epayProvider{}).VerifyCallback(callbackInput("epay", form), cfg)
		if err != nil || !res.Paid {
			t.Fatalf("无时间参数的旧通知应照常通过，res=%+v err=%v", res, err)
		}
	})
}

func TestParseEpayTime(t *testing.T) {
	sec := time.Now().Add(-time.Minute)
	cases := []struct {
		name string
		in   string
		want bool
	}{
		{"秒级时间戳", strconv.FormatInt(sec.Unix(), 10), true},
		{"毫秒级时间戳", strconv.FormatInt(sec.UnixMilli(), 10), true},
		{"业务时区格式", sec.In(epayBizLoc).Format("2006-01-02 15:04:05"), true},
		{"RFC3339", sec.Format(time.RFC3339), true},
		{"空串", "", false},
		{"不可解析", "yesterday", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, ok := parseEpayTime(c.in)
			if ok != c.want {
				t.Fatalf("parseEpayTime(%q) ok = %v, want %v", c.in, ok, c.want)
			}
		})
	}
}

func TestEpayNotifyStampSemantics(t *testing.T) {
	if raw, strict := epayNotifyStamp(url.Values{"timestamp": {"123"}}); raw != "123" || !strict {
		t.Fatalf("timestamp 应为 strict，实得 raw=%q strict=%v", raw, strict)
	}
	if raw, strict := epayNotifyStamp(url.Values{"time": {"2026-01-01 00:00:00"}}); raw == "" || strict {
		t.Fatalf("time 应为非 strict，实得 raw=%q strict=%v", raw, strict)
	}
	if raw, strict := epayNotifyStamp(url.Values{}); raw != "" || strict {
		t.Fatalf("无时间参数应返回空，实得 raw=%q strict=%v", raw, strict)
	}
	// 两者同时出现时 timestamp 优先，避免被宽松的 time 覆盖。
	if raw, strict := epayNotifyStamp(url.Values{"timestamp": {"1"}, "time": {"2"}}); raw != "1" || !strict {
		t.Fatalf("timestamp 应优先于 time，实得 raw=%q strict=%v", raw, strict)
	}
}

func TestAlipayCanonicalDropsSignAndEmpty(t *testing.T) {
	v := url.Values{}
	v.Set("sign", "SIG")
	v.Set("sign_type", "RSA2")
	v.Set("b", "2")
	v.Set("a", "1")
	v.Set("empty", "  ")
	got := alipayCanonical(v, true)
	if got != "a=1&b=2" {
		t.Fatalf("alipayCanonical(dropSignType) = %q, want %q", got, "a=1&b=2")
	}
	if got := alipayCanonical(v, false); !strings.Contains(got, "sign_type=RSA2") || strings.Contains(got, "sign=") {
		t.Fatalf("alipayCanonical(keepSignType) 不符合预期: %q", got)
	}
}
