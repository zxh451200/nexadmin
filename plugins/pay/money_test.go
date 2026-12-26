package pay

import "testing"

func TestMulBpHalfEven(t *testing.T) {
	cases := []struct {
		name       string
		amount, bp int64
		want       int64
	}{
		{"整百基点", 10000, 100, 100},
		{"非恰好舍入", 12345, 250, 309},
		{"0.5 舍入到偶数 0", 1, 5000, 0},
		{"1.5 舍入到偶数 2", 3, 5000, 2},
		{"2.5 舍入到偶数 2", 5, 5000, 2},
		{"3.5 舍入到偶数 4", 7, 5000, 4},
		{"负数 -1.5 舍入到 -2", -3, 5000, -2},
		{"负数 -2.5 舍入到 -2", -5, 5000, -2},
		{"大额不溢出", 999999999999, 33, 3300000000},
		{"零金额", 0, 300, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := MulBp(c.amount, c.bp); got != c.want {
				t.Fatalf("MulBp(%d, %d) = %d, want %d", c.amount, c.bp, got, c.want)
			}
		})
	}
}

func TestFxConvert(t *testing.T) {
	cases := []struct {
		name         string
		amount, rate int64
		want         int64
	}{
		{"1.5 倍汇率", 100, 1500000, 150},
		{"恰好 1.5 舍入到偶数 2", 3, 500000, 2},
		{"负数 -1.5 舍入到 -2", -3, 500000, -2},
		{"非整除舍入", 12345, 1234567, 15241},
		{"大额 .5 舍入到偶数", 999999999, 1500000, 1499999998},
		{"同币种原值", 10000, FxUnity, 10000},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := FxConvert(c.amount, c.rate); got != c.want {
				t.Fatalf("FxConvert(%d, %d) = %d, want %d", c.amount, c.rate, got, c.want)
			}
		})
	}
}

func TestFeeOf(t *testing.T) {
	if got := feeOf(10000, nil); got != 0 {
		t.Fatalf("无规则手续费应为 0，实得 %d", got)
	}
	cases := []struct {
		name   string
		amount int64
		rule   *CommissionRule
		want   int64
	}{
		{"按比例", 10000, &CommissionRule{RateBp: 100}, 100},
		{"比例加固定", 10000, &CommissionRule{RateBp: 100, FixedMinor: 50}, 150},
		{"比例舍入后加固定", 999, &CommissionRule{RateBp: 100, FixedMinor: 50}, 60},
		{"仅固定", 10000, &CommissionRule{FixedMinor: 30}, 30},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := feeOf(c.amount, c.rule); got != c.want {
				t.Fatalf("feeOf(%d, %+v) = %d, want %d", c.amount, c.rule, got, c.want)
			}
		})
	}
}

func TestFeeRefundOfCappedAtPaidFee(t *testing.T) {
	rule := &CommissionRule{RateBp: 100}
	if got := feeRefundOf(15000, rule, 200); got != 150 {
		t.Fatalf("部分退款手续费应为 150，实得 %d", got)
	}
	if got := feeRefundOf(50000, rule, 200); got != 200 {
		t.Fatalf("全额退款手续费不得超过已收 200，实得 %d", got)
	}
	if got := feeRefundOf(15000, nil, 200); got != 0 {
		t.Fatalf("无规则退款手续费应为 0，实得 %d", got)
	}
}

func TestNormalizeFx(t *testing.T) {
	cases := []struct {
		name         string
		fx           int64
		amountOrig   int64
		origCurrency string
		currency     string
		wantFx       int64
		wantOrig     int64
		wantCur      string
		wantErr      bool
	}{
		{"同币种缺省汇率 1", 0, 0, "CNY", "CNY", FxUnity, 0, "", false},
		{"原币种留空按同币种", 0, 0, "", "CNY", FxUnity, 0, "", false},
		{"同币种带原金额拒绝", 0, 100, "CNY", "CNY", 0, 0, "", true},
		{"外币缺汇率拒绝", 0, 100, "USD", "CNY", 0, 0, "", true},
		{"外币负汇率拒绝", -1, 100, "USD", "CNY", 0, 0, "", true},
		{"外币正常", 7000000, 123, "USD", "CNY", 7000000, 123, "USD", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			fx, orig, cur, err := normalizeFx(c.fx, c.amountOrig, c.origCurrency, c.currency)
			if (err != nil) != c.wantErr {
				t.Fatalf("normalizeFx err = %v, wantErr %v", err, c.wantErr)
			}
			if c.wantErr {
				return
			}
			if fx != c.wantFx || orig != c.wantOrig || cur != c.wantCur {
				t.Fatalf("normalizeFx = (%d, %d, %q), want (%d, %d, %q)",
					fx, orig, cur, c.wantFx, c.wantOrig, c.wantCur)
			}
		})
	}
}

func TestMinorFromYuan(t *testing.T) {
	cases := []struct {
		in   string
		want int64
		ok   bool
	}{
		{"12.34", 1234, true},
		{"0.5", 50, true},
		{"1", 100, true},
		{"-1.2", -120, true},
		{".5", 50, true},
		{"", 0, false},
		{"1.234", 0, false},
		{"abc", 0, false},
	}
	for _, c := range cases {
		got, ok := minorFromYuan(c.in)
		if ok != c.ok || got != c.want {
			t.Fatalf("minorFromYuan(%q) = (%d, %v), want (%d, %v)", c.in, got, ok, c.want, c.ok)
		}
	}
}
