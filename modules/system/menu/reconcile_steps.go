package menu

import "gorm.io/gorm"

// 这里每一项是一种「已知的历史菜单形状」和它的收敛办法，由 reconcile.go 里的 reconcileSteps 按顺序执行。
// 所有的「只认旧形状」条件都是为了让收敛幂等：管理员自己挪过、改过、调过序的行一律不动。

// 导出中心（menu:jobs）与导入中心（imports:list）曾经各占一个顶级项，现在同属 dir:/io。
func reconcileIOGroup(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	ioID, err := dirID(tx, "dir:/io")
	if err != nil {
		return err
	}
	if ioID == 0 {
		return nil
	}
	if err := st.moveFromTop(tx, ioID, []menuSort{{"menu:jobs", 10}, {"imports:list", 20}}); err != nil {
		return err
	}

	// 导入中心曾被拖进「导出中心」菜单下：旧版插件清单把它种在顶级，而菜单管理的拖拽
	// 当时没拦「菜单挂菜单」。侧栏只渲染「目录 → 菜单」两层，挂在菜单下的菜单永远不可见——
	// 这个形状不可能是管理员的故意安排，所以不像目录之间的挪动，无条件拽回 dir:/io。
	// sort 跟在导出中心当前值之后（出厂值是 jobs=10、imports=20；管理员若调过 jobs 的
	// sort，按它 +10 排列，避免固定 20 与调过的 jobs 打平导致并列顺序不稳定）。
	st.checked++
	var underMenu int64
	if err := tx.Raw(`SELECT c.parent_id FROM sys_menu c JOIN sys_menu p ON p.id = c.parent_id
		WHERE c.code = ? AND c.type = 'menu' AND p.type = 'menu'`, "imports:list").Scan(&underMenu).Error; err != nil {
		return err
	}
	if underMenu == 0 {
		return nil
	}
	var jobsSort int64
	if err := tx.Raw(`SELECT sort FROM sys_menu WHERE code = ? AND type = 'menu'`, "menu:jobs").Scan(&jobsSort).Error; err != nil {
		return err
	}
	return st.exec(tx, `UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ?`, ioID, jobsSort+10, "imports:list", underMenu)
}

// 支付中台曾经是「目录 dir:/pay + 同名子项」，现在子项直接在一级；空出来的目录连同授权一起删。
func reconcilePayGroup(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	payDirID, err := dirID(tx, "dir:/pay")
	if err != nil {
		return err
	}
	if payDirID == 0 {
		return nil
	}
	if err := st.exec(tx, `UPDATE sys_menu SET parent_id = 0, sort = 60 WHERE code = ? AND parent_id = ?`, "pay:list", payDirID); err != nil {
		return err
	}
	kids, err := childCount(tx, payDirID)
	if err != nil {
		return err
	}
	if kids != 0 {
		return nil
	}
	return st.deleteDir(tx, payDirID)
}

// 证件实名、支付中台、在线客服、工单中心、审批中心原先各占一个顶级项，现在同属「业务中心」。
// 目录由出厂种子建好；这里只把「还留在顶级」的老行挂上去，管理员自己挪到别处的不动。
func reconcileBizGroup(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	bizDirID, err := dirID(tx, "dir:/biz")
	if err != nil {
		return err
	}
	st.bizDirID = bizDirID
	if bizDirID == 0 {
		return nil
	}
	if err := st.moveFromTop(tx, bizDirID, []menuSort{
		{"realname:list", 10}, {"pay:list", 20}, {"im:list", 30}, {"ticket:list", 40},
		{"workflow:list", 50}, {"devicehub:list", 60}, {"crm:list", 90},
	}); err != nil {
		return err
	}
	// 知识库与报表中心在组内同占 sort 70（报表由系统监控归组设成 70，知识库出厂也是 70），
	// 顺序靠 ID 兜底不稳定；只在「仍是 70」时贴到 80，管理员调过序的不动。
	return st.apply(tx, `UPDATE sys_menu SET sort = 80 WHERE code = ? AND parent_id = ? AND sort = 70`, "kb:list", bizDirID)
}

// 报表中心曾挂在「系统监控」下（业务分析不是运维监控），AI 助手也是个人入口而不是监控项。
// 只认「仍挂在系统监控目录」的旧形状，管理员自己挪过的不动。
func reconcileMonitorGroup(tx *gorm.DB, st *reconcileState) error {
	monitorDirID, err := dirID(tx, "dir:/monitor")
	if err != nil {
		return err
	}
	if monitorDirID == 0 {
		return nil
	}
	if st.bizDirID != 0 {
		if err := st.apply(tx, `UPDATE sys_menu SET parent_id = ?, sort = 70 WHERE code = ? AND parent_id = ?`, st.bizDirID, "report:view", monitorDirID); err != nil {
			return err
		}
	}
	return st.apply(tx, `UPDATE sys_menu SET parent_id = 0, sort = 80 WHERE code = ? AND parent_id = ?`, "assistant:use", monitorDirID)
}

// 客户主数据、AI 网关曾各是「同名目录 + 唯一子项」：旧规则把子项提到顶级；2026-11 起两页都归组
// （crm → dir:/biz、aigateway → dir:/system，见各自 plugin.yaml），老库直接迁到新家。
// 只在目录下恰好一个子项时收敛这个旧形状；管理员自己加过页面的目录不动。空目录连同授权一起删。
func reconcileSingleChildDirs(tx *gorm.DB, st *reconcileState) error {
	for _, item := range []struct {
		dir, child, parent string
		sort               int
	}{{"dir:/crm", "crm:list", "dir:/biz", 90}, {"dir:/ai", "aigateway:list", "dir:/system", 85}} {
		st.checked++
		dir, err := dirID(tx, item.dir)
		if err != nil {
			return err
		}
		parent, err := dirID(tx, item.parent)
		if err != nil {
			return err
		}
		if dir == 0 {
			continue
		}
		kids, err := childCount(tx, dir)
		if err != nil {
			return err
		}
		if kids != 1 || parent == 0 {
			// parent 为 0 是新家目录不存在（不该发生：两个目录都是出厂种子）：不动子项也不删旧目录，等下次收敛
			continue
		}
		if err := st.exec(tx, `UPDATE sys_menu SET parent_id = ?, sort = ? WHERE code = ? AND parent_id = ?`, parent, item.sort, item.child, dir); err != nil {
			return err
		}
		if err := st.deleteDir(tx, dir); err != nil {
			return err
		}
	}
	return nil
}

// 消息中心是个人收件箱（顶栏铃铛已有「查看全部」），不再列在「内容管理」下。
// 只隐藏、不删行：权限点与角色授权仍引用它。条件匹配「仍可见」的旧形状，收敛后不再写库。
func hideMessageCenter(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	var visible int64
	if err := tx.Raw(`SELECT COUNT(*) FROM sys_menu WHERE code = ? AND hidden = false`, "message:list").Scan(&visible).Error; err != nil {
		return err
	}
	if visible == 0 {
		return nil
	}
	return st.exec(tx, `UPDATE sys_menu SET hidden = true WHERE code = ? AND hidden = false`, "message:list")
}

// 「开发与安全」从系统管理拆出：插件、定时任务、代码生成、表单设计、多语言、审计/身份/单点登录、
// 开放平台曾全堆在系统管理。只挪「还挂在系统管理目录」的行，管理员自己挪过的不动。
func reconcileDevGroup(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	devDirID, err := dirID(tx, "dir:/dev")
	if err != nil {
		return err
	}
	systemDirID, err := dirID(tx, "dir:/system")
	if err != nil {
		return err
	}
	if devDirID == 0 || systemDirID == 0 {
		return nil
	}
	// 2026-11 一级菜单整体重排后，dir:/dev 的出厂 sort 是固定 100（见 seed.go）；
	// 旧库的排序贴合由 reconcileTopLevelSort 统一处理，这里不再按系统管理现值就近插入。
	return st.moveFrom(tx, systemDirID, devDirID, []menuSort{
		{"plugin:list", 10}, {"cron:list", 20}, {"codegen:list", 30}, {"formbuilder:design", 40},
		{"i18n-editor:list", 50}, {"audit:list", 60}, {"security:self", 70}, {"identity:list", 80},
		{"scim:list", 90}, {"saml:list", 100}, {"openapi:list", 110},
	})
}

// LDAP 配置、单点登录应用、地图服务已并进「系统设置」的分区：老库里它们还是侧栏可见的独立菜单。
// 只隐藏、不删行也不改父节点：权限点与角色授权仍引用这些行；挂到设置菜单下会让角色分配
// 自动带上祖先节点，等于顺手授予 settings:list。条件匹配「仍可见」的旧形状，收敛后不再写库。
func hideSettingsPages(tx *gorm.DB, st *reconcileState) error {
	st.checked += 3
	// hidden 在 PG 是 BOOLEAN，写 `hidden = 0` 在 PG 上直接报 42883（operator does not
	// exist: boolean = integer），MySQL/MariaDB 却照单全收——这类差异只有真跑 PG 才暴露。
	// false/true 三个字面量两边都认，所以这里不用 0/1。
	var visible int64
	if err := tx.Raw(`SELECT COUNT(*) FROM sys_menu WHERE code IN (?, ?, ?) AND hidden = false`,
		"ldap:list", "sso:list", "maps:config").Scan(&visible).Error; err != nil {
		return err
	}
	if visible == 0 {
		return nil
	}
	return st.exec(tx, `UPDATE sys_menu SET hidden = true WHERE code IN (?, ?, ?) AND hidden = false`, "ldap:list", "sso:list", "maps:config")
}

// 「内容管理」组拆散：只挪「仍挂在 dir:/content 下」的行，管理员自己挪到别处的不动。
// 子项 sort 用系统管理组里的出厂空位（通知公告 50、文件 70、媒体优化 100），不挤既有行；
// 消息中心是隐藏行，提到顶级（挂系统管理下会让角色分配顺手带上整个组，见 seed.go 注释）。
// 清空后删除目录并清掉它的授权。
func reconcileContentGroup(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	contentDirID, err := dirID(tx, "dir:/content")
	if err != nil {
		return err
	}
	sysDirID, err := dirID(tx, "dir:/system")
	if err != nil {
		return err
	}
	st.systemDirID = sysDirID
	if contentDirID == 0 {
		return nil
	}
	if sysDirID != 0 {
		if err := st.moveFrom(tx, contentDirID, sysDirID, []menuSort{{"notice:list", 50}, {"file:list", 70}, {"media:optimize", 100}}); err != nil {
			return err
		}
	}
	if err := st.apply(tx, `UPDATE sys_menu SET parent_id = 0 WHERE code = ? AND parent_id = ?`, "message:list", contentDirID); err != nil {
		return err
	}
	kids, err := childCount(tx, contentDirID)
	if err != nil {
		return err
	}
	if kids != 0 {
		return nil
	}
	return st.deleteDir(tx, contentDirID)
}

// 2026-11 一级菜单重排：一级项按「sort 仍是出厂旧值」贴到新号段。dir:/system 额外认 40——
// 更老的库一级还是旧号段（系统管理 = 40）。新号段整体见 seed.go / plugin.yaml，步距 10 留插空余量。
// aigateway 不在此列：它从顶级单项归入了 dir:/system，见 reconcileAIGateway。
func reconcileTopLevelSort(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	for _, r := range []struct {
		code string
		olds []int
		next int
	}{
		{"dir:/website", []int{65}, 20},
		{"dir:/io", []int{16}, 40},
		{"dir:/system", []int{20, 40}, 50},
		{"dir:/monitor", []int{40}, 60},
		{"dir:/biz", []int{55}, 70},
		{"assistant:use", []int{25}, 80},
		{"dir:/tenant", []int{50}, 90},
		{"dir:/dev", []int{25}, 100},
		{"about:view", []int{65}, 110},
		{"docs:view", []int{70}, 120},
		{"totp:manage", []int{90}, 140},
	} {
		if err := st.exec(tx, `UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = 0 AND sort IN ?`, r.next, r.code, r.olds); err != nil {
			return err
		}
	}
	return nil
}

// AI 网关从顶级单项归入系统管理（模型配置与「系统设置 → AI」同域）。认两种顶级旧值：
// 65（旧出厂）与 130（重排过渡值）。dir:/ai 下的更老形状由 reconcileSingleChildDirs 处理。
func reconcileAIGateway(tx *gorm.DB, st *reconcileState) error {
	if st.systemDirID == 0 {
		return nil
	}
	return st.apply(tx, `UPDATE sys_menu SET parent_id = ?, sort = 85 WHERE code = ? AND parent_id = 0 AND sort IN ?`,
		st.systemDirID, "aigateway:list", []int{65, 130})
}

// 官网插件二级同样按使用频率重排（打开网站 → 新闻/产品/页面/分类/留言 → 导航/特性/站点设置）。
// 按行收敛有已知边界：管理员只拖过组内个别项时，其余仍停在出厂值的行会被重排——
// 组内出厂值两两不同（1..9）且本表覆盖全组，完整调过序的组一行都不会命中。
func reconcileWebsiteSort(tx *gorm.DB, st *reconcileState) error {
	websiteDirID, err := dirID(tx, "dir:/website")
	if err != nil {
		return err
	}
	if websiteDirID == 0 {
		return nil
	}
	st.checked++
	for _, r := range []struct {
		code string
		old  int
		next int
	}{
		{"ext:/", 6, 1},
		{"website:post", 5, 2},
		{"website:product", 7, 3},
		{"website:product-category", 8, 5},
		{"website:message", 9, 6},
		{"website:nav", 2, 7},
		{"website:feature", 3, 8},
		{"website:setting", 1, 9},
	} {
		if err := st.exec(tx, `UPDATE sys_menu SET sort = ? WHERE code = ? AND parent_id = ? AND sort = ?`, r.next, r.code, websiteDirID, r.old); err != nil {
			return err
		}
	}
	return nil
}

// 工作台图标去重：收起图标栏里工作台的 LayoutDashboard 与应用中心的 LayoutGrid 都是 2×2 格子，
// 相邻两枚肉眼难分，出厂图标收敛为 House；管理员改过图标的行不动。
func reconcileDashboardIcon(tx *gorm.DB, st *reconcileState) error {
	return st.apply(tx, `UPDATE sys_menu SET icon = ? WHERE code = ? AND type = 'menu' AND icon = ?`,
		"House", "dashboard:view", "LayoutDashboard")
}

// 设备中心合并：总览页并成设备监控的第二个 Tab，老的 devicehub:overview 菜单隐藏，
// devicehub:list 菜单改用 /devicehub 作为唯一入口；旧深链由前端路由继续兜住。
// 只改仍指向旧路径的行，管理员自己改过路径/图标的不动。
func reconcileDevicehub(tx *gorm.DB, st *reconcileState) error {
	st.checked++
	var overviewID int64
	if err := tx.Raw(`SELECT id FROM sys_menu WHERE code = ? AND type = ? LIMIT 1`, "devicehub:overview", typeMenu).Scan(&overviewID).Error; err != nil {
		return err
	}
	if overviewID != 0 {
		if err := st.exec(tx, `UPDATE sys_menu SET hidden = true WHERE id = ? AND hidden = false`, overviewID); err != nil {
			return err
		}
	}
	return st.exec(tx, `UPDATE sys_menu SET path = ?, component = ?, title = ?, icon = ?, sort = ?
		WHERE code = ? AND type = ? AND path IN ?`,
		"/devicehub", "plugins/devicehub/DeviceCenterPage", "plugin_devicehub.center.menu", "Gauge", 60,
		"devicehub:list", typeMenu, []string{"/devicehub/monitor", "/devicehub"})
}
