-- Passkey（WebAuthn）凭据表：凭据 ID 是 base64url 的 rawId（primaryKey）；userHandle = 用户 ID 的 8 字节大端。
-- challenge 存共享缓存不落库；签名计数回退标记 cloned_warning 后该凭据拒绝登录。
CREATE TABLE sys_webauthn_credential (
  id VARCHAR(512) NOT NULL,
  tenant_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  name VARCHAR(100) NOT NULL DEFAULT '',
  public_key BLOB NOT NULL,
  attestation VARCHAR(32) NOT NULL DEFAULT '',
  transports VARCHAR(120) NOT NULL DEFAULT '',
  sign_count INT UNSIGNED NOT NULL DEFAULT 0,
  cloned_warning TINYINT(1) NOT NULL DEFAULT 0,
  last_used_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_sys_webauthn_user ON sys_webauthn_credential (user_id);
