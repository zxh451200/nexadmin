-- 行级数据规则：data_scope=rule 的角色按 scope_rule 模板编译出行级过滤条件（core/datascope/expr.go 的 DSL）。
-- 模板占位符 {userId}/{deptId}/{tenantId} 编译期取值绑定；语法不合法的角色保存时即被拒绝，存量列允许为空。
ALTER TABLE sys_role ADD COLUMN scope_rule VARCHAR(2048) NOT NULL DEFAULT '';
