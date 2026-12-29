package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOptionalPluginAbsentUsesMarketWhitelist(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "config")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	raw := "plugins:\n  - id: totp\n    name: Two-Factor\n  - id: tenant\n    name: Tenants\n"
	if err := os.WriteFile(filepath.Join(dir, "plugin-market.yaml"), []byte(raw), 0o644); err != nil {
		t.Fatal(err)
	}
	loadMarketPlugins(root)
	if !marketPluginIDs["totp"] || marketPluginIDs["unknown"] {
		t.Fatalf("白名单解析失败: %v", marketPluginIDs)
	}
	call := "/api/v1/plugins/totp/status"
	if !optionalPluginAbsent(call, nil) {
		t.Error("已登记但未安装的插件应豁免")
	}
	if optionalPluginAbsent("/api/v1/plugins/unknown/status", nil) {
		t.Error("未登记插件路径不能豁免")
	}
	if optionalPluginAbsent(call, []Route{{Path: "/api/v1/plugins/totp/status"}}) {
		t.Error("已挂载插件路径不能豁免")
	}
}
