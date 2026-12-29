package main

import (
	"os"
	"path/filepath"
	"regexp"
)

var marketPluginIDs = map[string]bool{}

var marketIDRe = regexp.MustCompile(`(?m)^\s{2}-\s+id:\s+([a-z0-9-]+)\s*$`)

// loadMarketPlugins 读取市场目录白名单；只有已登记的可选插件，
// 才允许前端存在 /api/v1/plugins/<id>/... 而后端未挂载的调用（按需安装）。
func loadMarketPlugins(root string) {
	marketPluginIDs = map[string]bool{}
	raw, err := os.ReadFile(filepath.Join(root, "config", "plugin-market.yaml"))
	if err != nil {
		return
	}
	for _, m := range marketIDRe.FindAllSubmatch(raw, -1) {
		marketPluginIDs[string(m[1])] = true
	}
}
