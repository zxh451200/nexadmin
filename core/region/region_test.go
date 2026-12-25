package region

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestLookupAndChildren(t *testing.T) {
	provs, ok, err := Children("")
	if err != nil || !ok || len(provs) != 34 {
		t.Fatalf("expected 34 provinces, got %d (ok=%v err=%v)", len(provs), ok, err)
	}
	// 省级列表只含直接节点
	for _, p := range provs {
		if len(p.Code) != 6 || !strings.HasSuffix(p.Code, "0000") {
			t.Fatalf("not a province code: %+v", p)
		}
	}

	name, ok := Name("110000")
	if !ok || name != "北京市" {
		t.Fatalf("Name(110000) = %q, %v", name, ok)
	}
	if _, ok := Name("999999"); ok {
		t.Fatal("unknown code must return ok=false from Name")
	}

	// 北京下应有市辖区（110100），且二级下挂三级区县。
	cities, ok, err := Children("110000")
	if err != nil || !ok || len(cities) == 0 {
		t.Fatalf("Children(110000): %d %v %v", len(cities), ok, err)
	}
	if _, ok, _ := Children("999999"); ok {
		t.Fatal("Children on unknown parent must return ok=false")
	}
}

func TestResolveFallsBackGracefully(t *testing.T) {
	if name, historical := Resolve("110000"); name != "北京市" || historical {
		t.Fatalf("Resolve current = %q %v", name, historical)
	}
	// 未知代码原样返回，避免老业务记录显示空白。
	if name, historical := Resolve("999999"); name != "999999" || historical {
		t.Fatalf("Resolve unknown = %q %v", name, historical)
	}
	if name, _ := Resolve("  "); name != "" {
		t.Fatalf("Resolve blank = %q", name)
	}
}

func TestCheckProvinceCityDistrictConsistency(t *testing.T) {
	cities, _, err := Children("110000")
	if err != nil || len(cities) == 0 {
		t.Fatalf("need Beijing children: %v", err)
	}
	city := cities[0].Code
	if err := Check("110000", "", ""); err != nil {
		t.Fatalf("province only should pass: %v", err)
	}
	if err := Check("110000", city, ""); err != nil {
		t.Fatalf("valid city under province should pass: %v", err)
	}
	if err := Check("310000", city, ""); err == nil {
		t.Fatal("city under another province must fail")
	}
	if err := Check("", "", "110101"); err == nil {
		t.Fatal("district without province must fail")
	}
	if err := Check("110000", "", "110101"); err == nil {
		t.Fatal("district without city must fail")
	}
}

func TestFromFlatFallbacksToProvinceWhenParentMissing(t *testing.T) {
	// 区县的中间级 110100 不在扁平表里时，应回退挂到省级 110000 下。
	raw, err := FromFlat(map[string]string{"110000": "北京市", "110101": "东城区"})
	if err != nil {
		t.Fatal(err)
	}
	var roots []*Node
	if err := json.Unmarshal(raw, &roots); err != nil {
		t.Fatal(err)
	}
	if len(roots) != 1 || roots[0].Code != "110000" || len(roots[0].Children) != 1 || roots[0].Children[0].Code != "110101" {
		t.Fatalf("unexpected tree: %+v", roots)
	}
}

func TestEnsureSpecialRegionsAddsMissingSAROnly(t *testing.T) {
	// 外部源只含大陆 31 省：补全后变 34 个省级，且重复执行幂等。
	all, err := Tree(3)
	if err != nil {
		t.Fatal(err)
	}
	var mainland []*Node
	for _, n := range all {
		switch n.Code[:2] {
		case "71", "81", "82":
			continue
		default:
			mainland = append(mainland, n)
		}
	}
	raw, err := Encode(mainland)
	if err != nil {
		t.Fatal(err)
	}
	full, err := EnsureSpecialRegions(raw)
	if err != nil {
		t.Fatal(err)
	}
	var roots []*Node
	if err := json.Unmarshal(full, &roots); err != nil {
		t.Fatal(err)
	}
	if len(roots) != 34 {
		t.Fatalf("provinces = %d, want 34", len(roots))
	}
	again, err := EnsureSpecialRegions(full)
	if err != nil || string(again) != string(full) {
		t.Fatal("EnsureSpecialRegions must be idempotent")
	}
}

func TestPinyinStripsAdminSuffix(t *testing.T) {
	if got := Pinyin("北京市"); got != "beijing" {
		t.Fatalf("Pinyin(北京市) = %q", got)
	}
	if got := Pinyin(""); got != "" {
		t.Fatalf("Pinyin(empty) = %q", got)
	}
}
