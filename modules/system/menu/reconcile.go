package menu

import (
	"fmt"

	"gorm.io/gorm"

	"nexadmin/core/seed"
)

// reconcileMenuShape 修「已知的历史形状」——不是新增出厂数据，所以不进迁移：
// 本仓库的规则是迁移只做结构变更，菜单这类出厂数据由 Seeder 负责（core/migrate 会警告 DML）。
//
// 播种只补不改（core/seed 按 code 判断，已存在的一律不动），所以老库必须在这里收敛一次。
// 每一步的条件只匹配「坏形状」本身，管理员自己挪过位置的菜单不会被拽回来；
// 收敛之后每次启动都是空操作（照旧发带条件的 UPDATE，但一行都命中不了）。
//
// 形状有很多种，套路只有三个：查目录 id、把若干行挪到新家、把空目录连同授权删掉（见下面的辅助函数）。
// 新增一种形状就是往 reconcileSteps 里加一项：在 reconcile_steps.go 写一个函数，这里加一行，
// 不要往已有的步骤里塞条件。两步之间要传东西就走 reconcileState。
// 这里没有版本水位：已部署的库都收敛过之前不能删步骤（留着只是几条空查询）。
//
// 返回值分别用于启动日志：检查了几项、实际改了几项。
func reconcileMenuShape(db *gorm.DB) (checked, fixed int, err error) {
	st := &reconcileState{}
	err = db.Transaction(func(tx *gorm.DB) error {
		for _, step := range reconcileSteps {
			if err := step.run(tx, st); err != nil {
				return fmt.Errorf("%s: %w", step.name, err)
			}
		}
		return nil
	})
	if err != nil {
		return st.checked, st.fixed, fmt.Errorf("菜单结构对账: %w", err)
	}
	// 交给启动日志统一打：空操作与「没跑」必须能区分（幂等钩子的固定要求）。
	// 走 seed.Report 而不是 db.Logger——GORM 这里是默认 logger，Info 是空实现。
	seed.ReportFrom(db.Statement.Context).AddReconcile(st.checked, st.fixed)
	return st.checked, st.fixed, nil
}

// reconcileSteps 是全部修补，按这个顺序在同一个事务里执行。执行序列有基准测试盯着
// （reconcile_test.go），改了这里先跑它。
var reconcileSteps = []struct {
	name string
	run  func(tx *gorm.DB, st *reconcileState) error
}{
	{"导入导出归组", reconcileIOGroup},
	{"支付中台提级", reconcilePayGroup},
	{"业务中心归组", reconcileBizGroup},
	{"系统监控归组", reconcileMonitorGroup},
	{"单子项目录归组", reconcileSingleChildDirs},
	{"消息中心隐藏", hideMessageCenter},
	{"开发与安全归组", reconcileDevGroup},
	{"设置页菜单隐藏", hideSettingsPages},
	{"内容管理拆散", reconcileContentGroup},
	{"一级菜单重排", reconcileTopLevelSort},
	{"AI 网关归组", reconcileAIGateway},
	{"官网二级重排", reconcileWebsiteSort},
	{"工作台图标", reconcileDashboardIcon},
	{"设备中心合并", reconcileDevicehub},
}

// reconcileState 是一次对账全程共用的东西：两个计数器，以及后面的步骤要复用的两个目录 id。
type reconcileState struct {
	checked, fixed int
	bizDirID       int64 // reconcileBizGroup 查到，reconcileMonitorGroup 用
	systemDirID    int64 // reconcileContentGroup 查到，reconcileAIGateway 用
}

// exec 发一条写操作：出错返回，影响行数计入 fixed。
func (st *reconcileState) exec(tx *gorm.DB, sql string, args ...any) error {
	res := tx.Exec(sql, args...)
	if res.Error != nil {
		return res.Error
	}
	st.fixed += int(res.RowsAffected)
	return nil
}

// apply 是「检查一项并顺手修」：checked 加一，再 exec。
func (st *reconcileState) apply(tx *gorm.DB, sql string, args ...any) error {
	st.checked++
	return st.exec(tx, sql, args...)
}

// dirID 返回 code 对应目录行的 id；目录不存在时为 0。
func dirID(tx *gorm.DB, code string) (int64, error) {
	var id int64
	if err := tx.Raw(`SELECT id FROM sys_menu WHERE code = ? AND type = 'dir' LIMIT 1`, code).Scan(&id).Error; err != nil {
		return 0, err
	}
	return id, nil
}

// childCount 返回目录下还挂着几个子项。
func childCount(tx *gorm.DB, id int64) (int64, error) {
	var n int64
	if err := tx.Raw(`SELECT COUNT(*) FROM sys_menu WHERE parent_id = ?`, id).Scan(&n).Error; err != nil {
		return 0, err
	}
	return n, nil
}

// menuSort 是一次归组里要挪的一行：权限码 + 新的 sort。
type menuSort struct {
	code string
	sort int
}

// moveFromTop 把还挂在顶级（parent_id = 0）的 items 挪进 to 目录。
func (st *reconcileState) moveFromTop(tx *gorm.DB, to int64, items []menuSort) error {
	for _, item := range items {
		if err := st.apply(tx, `UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = 0`, to, item.sort, item.code); err != nil {
			return err
		}
	}
	return nil
}

// moveFrom 把还挂在 from 目录下的 items 挪进 to 目录。
func (st *reconcileState) moveFrom(tx *gorm.DB, from, to int64, items []menuSort) error {
	for _, item := range items {
		if err := st.apply(tx, `UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ?`, to, item.sort, item.code, from); err != nil {
			return err
		}
	}
	return nil
}

// deleteDir 删掉一个已经没有子项的目录，连同它的角色授权——目录行没有独立用途，留着只会让
// 菜单管理出现幽灵节点。授权和目录两条写操作合计一次修复。
func (st *reconcileState) deleteDir(tx *gorm.DB, id int64) error {
	if err := tx.Exec(`DELETE FROM sys_role_menu WHERE menu_id = ?`, id).Error; err != nil {
		return err
	}
	if err := tx.Exec(`DELETE FROM sys_menu WHERE id = ?`, id).Error; err != nil {
		return err
	}
	st.fixed++
	return nil
}
