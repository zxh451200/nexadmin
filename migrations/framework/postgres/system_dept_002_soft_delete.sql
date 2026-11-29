-- 部门接入回收站：加软删除列。path 含雪花 ID 天然唯一、sys_dept 没有需要降级的唯一索引；
-- 保留策略：软删除时 sys_role_dept 引用原样保留（还原后数据范围不丢），彻底删除才随回收站级联清理。
ALTER TABLE sys_dept ADD COLUMN deleted_at TIMESTAMP(3) NULL;
CREATE INDEX idx_sys_dept_deleted ON sys_dept (deleted_at);
