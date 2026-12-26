package websitetorkon

import (
	"strings"
	"testing"
)

func TestTorkonDemoAndModule(t *testing.T) {
	data, err := loadDemo()
	if err != nil {
		t.Fatalf("loadDemo: %v", err)
	}
	if data.Settings == nil || strings.TrimSpace(data.Settings.SiteName) != "TORKON INDUSTRIAL" {
		t.Fatalf("demo settings = %+v", data.Settings)
	}
	if len(data.Navs) == 0 || len(data.Features) == 0 || len(data.Posts) == 0 || len(data.Products) == 0 {
		t.Fatalf("demo content incomplete: navs=%d features=%d posts=%d products=%d",
			len(data.Navs), len(data.Features), len(data.Posts), len(data.Products))
	}
	if got := (&module{}).Name(); got != "website-theme-torkon" {
		t.Fatalf("module name = %q", got)
	}
}
