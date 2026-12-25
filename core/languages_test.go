package core

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"nexadmin/pkg/idgen"
)

// 内存桩驱动：GORM 即使触达 Exec/Prepare 也不会产生任何网络连接。
type stubDriver struct{}
type stubConn struct{}
type stubTx struct{}
type stubStmt struct{}

func (stubDriver) Open(string) (driver.Conn, error)  { return stubConn{}, nil }
func (stubConn) Prepare(string) (driver.Stmt, error) { return stubStmt{}, nil }
func (stubConn) Close() error                        { return nil }
func (stubConn) Begin() (driver.Tx, error)           { return stubTx{}, nil }
func (stubConn) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) {
	return stubTx{}, nil
}
func (stubConn) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	return driver.RowsAffected(1), nil
}
func (stubTx) Commit() error   { return nil }
func (stubTx) Rollback() error { return nil }
func (stubStmt) Close() error  { return nil }
func (stubStmt) NumInput() int { return -1 }
func (stubStmt) Exec([]driver.Value) (driver.Result, error) {
	return driver.RowsAffected(1), nil
}
func (stubStmt) Query([]driver.Value) (driver.Rows, error) { return stubRows{}, nil }
func (stubConn) QueryContext(context.Context, string, []driver.NamedValue) (driver.Rows, error) {
	return stubRows{}, nil
}

type stubRows struct{}

func (stubRows) Columns() []string         { return nil }
func (stubRows) Close() error              { return nil }
func (stubRows) Next([]driver.Value) error { return io.EOF }

var registerStubDriver sync.Once

func newDryRunSQLDB() (*sql.DB, error) {
	registerStubDriver.Do(func() { sql.Register("nexadmin_test_stub", stubDriver{}) })
	return sql.Open("nexadmin_test_stub", "")
}

func boolPtr(b bool) *bool { return &b }

func TestNormalizeLanguagesRejectsReservedPrefix(t *testing.T) {
	for _, prefix := range []string{"api", "admin", "API", "assets", "plugins", "website"} {
		list := []Language{
			{Code: "zh-CN", Name: "简体中文", Default: true},
			{Code: "en-US", Name: "English", Prefix: prefix, Enabled: boolPtr(true)},
		}
		if _, err := NormalizeLanguages(list); err == nil {
			t.Fatalf("expected reserved prefix %q to be rejected", prefix)
		}
	}
}

func TestNormalizeLanguagesPreservesDisabledFlag(t *testing.T) {
	list := []Language{
		{Code: "zh-CN", Name: "简体中文", Default: true},
		{Code: "ja-JP", Name: "日本語", Prefix: "ja", Enabled: boolPtr(false)},
	}
	out, err := NormalizeLanguages(list)
	if err != nil {
		t.Fatalf("NormalizeLanguages failed: %v", err)
	}
	if out[1].Enabled == nil || *out[1].Enabled {
		t.Fatalf("expected ja-JP Enabled=false to survive normalization, got %+v", out[1].Enabled)
	}
}

type sqlRecorder struct {
	queries []string
}

func (r *sqlRecorder) LogMode(logger.LogLevel) logger.Interface      { return r }
func (r *sqlRecorder) Info(context.Context, string, ...interface{})  {}
func (r *sqlRecorder) Warn(context.Context, string, ...interface{})  {}
func (r *sqlRecorder) Error(context.Context, string, ...interface{}) {}
func (r *sqlRecorder) Trace(_ context.Context, _ time.Time, fc func() (string, int64), _ error) {
	s, _ := fc()
	r.queries = append(r.queries, s)
}

// TestReplaceLanguageRowsWritesDisabledFlag 回归守护 GORM default:true 坑：
// Enabled=false 在 Create 中被零值省略后，必须有显式的 UPDATE 把 enabled 写成 false。
func TestReplaceLanguageRowsWritesDisabledFlag(t *testing.T) {
	if err := idgen.Init(3); err != nil {
		t.Fatalf("idgen.Init: %v", err)
	}
	sqlDB, err := newDryRunSQLDB()
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = sqlDB.Close() }()

	rec := &sqlRecorder{}
	gdb, err := gorm.Open(mysql.New(mysql.Config{
		Conn:                      sqlDB,
		SkipInitializeWithVersion: true,
	}), &gorm.Config{
		DryRun:               true,
		DisableAutomaticPing: true,
		Logger:               rec,
	})
	if err != nil {
		t.Fatalf("gorm.Open dry-run: %v", err)
	}

	ja, zh := "ja-JP", "zh-CN"
	norm := []Language{
		{Code: zh, Name: "简体中文", Default: true, Enabled: boolPtr(true)},
		{Code: ja, Name: "日本語", Prefix: "ja", Enabled: boolPtr(false)},
	}
	if err := replaceLanguageRows(gdb, norm); err != nil {
		t.Fatalf("replaceLanguageRows dry-run failed: %v", err)
	}

	foundEnabledUpdate := false
	for _, q := range rec.queries {
		if strings.Contains(q, "UPDATE") && strings.Contains(q, "`enabled`") {
			foundEnabledUpdate = true
			break
		}
	}
	if !foundEnabledUpdate {
		t.Fatalf("expected explicit UPDATE on enabled column for disabled language, got queries: %v", rec.queries)
	}

	// 全部启用时不应发出多余的 enabled 更新
	rec.queries = nil
	for i := range norm {
		norm[i].Enabled = boolPtr(true)
	}
	if err := replaceLanguageRows(gdb, norm); err != nil {
		t.Fatalf("replaceLanguageRows dry-run (all enabled) failed: %v", err)
	}
	for _, q := range rec.queries {
		if strings.Contains(q, "UPDATE") && strings.Contains(q, "`enabled`") {
			t.Fatalf("unexpected enabled UPDATE when all languages enabled: %s", q)
		}
	}
}
