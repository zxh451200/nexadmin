package menu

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

// reconcileMenuShape 每次启动都在真库上跑，单测连不上库。这里用一个会记录 SQL 的假驱动把它的
// 执行序列（语句 + 参数）录下来，和基准比对：改这段逻辑时序列不变，就是行为不变。
// 新增一种修补会改变序列——确认是刻意的，再按失败信息更新基准。

// shapeRecorder 记录执行序列。old=true 模拟"每个历史形状都还没收敛"的老库，让所有分支都走到；
// old=false 模拟已经收敛过的库，所有查询都查不到东西，应该一条写操作都不发。
type shapeRecorder struct {
	lines []string
	old   bool
}

func (r *shapeRecorder) add(kind, query string, args []driver.NamedValue) {
	parts := make([]string, 0, len(args))
	for _, a := range args {
		parts = append(parts, fmt.Sprint(a.Value))
	}
	r.lines = append(r.lines, kind+" "+strings.Join(strings.Fields(query), " ")+" | "+strings.Join(parts, ", "))
}

var shapeDirIDs = map[string]int64{
	"dir:/io": 101, "dir:/pay": 102, "dir:/biz": 103, "dir:/monitor": 104, "dir:/crm": 105,
	"dir:/system": 106, "dir:/ai": 107, "dir:/dev": 108, "dir:/content": 109, "dir:/website": 110,
}

// answer 按语句形状给出固定答案；出现没见过的查询直接报错，逼着维护者更新这份表。
func (r *shapeRecorder) answer(query string, args []driver.NamedValue) (driver.Rows, error) {
	q := strings.Join(strings.Fields(query), " ")
	if !r.old {
		return &shapeRows{}, nil
	}
	var vals []driver.Value
	switch {
	case strings.HasPrefix(q, "SELECT id FROM sys_menu WHERE code = ? AND type = 'dir'"):
		vals = []driver.Value{shapeDirIDs[args[0].Value.(string)]}
	case strings.HasPrefix(q, "SELECT c.parent_id FROM sys_menu c"):
		vals = []driver.Value{int64(501)}
	case strings.HasPrefix(q, "SELECT sort FROM sys_menu WHERE code = ? AND type = 'menu'"):
		vals = []driver.Value{int64(16)}
	case strings.HasPrefix(q, "SELECT COUNT(*) FROM sys_menu WHERE parent_id = ?"):
		// crm、ai 两个旧目录下恰好一个子项（要收敛）；其余目录已经空了（要删）
		var n int64
		if id := args[0].Value; id == int64(105) || id == int64(107) {
			n = 1
		}
		vals = []driver.Value{n}
	case strings.HasPrefix(q, "SELECT COUNT(*) FROM sys_menu WHERE code = ? AND hidden = false"):
		vals = []driver.Value{int64(1)}
	case strings.HasPrefix(q, "SELECT COUNT(*) FROM sys_menu WHERE code IN"):
		vals = []driver.Value{int64(3)}
	case strings.HasPrefix(q, "SELECT id FROM sys_menu WHERE code = ? AND type = ? LIMIT 1"):
		vals = []driver.Value{int64(120)}
	default:
		return nil, fmt.Errorf("录制驱动不认识的查询: %s", q)
	}
	return &shapeRows{vals: vals}, nil
}

type shapeDriver struct{}

func (shapeDriver) Open(string) (driver.Conn, error) { return shapeConn{}, nil }

var shapeRec *shapeRecorder // 测试不并行，一次只对一个录制器

var registerShape sync.Once

type shapeConn struct{}

func (shapeConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("录制驱动只支持直接执行")
}
func (shapeConn) Close() error { return nil }

func (c shapeConn) Begin() (driver.Tx, error) { return shapeTx{}, nil }

func (c shapeConn) ExecContext(_ context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	shapeRec.add("E", query, args)
	var n int64
	if shapeRec.old {
		n = 1
	}
	return shapeResult{n: n}, nil
}

func (c shapeConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	shapeRec.add("Q", query, args)
	return shapeRec.answer(query, args)
}

type shapeTx struct{}

func (shapeTx) Commit() error   { return nil }
func (shapeTx) Rollback() error { return nil }

type shapeResult struct{ n int64 }

func (r shapeResult) LastInsertId() (int64, error) { return 0, nil }
func (r shapeResult) RowsAffected() (int64, error) { return r.n, nil }

type shapeRows struct{ vals []driver.Value }

func (*shapeRows) Columns() []string { return []string{"v"} }
func (*shapeRows) Close() error      { return nil }
func (r *shapeRows) Next(dest []driver.Value) error {
	if len(r.vals) == 0 {
		return io.EOF
	}
	dest[0] = r.vals[0]
	r.vals = r.vals[1:]
	return nil
}

func shapeDB(t *testing.T, rec *shapeRecorder) *gorm.DB {
	t.Helper()
	shapeRec = rec
	registerShape.Do(func() { sql.Register("nexadmin_menu_shape", shapeDriver{}) })
	raw, err := sql.Open("nexadmin_menu_shape", "")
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

func runShape(t *testing.T, old bool) (string, int, int) {
	t.Helper()
	rec := &shapeRecorder{old: old}
	checked, fixed, err := reconcileMenuShape(shapeDB(t, rec))
	if err != nil {
		t.Fatalf("reconcileMenuShape: %v", err)
	}
	return strings.Join(rec.lines, "\n"), checked, fixed
}

// 基准：reconcileMenuShape 在两种库上的完整执行序列（Q 查询 / E 写操作，后面是参数）。
// 改对账逻辑导致这里变红时，先确认新序列是刻意的，再更新基准和下面的 checked / fixed。
const shapeGoldenOld = `Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/io
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 101, 10, menu:jobs
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 101, 20, imports:list
Q SELECT c.parent_id FROM sys_menu c JOIN sys_menu p ON p.id = c.parent_id WHERE c.code = ? AND c.type = 'menu' AND p.type = 'menu' | imports:list
Q SELECT sort FROM sys_menu WHERE code = ? AND type = 'menu' | menu:jobs
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 101, 26, imports:list, 501
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/pay
E UPDATE sys_menu SET parent_id = 0, sort = 60 WHERE code = ? AND parent_id = ? | pay:list, 102
Q SELECT COUNT(*) FROM sys_menu WHERE parent_id = ? | 102
E DELETE FROM sys_role_menu WHERE menu_id = ? | 102
E DELETE FROM sys_menu WHERE id = ? | 102
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/biz
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 10, realname:list
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 20, pay:list
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 30, im:list
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 40, ticket:list
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 50, workflow:list
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 60, devicehub:list
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0 | 103, 90, crm:list
E UPDATE sys_menu SET sort = 80 WHERE code = ? AND parent_id = ? AND sort = 70 | kb:list, 103
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/monitor
E UPDATE sys_menu SET parent_id = ?, sort = 70 WHERE code = ? AND parent_id = ? | 103, report:view, 104
E UPDATE sys_menu SET parent_id = 0, sort = 80 WHERE code = ? AND parent_id = ? | assistant:use, 104
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/crm
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/biz
Q SELECT COUNT(*) FROM sys_menu WHERE parent_id = ? | 105
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 103, 90, crm:list, 105
E DELETE FROM sys_role_menu WHERE menu_id = ? | 105
E DELETE FROM sys_menu WHERE id = ? | 105
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/ai
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/system
Q SELECT COUNT(*) FROM sys_menu WHERE parent_id = ? | 107
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 106, 85, aigateway:list, 107
E DELETE FROM sys_role_menu WHERE menu_id = ? | 107
E DELETE FROM sys_menu WHERE id = ? | 107
Q SELECT COUNT(*) FROM sys_menu WHERE code = ? AND hidden = false | message:list
E UPDATE sys_menu SET hidden = true WHERE code = ? AND hidden = false | message:list
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/dev
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/system
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 10, plugin:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 20, cron:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 30, codegen:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 40, formbuilder:design, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 50, i18n-editor:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 60, audit:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 70, security:self, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 80, identity:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 90, scim:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 100, saml:list, 106
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 108, 110, openapi:list, 106
Q SELECT COUNT(*) FROM sys_menu WHERE code IN (?, ?, ?) AND hidden = false | ldap:list, sso:list, maps:config
E UPDATE sys_menu SET hidden = true WHERE code IN (?, ?, ?) AND hidden = false | ldap:list, sso:list, maps:config
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/content
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/system
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 106, 50, notice:list, 109
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 106, 70, file:list, 109
E UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ? | 106, 100, media:optimize, 109
E UPDATE sys_menu SET parent_id = 0 WHERE code = ? AND parent_id = ? | message:list, 109
Q SELECT COUNT(*) FROM sys_menu WHERE parent_id = ? | 109
E DELETE FROM sys_role_menu WHERE menu_id = ? | 109
E DELETE FROM sys_menu WHERE id = ? | 109
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 20, dir:/website, 65
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 40, dir:/io, 16
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?,?) | 50, dir:/system, 20, 40
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 60, dir:/monitor, 40
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 70, dir:/biz, 55
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 80, assistant:use, 25
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 90, dir:/tenant, 50
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 100, dir:/dev, 25
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 110, about:view, 65
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 120, docs:view, 70
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 140, totp:manage, 90
E UPDATE sys_menu SET parent_id = ?, sort = 85 WHERE code = ? AND parent_id = 0 AND sort IN (?,?) | 106, aigateway:list, 65, 130
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/website
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 1, ext:/, 110, 6
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 2, website:post, 110, 5
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 3, website:product, 110, 7
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 5, website:product-category, 110, 8
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 6, website:message, 110, 9
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 7, website:nav, 110, 2
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 8, website:feature, 110, 3
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ? | 9, website:setting, 110, 1
E UPDATE sys_menu SET icon = ? WHERE code = ? AND type = 'menu' AND icon = ? | House, dashboard:view, LayoutDashboard
Q SELECT id FROM sys_menu WHERE code = ? AND type = ? LIMIT 1 | devicehub:overview, menu
E UPDATE sys_menu SET hidden = true WHERE id = ? AND hidden = false | 120
E UPDATE sys_menu SET path = ?, component = ?, title = ?, icon = ?, sort = ? WHERE code = ? AND type = ? AND path IN (?,?) | /devicehub, plugins/devicehub/DeviceCenterPage, plugin_devicehub.center.menu, Gauge, 60, devicehub:list, menu, /devicehub/monitor, /devicehub`

const shapeGoldenFresh = `Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/io
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/pay
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/biz
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/monitor
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/crm
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/biz
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/ai
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/system
Q SELECT COUNT(*) FROM sys_menu WHERE code = ? AND hidden = false | message:list
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/dev
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/system
Q SELECT COUNT(*) FROM sys_menu WHERE code IN (?, ?, ?) AND hidden = false | ldap:list, sso:list, maps:config
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/content
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/system
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 20, dir:/website, 65
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 40, dir:/io, 16
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?,?) | 50, dir:/system, 20, 40
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 60, dir:/monitor, 40
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 70, dir:/biz, 55
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 80, assistant:use, 25
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 90, dir:/tenant, 50
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 100, dir:/dev, 25
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 110, about:view, 65
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 120, docs:view, 70
E UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN (?) | 140, totp:manage, 90
Q SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1 | dir:/website
E UPDATE sys_menu SET icon = ? WHERE code = ? AND type = 'menu' AND icon = ? | House, dashboard:view, LayoutDashboard
Q SELECT id FROM sys_menu WHERE code = ? AND type = ? LIMIT 1 | devicehub:overview, menu
E UPDATE sys_menu SET path = ?, component = ?, title = ?, icon = ?, sort = ? WHERE code = ? AND type = ? AND path IN (?,?) | /devicehub, plugins/devicehub/DeviceCenterPage, plugin_devicehub.center.menu, Gauge, 60, devicehub:list, menu, /devicehub/monitor, /devicehub`

func TestReconcileMenuShapeStatementSequence(t *testing.T) {
	cases := []struct {
		name        string
		old         bool
		golden      string
		wantChecked int
		wantFixed   int
	}{
		{"old", true, shapeGoldenOld, 44, 60},
		{"fresh", false, shapeGoldenFresh, 14, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, checked, fixed := runShape(t, c.old)
			if got != c.golden || checked != c.wantChecked || fixed != c.wantFixed {
				t.Errorf("执行序列变了（checked=%d fixed=%d，基准 %d/%d）。\n实际：\n%s\n基准：\n%s", checked, fixed, c.wantChecked, c.wantFixed, got, c.golden)
			}
		})
	}
}

// 已经收敛过的库：对账必须是空操作——照旧发带条件的 UPDATE 可以（一行都命中不了），但不能有任何改动
// （幂等钩子的固定要求）。
func TestReconcileMenuShapeIsNoOpOnFreshDatabase(t *testing.T) {
	seq, _, fixed := runShape(t, false)
	if fixed != 0 {
		t.Errorf("收敛过的库不应再有改动，fixed=%d", fixed)
	}
	for _, line := range strings.Split(seq, "\n") {
		if strings.HasPrefix(line, "E ") && !strings.Contains(line, " WHERE ") {
			t.Errorf("每次启动都会发出的写操作必须带 WHERE 条件: %s", line)
		}
	}
}
