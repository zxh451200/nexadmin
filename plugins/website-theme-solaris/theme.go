// Package websitesolaris 是官网主题插件：SOLARIS 储能系统（清爽绿白清洁能源风）。
// 纯资源插件：模板与静态资源全部 embed，init() 里向 website 注册主题与演示内容，
// 没有自己的路由、菜单与迁移。安装后需与 website 插件配合，官网设置里切换主题。
package websitesolaris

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
	b, err := contentFS.ReadFile("demo/solaris.json")
	if err != nil {
		return data, fmt.Errorf("website-theme-solaris: demo data missing: %w", err)
	}
	if err := json.Unmarshal(b, &data); err != nil {
		return data, fmt.Errorf("website-theme-solaris: demo data invalid: %w", err)
	}
	return data, nil
}

func seedDemo(ctx context.Context, s *website.Service, lg *zap.Logger) (website.DemoReport, error) {
	data, err := loadDemo()
	if err != nil {
		return website.DemoReport{}, err
	}
	return website.SeedDemo(ctx, s, "solaris", data, lg)
}

type module struct{}

func (*module) Name() string { return "website-theme-solaris" }

// Register 无管理端路由：主题的一切交互都发生在 website 插件的设置页。
func (*module) Register(*gin.RouterGroup, *core.Deps) {}

// solarisThemeCaps 是这套主题会渲染的站点设置能力（按 tpl/*.tmpl 实测）。
// 不在表里的项在站点设置里会被灰掉并说明：友情链接与插件市场入口这套主题不渲染。
// 空集/未声明语义不同——见 website.normalizeThemeCaps。
var solarisThemeCaps = []string{
	website.ThemeCapCurrency,
	website.ThemeCapOffices,
	website.ThemeCapFeatures,
	website.ThemeCapFAQ,
}

func init() {
	if err := website.RegisterTheme("solaris", "SOLARIS 储能系统", "1.0.0", contentFS, seedDemo, solarisThemeCaps...); err != nil {
		// 模板坏了必须立刻暴露（编译期就能修），静默降级会让公开站悄悄退回默认主题。
		panic(err)
	}
	plugin.Register(plugin.Plugin{Module: &module{}})
}
