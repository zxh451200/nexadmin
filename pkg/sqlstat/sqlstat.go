// Package sqlstat 是进程内的慢 SQL 记录：GORM 插件给每条语句计时，超过阈值的语句连同
// 发起位置放进固定长度的环形缓冲，供 api-monitor 展示。
// 只记带占位符的语句模板（? / $1），不记参数值，避免把手机号、令牌这类业务数据带进监控页。
// 只有能力件，没有路由也没有表；数据存在内存里，重启后清零，多实例部署时各实例各记各的。
package sqlstat

import (
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
)

const (
	// Threshold 是慢 SQL 阈值：执行耗时达到它才记录。
	Threshold  = 200 * time.Millisecond
	keep       = 100  // 最多保留最近多少条
	maxSQLLen  = 2000 // 语句超长时截断，防止一条批量 INSERT 撑大内存
	startKey   = "nexadmin:sqlstat_start"
	beforeName = "nexadmin:sqlstat_before"
	afterName  = "nexadmin:sqlstat_after"
)

// Entry 是一条慢 SQL，字段与前端 SlowSQL 一致。
type Entry struct {
	TS     int64   `json:"ts"` // 执行开始时间，毫秒时间戳
	SQL    string  `json:"sql"`
	Ms     float64 `json:"ms"`
	Rows   int64   `json:"rows"`
	Table  string  `json:"table"`
	Caller string  `json:"caller"` // 业务代码里发起这条语句的位置 file:line
}

// Recorder 是并发安全的慢 SQL 环形缓冲。
type Recorder struct {
	mu    sync.Mutex
	ring  [keep]Entry
	next  int   // 下一条写入的位置
	size  int   // 缓冲里现有条数
	total int64 // 进程启动以来的慢 SQL 总数（含已被挤出缓冲的）
}

// Default 是进程级默认记录器。
var Default = &Recorder{}

// Add 记录一条慢 SQL；缓冲满了挤掉最旧的一条。
func (r *Recorder) Add(e Entry) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.ring[r.next] = e
	r.next = (r.next + 1) % keep
	if r.size < keep {
		r.size++
	}
	r.total++
}

// List 返回缓冲里的慢 SQL，最新的在前。
func (r *Recorder) List() []Entry {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]Entry, 0, r.size)
	for i := 1; i <= r.size; i++ {
		idx := (r.next - i + keep) % keep
		out = append(out, r.ring[idx])
	}
	return out
}

// Total 返回进程启动以来的慢 SQL 总数。
func (r *Recorder) Total() int64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.total
}

// Plugin 是 GORM 插件：db.Use(sqlstat.Plugin{}) 后，增删改查、Row、Raw 都会计时。
type Plugin struct{}

// Name 实现 gorm.Plugin。
func (Plugin) Name() string { return "nexadmin:sqlstat" }

// Initialize 实现 gorm.Plugin：在每类语句的 gorm 核心回调前后各挂一个钩子。
func (Plugin) Initialize(db *gorm.DB) error {
	cb := db.Callback()
	if err := cb.Create().Before("gorm:create").Register(beforeName, before); err != nil {
		return err
	}
	if err := cb.Create().After("gorm:create").Register(afterName, after); err != nil {
		return err
	}
	if err := cb.Query().Before("gorm:query").Register(beforeName, before); err != nil {
		return err
	}
	if err := cb.Query().After("gorm:query").Register(afterName, after); err != nil {
		return err
	}
	if err := cb.Update().Before("gorm:update").Register(beforeName, before); err != nil {
		return err
	}
	if err := cb.Update().After("gorm:update").Register(afterName, after); err != nil {
		return err
	}
	if err := cb.Delete().Before("gorm:delete").Register(beforeName, before); err != nil {
		return err
	}
	if err := cb.Delete().After("gorm:delete").Register(afterName, after); err != nil {
		return err
	}
	if err := cb.Row().Before("gorm:row").Register(beforeName, before); err != nil {
		return err
	}
	if err := cb.Row().After("gorm:row").Register(afterName, after); err != nil {
		return err
	}
	if err := cb.Raw().Before("gorm:raw").Register(beforeName, before); err != nil {
		return err
	}
	if err := cb.Raw().After("gorm:raw").Register(afterName, after); err != nil {
		return err
	}
	return nil
}

func before(db *gorm.DB) {
	db.InstanceSet(startKey, time.Now())
}

func after(db *gorm.DB) {
	v, ok := db.InstanceGet(startKey)
	if !ok {
		return
	}
	start, ok := v.(time.Time)
	if !ok {
		return
	}
	elapsed := time.Since(start)
	if elapsed < Threshold {
		return
	}
	sql := db.Statement.SQL.String()
	if sql == "" {
		return
	}
	if len(sql) > maxSQLLen {
		sql = strings.ToValidUTF8(sql[:maxSQLLen], "") + "…"
	}
	Default.Add(Entry{
		TS:     start.UnixMilli(),
		SQL:    sql,
		Ms:     float64(elapsed.Microseconds()) / 1000,
		Rows:   db.Statement.RowsAffected,
		Table:  db.Statement.Table,
		Caller: caller(),
	})
}

// caller 找调用栈里第一个业务代码帧：跳过 gorm 自身、本包和 core/database 的租户回调。
// 只在语句已判定为慢时才调用，不给正常查询增加开销。
func caller() string {
	pcs := make([]uintptr, 32)
	n := runtime.Callers(3, pcs)
	frames := runtime.CallersFrames(pcs[:n])
	for {
		frame, more := frames.Next()
		inGorm := strings.Contains(frame.File, "gorm.io/")
		inSelf := strings.Contains(frame.File, "/pkg/sqlstat/")
		inDatabase := strings.Contains(frame.File, "/core/database/")
		if !inGorm && !inSelf && !inDatabase && frame.File != "" {
			return frame.File + ":" + strconv.Itoa(frame.Line)
		}
		if !more {
			return ""
		}
	}
}
