package database

import (
	"context"
	"database/sql"
	"errors"
	"testing"
)

// singleTableSQL 是租户独立库路由的唯一闸门：只放行"只碰一张表、且与声明的库边界一致"的单表 DML。
// 这里把 GORM 的常见输出，以及注释、多语句、子查询、跨库 JOIN 这些已知绕过手法各钉一条。
// 改这个函数前先看这张表：新放行一类语句必须是刻意的，新拒绝一类语句不能悄悄丢掉合法查询。
func TestSingleTableSQL(t *testing.T) {
	tables := map[string]bool{"biz_order": true, "biz_order_item": true, "sys_user": false}
	allowed := []struct{ name, sql, table string }{
		{"gorm mysql 带反引号", "SELECT * FROM `biz_order` WHERE id = ?", "biz_order"},
		{"带筛选排序分页", "select id, amount from biz_order where tenant_id = ? and status = 'paid' order by id desc limit 10", "biz_order"},
		{"列名限定表名", "SELECT biz_order.id FROM biz_order WHERE biz_order.deleted_at IS NULL", "biz_order"},
		{"表别名", "SELECT * FROM biz_order AS o WHERE o.id = ?", "biz_order"},
		{"聚合", "SELECT count(*) FROM biz_order", "biz_order"},
		{"字符串里的关键字不算数", "SELECT * FROM biz_order WHERE name = 'drop table biz_order; -- ' AND note = \"it''s\"", "biz_order"},
		{"insert 列清单", "INSERT INTO biz_order (id, amount) VALUES (?, ?)", "biz_order"},
		{"insert 不带列清单", "INSERT INTO biz_order VALUES (?, ?)", "biz_order"},
		{"insert default values", "INSERT INTO biz_order DEFAULT VALUES", "biz_order"},
		{"mysql upsert", "INSERT INTO biz_order (id, amount) VALUES (?, ?) ON DUPLICATE KEY UPDATE amount = VALUES(amount)", "biz_order"},
		{"update", "UPDATE biz_order SET amount = ? WHERE id = ?", "biz_order"},
		{"gorm 软删除", "UPDATE `biz_order` SET `deleted_at`=? WHERE `biz_order`.`id` = ? AND `biz_order`.`deleted_at` IS NULL", "biz_order"},
		{"delete", "DELETE FROM biz_order WHERE id = ?", "biz_order"},
		{"postgres returning", "DELETE FROM biz_order WHERE id IN (?, ?) RETURNING id", "biz_order"},
		{"前后空白与换行", "\n  SELECT *\n\tFROM biz_order\n WHERE id = ?\n", "biz_order"},
		{"关键字大小写混写", "Select * From BIZ_ORDER Where id = ?", "biz_order"},
		{"同一边界内自连接", "SELECT o.* FROM biz_order o JOIN biz_order_item i ON i.order_id = o.id WHERE o.id = ?", "biz_order"},
		{"平台表走平台库", "SELECT * FROM sys_user WHERE id = ?", "sys_user"},
	}
	for _, c := range allowed {
		if !singleTableSQL(c.sql, c.table, tables) {
			t.Errorf("%s: 应放行 %q", c.name, c.sql)
		}
	}

	rejected := []struct{ name, sql, table string }{
		{"空语句", "", "biz_order"},
		{"只有动词", "   SELECT  ", "biz_order"},
		{"查的不是声明的表", "SELECT * FROM sys_user", "biz_order"},
		{"表名前缀相同的另一张表", "SELECT * FROM biz_order_item", "biz_order"},
		{"限定库名", "SELECT * FROM public.biz_order WHERE id = ?", "biz_order"},
		{"限定另一个库", "SELECT * FROM otherdb.biz_order", "biz_order"},
		{"多语句", "DELETE FROM biz_order WHERE id = ?; DROP TABLE sys_user", "biz_order"},
		{"行注释", "SELECT * FROM biz_order -- x", "biz_order"},
		{"块注释", "SELECT * FROM biz_order /* x */", "biz_order"},
		{"mysql 注释", "SELECT * FROM biz_order # x", "biz_order"},
		{"逗号连表", "SELECT * FROM biz_order, sys_user", "biz_order"},
		{"带别名的逗号连表", "SELECT * FROM biz_order o, biz_order_item i", "biz_order"},
		{"跨库 JOIN", "SELECT * FROM biz_order JOIN sys_user ON sys_user.id = biz_order.user_id", "biz_order"},
		{"JOIN 限定库名", "SELECT * FROM biz_order JOIN otherdb.biz_order_item ON 1=1", "biz_order"},
		{"JOIN 未登记的表", "SELECT * FROM biz_order JOIN biz_unknown ON 1=1", "biz_order"},
		{"delete 里 JOIN", "DELETE FROM biz_order JOIN sys_user ON 1=1", "biz_order"},
		{"update 里 JOIN", "UPDATE biz_order JOIN sys_user ON 1=1 SET amount = 1", "biz_order"},
		{"子查询读平台表", "SELECT * FROM biz_order WHERE id IN (SELECT id FROM sys_user)", "biz_order"},
		{"同表子查询", "SELECT * FROM biz_order WHERE id IN (SELECT id FROM biz_order)", "biz_order"},
		{"标量子查询", "UPDATE biz_order SET amount = (SELECT max(amount) FROM biz_order)", "biz_order"},
		{"insert select", "INSERT INTO biz_order (amount) SELECT amount FROM sys_user", "biz_order"},
		{"values 里的子查询", "INSERT INTO biz_order (amount) VALUES ((SELECT max(amount) FROM biz_order))", "biz_order"},
		{"CTE", "WITH x AS (SELECT 1) SELECT * FROM biz_order", "biz_order"},
		{"union", "SELECT * FROM biz_order UNION SELECT * FROM sys_user", "biz_order"},
		{"intersect", "SELECT * FROM biz_order INTERSECT SELECT * FROM sys_user", "biz_order"},
		{"except", "SELECT * FROM biz_order EXCEPT SELECT * FROM sys_user", "biz_order"},
		{"mysql 多表 delete", "DELETE biz_order, biz_order_item FROM biz_order WHERE id = ?", "biz_order"},
		{"mysql 多表 update", "UPDATE biz_order, biz_order_item SET amount = 1", "biz_order"},
		{"mysql delete using", "DELETE FROM biz_order USING biz_order, sys_user", "biz_order"},
		{"mysql 多表删除的别名写法", "DELETE o, i FROM biz_order o JOIN biz_order_item i ON 1=1", "biz_order"},
		{"straight_join 连平台表", "SELECT * FROM biz_order STRAIGHT_JOIN sys_user ON sys_user.id = biz_order.user_id", "biz_order"},
		{"straight_join 限定库名", "SELECT * FROM biz_order STRAIGHT_JOIN otherdb.biz_order_item ON 1=1", "biz_order"},
		{"delete 带别名", "DELETE FROM biz_order AS o WHERE o.id = ?", "biz_order"},
		{"update 带别名", "UPDATE biz_order o SET amount = 1 WHERE o.id = ?", "biz_order"},
		{"select for update", "SELECT * FROM biz_order WHERE id = ? FOR UPDATE", "biz_order"},
		{"select into 变量", "SELECT id INTO @v FROM biz_order", "biz_order"},
		{"drop", "DROP TABLE biz_order", "biz_order"},
		{"truncate", "TRUNCATE biz_order", "biz_order"},
		{"alter", "ALTER TABLE biz_order ADD x INT", "biz_order"},
		{"call", "CALL biz_order()", "biz_order"},
		{"load data", "LOAD DATA INFILE '/tmp/x' INTO TABLE biz_order", "biz_order"},
		{"未闭合的字符串", "SELECT * FROM biz_order WHERE name = 'x", "biz_order"},
		{"反斜杠转义", "SELECT * FROM biz_order WHERE name = 'it\\'s'", "biz_order"},
		{"反斜杠本身", "SELECT * FROM biz_order WHERE name = 'a\\'", "biz_order"},
	}
	for _, c := range rejected {
		if singleTableSQL(c.sql, c.table, tables) {
			t.Errorf("%s: 应拒绝 %q", c.name, c.sql)
		}
	}
}

// selectPool 是路由池的入口：没有租户 route、route 不属于本实例、语句不安全，一律拒绝。
func TestSelectPool(t *testing.T) {
	owner := &isolation{tables: map[string]bool{"biz_order": true, "sys_user": false}}
	p := &routingPool{owner: owner}

	// sql.Open 不会立刻建连接，这里只需要一个真实的 *sql.DB 作指针比较。
	pool, err := sql.Open("mysql", "u:p@tcp(127.0.0.1:1)/db")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = pool.Close() }()
	ctx := context.WithValue(context.Background(), routeKey{}, route{owner: owner, pool: pool, table: "biz_order"})

	if _, err := p.selectPool(ctx, "SELECT * FROM biz_order WHERE id = ?"); err != nil {
		t.Errorf("带 route 的单表查询应放行，得到 %v", err)
	} else if got, _ := p.selectPool(ctx, "SELECT * FROM biz_order WHERE id = ?"); got != pool {
		t.Error("应返回 route 声明的租户库连接池")
	}

	unsafe := []struct {
		name string
		ctx  context.Context
		sql  string
	}{
		{"没有 route 的裸查询", context.Background(), "SELECT * FROM biz_order"},
		{"route 属于别的 isolation 实例", context.WithValue(context.Background(), routeKey{}, route{owner: &isolation{}, pool: pool, table: "biz_order"}), "SELECT * FROM biz_order"},
		{"语句不是 route 声明的那张表", ctx, "SELECT * FROM sys_user"},
		{"跨库语句", ctx, "SELECT * FROM biz_order JOIN sys_user ON 1=1"},
	}
	for _, c := range unsafe {
		if _, err := p.selectPool(c.ctx, c.sql); !errors.Is(err, ErrUnsafeRoute) {
			t.Errorf("%s: 应返回 ErrUnsafeRoute，得到 %v", c.name, err)
		}
	}
}

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{"mysql": "mysql", "mariadb": "mysql", "postgres": "postgres", "postgresql": "postgres"} {
		if got, err := Normalize(in); err != nil || got != want {
			t.Errorf("Normalize(%q) = %q, %v；想要 %q", in, got, err, want)
		}
	}
	for _, in := range []string{"", "sqlite", "MySQL", "mysql "} {
		if _, err := Normalize(in); err == nil {
			t.Errorf("Normalize(%q) 应报错", in)
		}
	}
}
