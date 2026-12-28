// Package codegen 是 NexAdmin 官方免费插件「代码生成器」：读取当前库的业务表结构，
// 或按向导里的表定义，在内存里渲染 Go 模块 + 前端页面（新建表模式额外附带三引擎迁移），
// 在线预览、打包 zip 下载，或直接写进项目根目录（默认不覆盖已有文件）。
// 生成配置可按名字保存复用（plg_codegen_config，只存配置不存生成物）。
// 遵守插件约定：只依赖 core/ 与 pkg/，权限码前缀 codegen:，接口路径 /api/v1/plugins/codegen/...。
package codegen

import (
	"github.com/gin-gonic/gin"

	"nexadmin/core"
	"nexadmin/core/plugin"
)

func init() {
	plugin.Register(plugin.Plugin{Module: &module{}})
}

type module struct{}

func (*module) Name() string { return "codegen" }

// Register 注册路由。每个接口都带 core.Perm。
// codegen 会枚举整库业务表结构、把生成文件写进项目根目录，配置表也没有 tenant_id：
// 全部入口只留给平台级调用方（单租户部署里所有人都算平台调用方，不改变行为）。
func (m *module) Register(r *gin.RouterGroup, d *core.Deps) {
	h := &handler{svc: NewService(NewGormReader(d.DB), d.DB)}
	g := r.Group("/plugins/codegen")
	g.GET("/meta", core.Perm("codegen:list"), core.RequirePlatform(), h.meta)
	g.GET("/tables", core.Perm("codegen:list"), core.RequirePlatform(), h.tables)
	g.GET("/tables/:name/columns", core.Perm("codegen:list"), core.RequirePlatform(), h.columns)
	g.POST("/schema", core.Perm("codegen:list"), core.RequirePlatform(), h.schema)
	g.POST("/preview", core.Perm("codegen:list"), core.RequirePlatform(), h.preview)
	g.POST("/download", core.Perm("codegen:download"), core.RequirePlatform(), h.download)
	g.POST("/install/plan", core.Perm("codegen:install"), core.RequirePlatform(), h.installPlan)
	g.POST("/install", core.Perm("codegen:install"), core.RequirePlatform(), d.OperLogMiddleware("codegen", "install"), h.install)
	g.POST("/install/rollback", core.Perm("codegen:install"), core.RequirePlatform(), d.OperLogMiddleware("codegen", "rollback"), h.rollbackInstall)
	g.GET("/configs", core.Perm("codegen:list"), core.RequirePlatform(), h.listConfigs)
	g.POST("/configs", core.Perm("codegen:edit"), core.RequirePlatform(), d.OperLogMiddleware("codegen", "save-config"), h.saveConfig)
	g.PUT("/configs/:id", core.Perm("codegen:edit"), core.RequirePlatform(), d.OperLogMiddleware("codegen", "rename-config"), h.renameConfig)
	g.DELETE("/configs/:id", core.Perm("codegen:edit"), core.RequirePlatform(), d.OperLogMiddleware("codegen", "delete-config"), h.deleteConfig)
	g.DELETE("/configs", core.Perm("codegen:edit"), core.RequirePlatform(), d.OperLogMiddleware("codegen", "delete-config"), h.deleteConfigs)
}
