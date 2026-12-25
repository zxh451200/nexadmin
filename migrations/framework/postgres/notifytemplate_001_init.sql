-- 通知模板：按租户维护短信 / 邮件 / 微信模板（软删除）
CREATE TABLE sys_notify_template (
  id BIGINT NOT NULL,
  tenant_id BIGINT NOT NULL,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  channel VARCHAR(32) NOT NULL,
  subject VARCHAR(256),
  content TEXT NOT NULL,
  variables TEXT,
  status SMALLINT NOT NULL DEFAULT 1,
  remark VARCHAR(512),
  created_at TIMESTAMP(3) NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL,
  deleted_at TIMESTAMP(3) NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_sys_notify_template_tenant_code ON sys_notify_template (tenant_id, code);
CREATE INDEX idx_sys_notify_template_channel ON sys_notify_template (channel);
CREATE INDEX idx_sys_notify_template_deleted ON sys_notify_template (deleted_at);
