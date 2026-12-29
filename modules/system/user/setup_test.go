package user

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"

	gormmysql "gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// fakeSetupDriver 模拟 information_schema 与 sys_user 查询，用来验证 HasAdmin 在表不存在时
// 不再向 sys_user 发 Count（避免真实库上 GORM 打印 1146 错误日志）。
type setupRecorder struct {
	tables  []string
	count   int64
	queries []string
}

type setupDriver struct{}

func (setupDriver) Open(string) (driver.Conn, error) { return setupConn{}, nil }

var setupRec *setupRecorder

var registerSetup sync.Once

type setupConn struct{}

func (setupConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("fake setup driver only supports direct query")
}
func (setupConn) Close() error              { return nil }
func (setupConn) Begin() (driver.Tx, error) { return setupTx{}, nil }

func (setupConn) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	q := strings.Join(strings.Fields(query), " ")
	setupRec.queries = append(setupRec.queries, q)
	switch {
	case strings.HasPrefix(q, "SELECT DATABASE()"):
		return &setupRows{cols: []string{"DATABASE()"}, vals: [][]driver.Value{{"nexadmin"}}}, nil
	case strings.Contains(q, "information_schema.tables"):
		rows := make([][]driver.Value, 0, len(setupRec.tables))
		for _, name := range setupRec.tables {
			rows = append(rows, []driver.Value{name})
		}
		return &setupRows{cols: []string{"TABLE_NAME"}, vals: rows}, nil
	case strings.Contains(q, "count(*)"):
		return &setupRows{cols: []string{"count(*)"}, vals: [][]driver.Value{{setupRec.count}}}, nil
	default:
		return nil, fmt.Errorf("unexpected query: %s", q)
	}
}

type setupTx struct{}

func (setupTx) Commit() error   { return nil }
func (setupTx) Rollback() error { return nil }

type setupRows struct {
	cols []string
	vals [][]driver.Value
}

func (r *setupRows) Columns() []string { return r.cols }
func (r *setupRows) Close() error      { return nil }
func (r *setupRows) Next(dest []driver.Value) error {
	if len(r.vals) == 0 {
		return io.EOF
	}
	copy(dest, r.vals[0])
	r.vals = r.vals[1:]
	return nil
}

func setupFakeDB(t *testing.T, rec *setupRecorder) *gorm.DB {
	t.Helper()
	setupRec = rec
	registerSetup.Do(func() { sql.Register("nexadmin_user_setup_test", setupDriver{}) })
	raw, err := sql.Open("nexadmin_user_setup_test", "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = raw.Close() })
	db, err := gorm.Open(gormmysql.New(gormmysql.Config{Conn: raw, SkipInitializeWithVersion: true}),
		&gorm.Config{Logger: logger.Default.LogMode(logger.Silent), DisableAutomaticPing: true})
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func TestHasAdminSkipsQueryWhenUserTableMissing(t *testing.T) {
	rec := &setupRecorder{}
	db := setupFakeDB(t, rec)
	has, err := (&module{}).HasAdmin(db)
	if err != nil || has {
		t.Fatalf("表不存在应返回 false,nil，得到 %v,%v", has, err)
	}
	joined := strings.Join(rec.queries, "\n")
	if strings.Contains(joined, "FROM sys_user") || strings.Contains(joined, "count(") {
		t.Fatalf("表不存在时不应查询 sys_user: %s", joined)
	}
}

func TestHasAdminCountsWhenUserTableExists(t *testing.T) {
	for _, count := range []int64{0, 2} {
		rec := &setupRecorder{tables: []string{"sys_other", "sys_user"}, count: count}
		db := setupFakeDB(t, rec)
		has, err := (&module{}).HasAdmin(db)
		if err != nil {
			t.Fatal(err)
		}
		if has != (count > 0) {
			t.Fatalf("count=%d 时 HasAdmin=%v", count, has)
		}
		if !strings.Contains(strings.Join(rec.queries, "\n"), "count(") {
			t.Fatalf("表存在时应查询超级管理员数量: %v", rec.queries)
		}
	}
}
