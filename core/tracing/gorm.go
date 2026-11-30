package tracing

import (
	"gorm.io/gorm"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

const gormTracerName = "nexadmin/gorm"

// GORMPlugin 返回一个 GORM 插件，用于在数据库操作时创建 span。
// 如果链路追踪未启用，返回 nil。
func GORMPlugin() gorm.Plugin {
	if !Enabled() {
		return nil
	}
	return &gormPlugin{tracer: otel.Tracer(gormTracerName)}
}

type gormPlugin struct {
	tracer trace.Tracer
}

func (p *gormPlugin) Name() string {
	return "otel-tracing"
}

func (p *gormPlugin) Initialize(db *gorm.DB) error {
	// Before callbacks
	db.Callback().Create().Before("gorm:create").Register("otel:before_create", p.before("INSERT"))
	db.Callback().Query().Before("gorm:query").Register("otel:before_query", p.before("SELECT"))
	db.Callback().Update().Before("gorm:update").Register("otel:before_update", p.before("UPDATE"))
	db.Callback().Delete().Before("gorm:delete").Register("otel:before_delete", p.before("DELETE"))
	db.Callback().Row().Before("gorm:row").Register("otel:before_row", p.before("ROW"))
	db.Callback().Raw().Before("gorm:raw").Register("otel:before_raw", p.before("RAW"))

	// After callbacks
	db.Callback().Create().After("gorm:create").Register("otel:after_create", p.after())
	db.Callback().Query().After("gorm:query").Register("otel:after_query", p.after())
	db.Callback().Update().After("gorm:update").Register("otel:after_update", p.after())
	db.Callback().Delete().After("gorm:delete").Register("otel:after_delete", p.after())
	db.Callback().Row().After("gorm:row").Register("otel:after_row", p.after())
	db.Callback().Raw().After("gorm:raw").Register("otel:after_raw", p.after())

	return nil
}

const spanKey = "otel:span"

func (p *gormPlugin) before(operation string) func(*gorm.DB) {
	return func(db *gorm.DB) {
		if db.Statement == nil || db.Statement.Context == nil {
			return
		}
		ctx, span := p.tracer.Start(db.Statement.Context, "gorm."+operation,
			trace.WithSpanKind(trace.SpanKindClient),
		)
		db.Statement.Context = ctx
		db.InstanceSet(spanKey, span)
	}
}

func (p *gormPlugin) after() func(*gorm.DB) {
	return func(db *gorm.DB) {
		v, ok := db.InstanceGet(spanKey)
		if !ok {
			return
		}
		span, ok := v.(trace.Span)
		if !ok {
			return
		}
		defer span.End()

		if db.Statement != nil {
			span.SetAttributes(
				attribute.String("db.system", "mysql"),
				attribute.String("db.statement", db.Statement.SQL.String()),
				attribute.String("db.table", db.Statement.Table),
				attribute.Int64("db.rows_affected", db.RowsAffected),
			)
		}

		if db.Error != nil && db.Error != gorm.ErrRecordNotFound {
			span.RecordError(db.Error)
			span.SetStatus(codes.Error, db.Error.Error())
		}
	}
}
