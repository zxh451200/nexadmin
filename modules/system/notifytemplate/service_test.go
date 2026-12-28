package notifytemplate

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"nexadmin/core/database"
	"nexadmin/core/tenant"
)

func TestTemplateTableName(t *testing.T) {
	if got := (Template{}).TableName(); got != "sys_notify_template" {
		t.Fatalf("TableName() = %q, want sys_notify_template", got)
	}
}

func TestEscapeLike(t *testing.T) {
	cases := map[string]string{
		"plain":      "plain",
		"50%_off":    `50\%\_off`,
		`back\slash`: `back\\slash`,
		"a%b_c\\d":   `a\%b\_c\\d`,
	}
	for in, want := range cases {
		if got := escapeLike(in); got != want {
			t.Errorf("escapeLike(%q) = %q, want %q", in, got, want)
		}
	}
}

// TestServiceListNeedsTenantContext 回归守护：服务层必须把请求上下文带进 GORM，
// 否则租户插件查不到租户会直接报 ErrNoTenant（线上表现为列表接口 500）。
func TestServiceListNeedsTenantContext(t *testing.T) {
	gdb, rec := newDryRunGorm(t)
	svc := NewService(gdb)

	if _, _, err := svc.List(context.Background(), 1, 20, "", ""); !errors.Is(err, database.ErrNoTenant) {
		t.Fatalf("无租户上下文应返回 ErrNoTenant，实际 err = %v", err)
	}

	rec.queries = nil
	if _, _, err := svc.List(tenant.With(context.Background(), 42), 1, 20, "", ""); err != nil {
		t.Fatalf("带租户上下文应查询成功，实际 err = %v", err)
	}
	if len(rec.queries) == 0 {
		t.Fatal("dry-run 未记录到 SQL")
	}
	for _, q := range rec.queries {
		if strings.Contains(q, "sys_notify_template") && !strings.Contains(q, "tenant_id") {
			t.Fatalf("查询未带租户条件: %s", q)
		}
	}
}

// 以下为 dry-run 假驱动：GORM 只生成 SQL，不建立任何真实连接。
type stubDriver struct{}

type stubConn struct{}

type stubStmt struct{}

type stubRows struct{}

func (stubDriver) Open(string) (driver.Conn, error)           { return stubConn{}, nil }
func (stubConn) Prepare(string) (driver.Stmt, error)          { return stubStmt{}, nil }
func (stubConn) Close() error                                 { return nil }
func (stubConn) Begin() (driver.Tx, error)                    { return nil, nil }
func (stubConn) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	return driver.RowsAffected(1), nil
}
func (stubConn) QueryContext(context.Context, string, []driver.NamedValue) (driver.Rows, error) {
	return stubRows{}, nil
}
func (stubStmt) Close() error                               { return nil }
func (stubStmt) NumInput() int                              { return -1 }
func (stubStmt) Exec([]driver.Value) (driver.Result, error) { return driver.RowsAffected(1), nil }
func (stubStmt) Query([]driver.Value) (driver.Rows, error)  { return stubRows{}, nil }
func (stubRows) Columns() []string                          { return nil }
func (stubRows) Close() error                               { return nil }
func (stubRows) Next([]driver.Value) error                  { return io.EOF }

var registerStubDriver sync.Once

type sqlRecorder struct{ queries []string }

func (r *sqlRecorder) LogMode(logger.LogLevel) logger.Interface { return r }
func (r *sqlRecorder) Info(context.Context, string, ...interface{}) {
}
func (r *sqlRecorder) Warn(context.Context, string, ...interface{}) {
}
func (r *sqlRecorder) Error(context.Context, string, ...interface{}) {
}
func (r *sqlRecorder) Trace(_ context.Context, _ time.Time, fc func() (string, int64), _ error) {
	s, _ := fc()
	r.queries = append(r.queries, s)
}

func newDryRunGorm(t *testing.T) (*gorm.DB, *sqlRecorder) {
	t.Helper()
	registerStubDriver.Do(func() { sql.Register("notifytemplate_test_stub", stubDriver{}) })
	sqlDB, err := sql.Open("notifytemplate_test_stub", "")
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	rec := &sqlRecorder{}
	gdb, err := gorm.Open(mysql.New(mysql.Config{Conn: sqlDB, SkipInitializeWithVersion: true}), &gorm.Config{
		DryRun:               true,
		DisableAutomaticPing: true,
		Logger:               rec,
	})
	if err != nil {
		t.Fatalf("gorm.Open: %v", err)
	}
	if err := database.UseTenantScope(gdb); err != nil {
		t.Fatalf("UseTenantScope: %v", err)
	}
	return gdb, rec
}
