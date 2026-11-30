package notifytemplate

import (
	"github.com/gin-gonic/gin"

	"nexadmin/core"
)

func init() { core.RegisterBuiltin(module{}) }

type module struct{}

func (module) Name() string { return "notifytemplate" }

// Register 注册通知模板路由，权限码 notifytemplate:list|create|update|delete。
func (module) Register(r *gin.RouterGroup, d *core.Deps) {
	h := NewHandler(d.DB)
	g := r.Group("/notify-templates")
	g.GET("", core.Perm("notifytemplate:list"), h.List)
	g.GET("/:id", core.Perm("notifytemplate:list"), h.Get)
	g.POST("", core.Perm("notifytemplate:create"), d.OperLogMiddleware("notifytemplate", "create"), h.Create)
	g.PUT("/:id", core.Perm("notifytemplate:update"), d.OperLogMiddleware("notifytemplate", "update"), h.Update)
	g.DELETE("/:id", core.Perm("notifytemplate:delete"), d.OperLogMiddleware("notifytemplate", "delete"), h.Delete)
	g.PATCH("/:id/status", core.Perm("notifytemplate:update"), d.OperLogMiddleware("notifytemplate", "update"), h.UpdateStatus)
}
