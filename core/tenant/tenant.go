// Package tenant 定义租户 context 约定：解析结果注入 context，tenant.From(ctx) 读取。
package tenant

import (
	"context"
	"sync"

	"github.com/gin-gonic/gin"

	"nexadmin/pkg/idgen"
)

// DefaultID 是解析不到任何租户时使用的默认租户。
const DefaultID idgen.ID = 1

var (
	tableMu sync.RWMutex
	// 租户表名由可选的多租户插件注册；未安装时框架按单租户模式运行，不访问租户表。
	tenantTable = "sys_tenant"
)

// SetTableName 由多租户插件在启动时声明租户表名，供框架侧的额度行锁、隔离校验与站点品牌覆盖使用。
func SetTableName(name string) {
	tableMu.Lock()
	defer tableMu.Unlock()
	if name != "" {
		tenantTable = name
	}
}

// TableName 返回当前租户表名（默认 sys_tenant；安装 tenant 插件后由插件注册为 plg_tenant）。
func TableName() string {
	tableMu.RLock()
	defer tableMu.RUnlock()
	return tenantTable
}

// IsPlatformCallerID 是「平台级调用方」这条判据的唯一出处：超管，或者本身就住在默认租户里
// （默认租户就是平台自己）。tid 为 0 也算平台内——请求解析不到租户时框架同样回退到默认租户。
// 三个消费方都必须走这里，不许各写一份：core.IsPlatformCaller（中间件按请求判）、
// auth.User.IsPlatform（随会话给到前端）、以及通知侧「这条站内信该发给谁」（按收件人账号判）。
func IsPlatformCallerID(tid idgen.ID, super bool) bool {
	return super || tid == DefaultID || tid == 0
}

type idKey struct{}
type skipKey struct{}

// With 把租户 ID 写入 context。
func With(ctx context.Context, id idgen.ID) context.Context {
	return context.WithValue(ctx, idKey{}, id)
}

// From 读取当前租户。
func From(ctx context.Context) (idgen.ID, bool) {
	id, ok := ctx.Value(idKey{}).(idgen.ID)
	return id, ok
}

// Skip 返回一个跳过租户隔离的 context（超管端 /api/v1/admin、初始化、种子数据使用）。
func Skip(ctx context.Context) context.Context {
	return context.WithValue(ctx, skipKey{}, true)
}

// Unskip 返回一个恢复租户隔离的 context。后台任务常常「用 Skip 全局扫描，再按实例切回租户」，
// 而 With 只写入租户 ID、不会覆盖 skip 标记；直接 With(Skip(ctx), id) 会让写入落到 tenant_id=0。
func Unskip(ctx context.Context) context.Context {
	return context.WithValue(ctx, skipKey{}, false)
}

// Skipped 报告当前 context 是否跳过租户隔离。
func Skipped(ctx context.Context) bool {
	v, _ := ctx.Value(skipKey{}).(bool)
	return v
}

// Resolver 从请求里解析租户；解析不到返回 false，由框架回退到下一级。
// 用 core.WithTenantResolver 可整体替换默认解析链（子域名 > X-Tenant-ID > JWT claim > 默认租户）。
type Resolver func(c *gin.Context) (idgen.ID, bool)

// DomainLookup 把请求域名映射到租户（租户模块的“域名绑定”实现它）；未提供则跳过子域名这一级。
type DomainLookup func(host string) (idgen.ID, bool)
