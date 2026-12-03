package log

import (
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"gorm.io/gorm"

	"nexadmin/core"
	"nexadmin/core/auth"
	"nexadmin/core/job"
)

func init() { core.RegisterBuiltin(module{}) }

// 日志模块：操作日志（sys_oper_log）与登录日志（sys_login_log）。
type module struct{}

func (module) Name() string { return "log" }

// SeedDemo 种入演示日志（setup.DemoSeeder），仅当向导勾选"导入演示数据"时运行。
func (module) SeedDemo(db *gorm.DB) error {
	if err := seedOper(db); err != nil {
		return err
	}
	return seedLogin(db)
}

// Register 注册路由，并设置全局 Default() 供其他模块写日志。
// 导出统一走异步任务（POST /oper-logs/export-async、/login-logs/export-async，权限 operLog:export / loginLog:export）：
// 提交即登记 core/job 任务进导出中心，worker 沿用列表的筛选与数据范围（执行时按任务所有者重算），
// 行数受 log.export_max_rows 限制（任务内上限，超过整个任务失败）；提交动作经操作日志中间件留痕。
func (module) Register(r *gin.RouterGroup, d *core.Deps) {
	svc := NewService(d.DB, d.Config.App.Timezone, d.Log).WithExportMaxRows(d.Config.Log.ExportMaxRows)
	svc.adoptAsDefault()
	// 操作日志队列随模块注册启动，并登记优雅关闭：core 的 closers 逆序执行，本钩子晚于
	// 连接池登记，所以排空时连接池还在。OnClose 为 nil（手工装配）时不启动，沿用直写。
	if d.OnClose != nil {
		svc.startOperQueue()
		d.OnClose(func() {
			if n := svc.stopOperQueue(); n > 0 {
				d.Log.Warn("log: oper log records still queued at shutdown", zap.Int("records", n))
			}
		})
	}
	// 注入 core 的操作日志提供方：业务模块用 d.OperLogMiddleware(module, action) 挂中间件，
	// 无需关心本模块的注册时序，也不需要 import 本包（见 core/operlog.go）。
	core.SetOperationLogProvider(operLogProvider{svc: svc})
	h := &Handler{svc: svc}
	auth.RegisterPerm("operLog:export")
	auth.RegisterPerm("loginLog:export")
	job.Register(jobTypeOperExport, svc.exportJob(false))
	job.Register(jobTypeLoginExport, svc.exportJob(true))

	r.GET("/oper-logs", core.Perm("operLog:list"), h.ListOper)
	r.GET("/oper-logs/stats", core.Perm("operLog:list"), h.StatsOper)
	r.POST("/oper-logs/export-async", core.Perm("operLog:export"), d.OperLogMiddleware("操作日志", "export"), h.ExportOperAsync)
	r.DELETE("/oper-logs", core.Perm("operLog:delete"), h.DeleteOper)
	r.POST("/oper-logs/clean", core.Perm("operLog:delete"), h.CleanOper)

	r.GET("/login-logs", core.Perm("loginLog:list"), h.ListLogin)
	r.GET("/login-logs/stats", core.Perm("loginLog:list"), h.StatsLogin)
	r.POST("/login-logs/export-async", core.Perm("loginLog:export"), d.OperLogMiddleware("登录日志", "export"), h.ExportLoginAsync)
	r.DELETE("/login-logs", core.Perm("loginLog:delete"), h.DeleteLogin)
	r.POST("/login-logs/clean", core.Perm("loginLog:delete"), h.CleanLogin)
}
