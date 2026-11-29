-- 异地备份：备份成功后按设置上传对象存储（与文件模块同一套 storage.*，local/S3 兼容）。
-- remote_status：off（未开启或未上传）/ ok / failed；失败原因进 remote_error，本地文件仍是主副本。
ALTER TABLE sys_backup ADD COLUMN remote_status VARCHAR(16) NOT NULL DEFAULT 'off';
ALTER TABLE sys_backup ADD COLUMN remote_error VARCHAR(500) NOT NULL DEFAULT '';
ALTER TABLE sys_backup_setting ADD COLUMN remote BOOLEAN NOT NULL DEFAULT FALSE;
