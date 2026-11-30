// Package apimonitor 是接口监控：最近 30 秒各接口的 QPS、平均耗时、错误率（HTTP 状态码 >= 400 计为错误），
// 以及最近的慢 SQL。数据来自 pkg/apistat 与 pkg/sqlstat 的进程内统计，重启清零。
package apimonitor

import (
	"time"

	"github.com/gin-gonic/gin"

	"nexadmin/core"
	"nexadmin/core/response"
	"nexadmin/modules/internal/monitorsnap"
	"nexadmin/pkg/apistat"
	"nexadmin/pkg/sqlstat"
)

func init() { core.RegisterBuiltin(module{}) }

// PermList 与前端 route.tsx 一致。
const PermList = "apiMonitor:list"

type module struct{}

func (module) Name() string { return "api-monitor" }

// snapshot 与前端 ApiSnapshot 一致。
type snapshot struct {
	TS        int64          `json:"ts"`
	QPS       float64        `json:"qps"`
	AvgMs     float64        `json:"avgMs"`
	ErrorRate float64        `json:"errorRate"`
	APIs      []apistat.Stat `json:"apis"`
}

// Register 只保留查询路由：apistat 的统计中间件由 core 在引擎级挂载（apistat.InstallEngine，
// 见 core/router.go newEngine），覆盖全部入口，包括先于本模块注册的 core /auth/*；
// 模块侧不再组级挂载（引擎级已挂，再挂会把同一条请求统计两次）。
func (module) Register(r *gin.RouterGroup, d *core.Deps) {
	store := monitorsnap.NewStore(d.DB)
	stop := make(chan struct{})
	if d.OnClose != nil {
		d.OnClose(func() { close(stop) })
	}
	go monitorsnap.Loop(stop, store, monitorsnap.KindAPI, func() monitorsnap.Metrics {
		s := apistat.Default.Snapshot()
		return monitorsnap.Metrics{"qps": s.QPS, "avgMs": s.AvgMs, "errorRate": s.ErrorRate}
	}, d.Log)
	// 同 servermonitor：QPS / 平均耗时 / 错误率是全租户请求混在一起的量，发给单个租户就是把它人的活动量告诉他。
	r.GET("/monitor/api", core.Perm(PermList), core.RequirePlatformFeature(), func(c *gin.Context) {
		s := apistat.Default.Snapshot()
		if s.APIs == nil {
			s.APIs = []apistat.Stat{}
		}
		response.OK(c, snapshot{TS: time.Now().UnixMilli(), QPS: s.QPS, AvgMs: s.AvgMs, ErrorRate: s.ErrorRate, APIs: s.APIs})
	})
	r.GET("/monitor/api/history", core.Perm(PermList), core.RequirePlatformFeature(), monitorsnap.HandleHistory(store, monitorsnap.KindAPI))
	// 慢 SQL 同理只给平台：语句模板里能看出别的租户在查什么表、走什么业务。
	r.GET("/monitor/sql", core.Perm(PermList), core.RequirePlatformFeature(), func(c *gin.Context) {
		response.OK(c, slowSQL{
			ThresholdMs: sqlstat.Threshold.Milliseconds(),
			Total:       sqlstat.Default.Total(),
			Items:       sqlstat.Default.List(),
		})
	})
}

// slowSQL 与前端 SlowSQLSnapshot 一致。
type slowSQL struct {
	ThresholdMs int64           `json:"thresholdMs"`
	Total       int64           `json:"total"`
	Items       []sqlstat.Entry `json:"items"`
}
