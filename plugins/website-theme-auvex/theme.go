// Package websiteauvex 是官网主题插件：AUVEX 数控机床（深蓝黑精密制造风）。
// 纯资源插件：模板与静态资源全部 embed，init() 里向 website 注册主题与演示内容，
// 没有自己的路由、菜单与迁移。安装后需与 website 插件配合，官网设置里切换主题。
package websiteauvex

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"nexadmin/core"
	"nexadmin/core/plugin"
	"nexadmin/plugins/website"
)

//go:embed tpl static demo
var contentFS embed.FS

// loadDemo 读出该品牌的演示内容（产品/新闻/导航/设置覆盖），JSON 结构即 website.DemoData。
// 失败返回错误而不是终止进程：演示数据异常只影响本主题的导入，不应拖垮整个服务。
func loadDemo() (website.DemoData, error) {
	var data website.DemoData
	b, err := contentFS.ReadFile("demo/auvex.json")
	if err != nil {
		return data, fmt.Errorf("website-theme-auvex: demo data missing: %w", err)
	}
	if err := json.Unmarshal(b, &data); err != nil {
		return data, fmt.Errorf("website-theme-auvex: demo data invalid: %w", err)
	}
	return data, nil
}

func seedDemo(ctx context.Context, s *website.Service, lg *zap.Logger) (website.DemoReport, error) {
	data, err := loadDemo()
	if err != nil {
		return website.DemoReport{}, err
	}
	return website.SeedDemo(ctx, s, "auvex", data, lg)
}

type module struct{}

func (*module) Name() string { return "website-theme-auvex" }

// Register 无管理端路由：主题的一切交互都发生在 website 插件的设置页。
func (*module) Register(*gin.RouterGroup, *core.Deps) {}

// auvexThemeCaps 是这套主题会渲染的站点设置能力（按 tpl/*.tmpl 实测）：
// 只有首页特性卡片；友情链接、币种选择器、办公地点、插件市场入口、FAQ 这套主题都不渲染。
var auvexThemeCaps = []string{
	website.ThemeCapFeatures,
}

func init() {
	if err := website.RegisterTheme("auvex", "AUVEX 数控机床", "1.0.0", contentFS, seedDemo, auvexThemeCaps...); err != nil {
		// 模板坏了必须立刻暴露（编译期就能修），静默降级会让公开站悄悄退回默认主题。
		panic(err)
	}
	plugin.Register(plugin.Plugin{Module: &module{}})
}
