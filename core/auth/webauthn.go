package auth

// Passkey（WebAuthn）登录与凭据管理：
//
//	POST /auth/webauthn/login/begin   公开：下发可发现凭据（passkey）的断言挑战
//	POST /auth/webauthn/login/finish  公开：校验断言 -> PreLogin -> FinishLogin（二次验证门照常生效）
//	POST /auth/webauthn/register/begin   需登录：下发凭据注册挑战（resident key，供 passkey 登录）
//	POST /auth/webauthn/register/finish  需登录：校验 attestation 并落库
//	GET  /auth/webauthn/credentials      需登录：当前用户凭据清单
//	DELETE /auth/webauthn/credentials/:id 需登录：删除本人凭据
//
// 凭据 ID 以 base64url 存 sys_webauthn_credential；userHandle = 用户 ID 的 8 字节大端。
// 挑战一次性、2 分钟有效，存共享缓存（多实例可续）；签名计数回退时标记克隆并拒绝后续登录。

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"go.uber.org/zap"
	"gorm.io/gorm"

	"nexadmin/core/cache"
	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

// WebAuthnCredential 对应 sys_webauthn_credential。
type WebAuthnCredential struct {
	ID            string     `gorm:"primaryKey;size:512"` // base64url(credential ID)
	TenantID      int64      `gorm:"index"`
	UserID        idgen.ID   `gorm:"index"`
	Name          string     `gorm:"size:100;not null;default:''"`
	PublicKey     []byte     `gorm:"not null"`
	Attestation   string     `gorm:"size:32;not null;default:''"`
	Transports    string     `gorm:"size:120;not null;default:''"` // CSV：usb/nfc/ble/internal/hybrid
	SignCount     uint32     `gorm:"not null;default:0"`
	ClonedWarning bool       `gorm:"not null;default:false"`
	LastUsedAt    *time.Time `gorm:""`
	CreatedAt     time.Time  `gorm:"not null"`
}

func (WebAuthnCredential) TableName() string { return "sys_webauthn_credential" }

// waUser 实现 webauthn.User：userHandle = 用户 ID 的 8 字节大端（≤64 字节且与账号一一对应）。
type waUser struct {
	u     *User
	creds []webauthn.Credential
}

func (w *waUser) WebAuthnID() []byte {
	b := make([]byte, 8)
	binary.BigEndian.PutUint64(b, uint64(w.u.ID))
	return b
}
func (w *waUser) WebAuthnName() string        { return w.u.Username }
func (w *waUser) WebAuthnDisplayName() string { return w.u.Nickname }
func (w *waUser) WebAuthnCredentials() []webauthn.Credential {
	return append([]webauthn.Credential(nil), w.creds...)
}

func waStoredToLib(row *WebAuthnCredential) (*webauthn.Credential, error) {
	rawID, err := base64.RawURLEncoding.DecodeString(row.ID)
	if err != nil {
		return nil, err
	}
	var transport []protocol.AuthenticatorTransport
	for _, t := range strings.Split(row.Transports, ",") {
		if t != "" {
			transport = append(transport, protocol.AuthenticatorTransport(t))
		}
	}
	return &webauthn.Credential{
		ID:              rawID,
		PublicKey:       row.PublicKey,
		AttestationType: row.Attestation,
		Transport:       transport,
		Authenticator:   webauthn.Authenticator{SignCount: row.SignCount},
	}, nil
}

// WebAuthnStore 是 passkey 能力的宿主：由 core/router.go 用 DB 装配后挂到 auth.Handler。
type WebAuthnStore struct {
	DB  *gorm.DB
	Svc *Service
	// Enabled 为 nil 时能力关闭；core/router.go 注入配置与设置页的运行时开关。
	Enabled func(context.Context) bool
	// Log 为 nil 时静默；安全决策（校验失败/克隆拒绝）写一条含原因的 warn，方便排查被拒登录。
	Log *zap.Logger
}

func (w *WebAuthnStore) enabled(ctx context.Context) bool {
	return w != nil && w.Enabled != nil && w.Enabled(ctx)
}

func (w *WebAuthnStore) available(c *gin.Context) bool {
	if !w.enabled(c.Request.Context()) || w.DB == nil || w.Svc == nil {
		return false
	}
	_, err := waFromRequest(c)
	return err == nil
}

func (w *WebAuthnStore) requireEnabled(c *gin.Context) bool {
	if w.enabled(c.Request.Context()) {
		return true
	}
	response.Fail(c, response.Forbidden("auth.passkey_disabled"))
	return false
}

func (w *WebAuthnStore) warn(c *gin.Context, msg string, err error) {
	if w.Log == nil {
		return
	}
	fields := []zap.Field{zap.String("ip", c.ClientIP()), zap.String("path", c.Request.URL.Path)}
	if err != nil {
		fields = append(fields, zap.Error(err))
	}
	w.Log.Warn("webauthn: "+msg, fields...)
}

const waChallengeTTL = 2 * time.Minute

func waChallengeKey(id string) string {
	h := sha256.Sum256([]byte(id))
	return cache.GlobalKey("auth", "webauthn-challenge", hex.EncodeToString(h[:]))
}

// waFromRequest 按请求推导 RP：rPID = 去端口主机名；origin = scheme://host（优先 X-Forwarded-Proto）。
func waFromRequest(c *gin.Context) (*webauthn.WebAuthn, error) {
	host := c.Request.Host
	if strings.HasPrefix(host, "[") { // IPv6 字面量 [::1]:8080
		if i := strings.Index(host, "]"); i > 0 {
			host = host[1:i]
		}
	} else if i := strings.LastIndex(host, ":"); i > 0 {
		host = host[:i]
	}
	scheme := "http"
	if c.Request.TLS != nil {
		scheme = "https"
	} else if p := c.GetHeader("X-Forwarded-Proto"); p != "" {
		scheme = p
	}
	if scheme != "https" && host != "localhost" && !strings.HasSuffix(host, ".localhost") {
		return nil, errors.New("webauthn: HTTPS required")
	}
	cfg := &webauthn.Config{
		RPID:          host,
		RPDisplayName: "NexAdmin",
		RPOrigins:     []string{scheme + "://" + c.Request.Host},
	}
	return webauthn.New(cfg)
}

// waSaveChallenge 把会话数据与一次性挑战 ID 绑定落缓存，返回挑战 ID。
func (w *WebAuthnStore) waSaveChallenge(ctx context.Context, session *webauthn.SessionData) (string, error) {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	id := base64.RawURLEncoding.EncodeToString(b)
	raw, err := json.Marshal(session)
	if err != nil {
		return "", err
	}
	if err := w.Svc.cache.Set(ctx, waChallengeKey(id), string(raw), waChallengeTTL); err != nil {
		return "", err
	}
	return id, nil
}

func (w *WebAuthnStore) waTakeChallenge(ctx context.Context, id string) (*webauthn.SessionData, bool, error) {
	raw, err := w.Svc.cache.Get(ctx, waChallengeKey(id))
	if errors.Is(err, cache.ErrNotFound) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	// 一次性：先删再解，失败也不可重放
	_ = w.Svc.cache.Del(ctx, waChallengeKey(id))
	var session webauthn.SessionData
	if err := json.Unmarshal([]byte(raw), &session); err != nil {
		return nil, false, err
	}
	return &session, true, nil
}

func (w *WebAuthnStore) credentialsOf(ctx context.Context, userID idgen.ID) ([]*webauthn.Credential, error) {
	var rows []WebAuthnCredential
	if err := w.DB.WithContext(ctx).Where("user_id = ?", int64(userID)).Find(&rows).Error; err != nil {
		return nil, err
	}
	creds := make([]*webauthn.Credential, 0, len(rows))
	for i := range rows {
		cred, err := waStoredToLib(&rows[i])
		if err != nil {
			continue
		}
		creds = append(creds, cred)
	}
	return creds, nil
}

func (w *WebAuthnStore) fail(c *gin.Context, e *response.Error, method, username, ip, ua, reason string) {
	w.Svc.record(c.Request.Context(), LoginEvent{Username: username, Method: method, IP: ip, UserAgent: ua, Reason: reason})
	response.Fail(c, e)
}

// LoginBegin POST /auth/webauthn/login/begin：passkey（可发现凭据）断言挑战。
func (w *WebAuthnStore) LoginBegin(c *gin.Context) {
	if !w.requireEnabled(c) {
		return
	}
	wa, err := waFromRequest(c)
	if err != nil {
		response.Fail(c, response.BadRequest("auth.passkey_origin_invalid"))
		return
	}
	assertion, session, err := wa.BeginDiscoverableLogin(
		webauthn.WithUserVerification(protocol.VerificationPreferred),
	)
	if err != nil {
		response.Fail(c, response.Internal().Wrap(err))
		return
	}
	id, err := w.waSaveChallenge(c.Request.Context(), session)
	if err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, gin.H{"challengeId": id, "options": assertion})
}

// LoginFinish POST /auth/webauthn/login/finish。
func (w *WebAuthnStore) LoginFinish(c *gin.Context) {
	if !w.requireEnabled(c) {
		return
	}
	var in struct {
		ChallengeID string          `json:"challengeId"`
		Credential  json.RawMessage `json:"credential"`
	}
	if !response.BindJSON(c, &in) || in.ChallengeID == "" || len(in.Credential) == 0 {
		response.Fail(c, response.BadRequest("error.bad_request"))
		return
	}
	ctx := WithRequestInfo(c.Request.Context(), NewRequestInfo(c.Request, c.ClientIP()))
	ip, ua := c.ClientIP(), c.Request.UserAgent()
	session, ok, err := w.waTakeChallenge(ctx, in.ChallengeID)
	if err != nil {
		response.Fail(c, err)
		return
	}
	if !ok {
		w.fail(c, response.BadRequest("auth.passkey_challenge_invalid"), "passkey", "", ip, ua, FailCredentials)
		return
	}
	wa, err := waFromRequest(c)
	if err != nil {
		response.Fail(c, response.BadRequest("auth.passkey_origin_invalid"))
		return
	}
	parsed, err := protocol.ParseCredentialRequestResponseBody(strings.NewReader(string(in.Credential)))
	if err != nil {
		w.fail(c, response.BadRequest("auth.passkey_verify_failed"), "passkey", "", ip, ua, FailCredentials)
		return
	}
	p := w.Svc.Provider()
	if p == nil {
		response.Fail(c, response.Unavailable("auth.provider_missing"))
		return
	}
	handler := func(rawID, userHandle []byte) (webauthn.User, error) {
		// 规范要求授权判定基于 userHandle：先校验它与凭据行的归属一致，再取启用用户与凭据集合。
		credID := base64.RawURLEncoding.EncodeToString(rawID)
		var row WebAuthnCredential
		if err := w.DB.WithContext(ctx).First(&row, "id = ?", credID).Error; err != nil {
			return nil, errors.New("webauthn: unknown credential")
		}
		if len(userHandle) != 8 || binary.BigEndian.Uint64(userHandle) != uint64(row.UserID) {
			return nil, errors.New("webauthn: user handle mismatch")
		}
		u, err := p.Profile(ctx, row.UserID)
		if err != nil {
			return nil, errors.New("webauthn: user unavailable")
		}
		credPtrs, err := w.credentialsOf(ctx, row.UserID)
		if err != nil {
			return nil, err
		}
		creds := make([]webauthn.Credential, 0, len(credPtrs))
		for _, c := range credPtrs {
			creds = append(creds, *c)
		}
		return &waUser{u: u, creds: creds}, nil
	}
	_, cred, err := wa.ValidatePasskeyLogin(handler, *session, parsed)
	if err != nil {
		w.warn(c, "passkey login validation failed", err)
		w.fail(c, response.BadRequest("auth.passkey_verify_failed"), "passkey", "", ip, ua, FailCredentials)
		return
	}
	credID := base64.RawURLEncoding.EncodeToString(cred.ID)
	var row WebAuthnCredential
	if err := w.DB.WithContext(ctx).First(&row, "id = ?", credID).Error; err != nil {
		w.fail(c, response.BadRequest("auth.passkey_verify_failed"), "passkey", "", ip, ua, FailCredentials)
		return
	}
	if row.ClonedWarning {
		// 签名计数回退过的凭据按疑似克隆处理：拒绝登录（本地仍可用密码/手机号）。
		w.fail(c, response.Forbidden("auth.passkey_cloned"), "passkey", row.Name, ip, ua, FailBlocked)
		return
	}
	updates := map[string]any{"sign_count": cred.Authenticator.SignCount, "last_used_at": time.Now().UTC()}
	if cred.Authenticator.CloneWarning {
		updates["cloned_warning"] = true
	}
	_ = w.DB.WithContext(ctx).Model(&WebAuthnCredential{}).Where("id = ?", credID).Updates(updates).Error

	u, err := p.Profile(ctx, row.UserID)
	if err != nil {
		w.fail(c, response.Unauthorized("error.unauthorized"), "passkey", row.Name, ip, ua, FailCredentials)
		return
	}
	// 登录前置检查（IP 黑白名单等）在身份确认后执行：规则细节只进日志。
	if err := w.Svc.PreLogin(ctx, ip, u.Username, ua); err != nil {
		response.Fail(c, err)
		return
	}
	out, err := w.Svc.FinishLogin(ctx, u, LoginMeta{Method: "passkey", IP: ip, UserAgent: ua})
	if err != nil {
		response.Fail(c, err)
		return
	}
	w.Svc.record(ctx, LoginEvent{Username: u.Username, Method: "passkey", IP: ip, UserAgent: ua})
	response.OK(c, out.Payload())
}

// RegisterBegin POST /auth/webauthn/register/begin：为当前登录用户下发凭据注册挑战。
func (w *WebAuthnStore) RegisterBegin(c *gin.Context) {
	if !w.requireEnabled(c) {
		return
	}
	cl := ClaimsFromContext(c.Request.Context())
	if cl == nil {
		response.Fail(c, response.Unauthorized("error.unauthorized"))
		return
	}
	p := w.Svc.Provider()
	if p == nil {
		response.Fail(c, response.Unavailable("auth.provider_missing"))
		return
	}
	u, err := p.Profile(c.Request.Context(), cl.UserID)
	if err != nil {
		response.Fail(c, err)
		return
	}
	wa, err := waFromRequest(c)
	if err != nil {
		response.Fail(c, response.BadRequest("auth.passkey_origin_invalid"))
		return
	}
	allCreds, err := w.credentialsOf(c.Request.Context(), u.ID)
	if err != nil {
		response.Fail(c, err)
		return
	}
	exclude := make([]protocol.CredentialDescriptor, 0, len(allCreds))
	for _, cred := range allCreds {
		exclude = append(exclude, protocol.CredentialDescriptor{
			Type:         protocol.PublicKeyCredentialType,
			CredentialID: cred.ID,
			Transport:    cred.Transport,
		})
	}
	creation, session, err := wa.BeginRegistration(&waUser{u: u},
		webauthn.WithAuthenticatorSelection(protocol.AuthenticatorSelection{
			ResidentKey:      protocol.ResidentKeyRequirementRequired,
			UserVerification: protocol.VerificationPreferred,
		}),
		webauthn.WithConveyancePreference(protocol.PreferNoAttestation),
		webauthn.WithExclusions(exclude),
	)
	if err != nil {
		response.Fail(c, response.Internal().Wrap(err))
		return
	}
	id, err := w.waSaveChallenge(c.Request.Context(), session)
	if err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, gin.H{"challengeId": id, "options": creation})
}

// RegisterFinish POST /auth/webauthn/register/finish。
func (w *WebAuthnStore) RegisterFinish(c *gin.Context) {
	if !w.requireEnabled(c) {
		return
	}
	var in struct {
		ChallengeID string          `json:"challengeId"`
		Name        string          `json:"name"`
		Credential  json.RawMessage `json:"credential"`
	}
	if !response.BindJSON(c, &in) || in.ChallengeID == "" || len(in.Credential) == 0 {
		response.Fail(c, response.BadRequest("error.bad_request"))
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = "通行密钥"
	}
	if len([]rune(name)) > 60 {
		response.Fail(c, response.BadRequest("error.bad_request"))
		return
	}
	ctx := c.Request.Context()
	session, ok, err := w.waTakeChallenge(ctx, in.ChallengeID)
	if err != nil {
		response.Fail(c, err)
		return
	}
	if !ok {
		response.Fail(c, response.BadRequest("auth.passkey_challenge_invalid"))
		return
	}
	wa, err := waFromRequest(c)
	if err != nil {
		response.Fail(c, response.BadRequest("auth.passkey_origin_invalid"))
		return
	}
	p := w.Svc.Provider()
	if p == nil {
		response.Fail(c, response.Unavailable("auth.provider_missing"))
		return
	}
	cl := ClaimsFromContext(ctx)
	if cl == nil {
		response.Fail(c, response.Unauthorized("error.unauthorized"))
		return
	}
	u, err := p.Profile(ctx, cl.UserID)
	if err != nil {
		response.Fail(c, err)
		return
	}
	parsed, err := protocol.ParseCredentialCreationResponseBody(strings.NewReader(string(in.Credential)))
	if err != nil {
		response.Fail(c, response.BadRequest("auth.passkey_verify_failed"))
		return
	}
	cred, err := wa.CreateCredential(&waUser{u: u}, *session, parsed)
	if err != nil {
		w.warn(c, "passkey register validation failed", err)
		response.Fail(c, response.BadRequest("auth.passkey_verify_failed"))
		return
	}
	transport := make([]string, 0, len(cred.Transport))
	for _, t := range cred.Transport {
		transport = append(transport, string(t))
	}
	row := WebAuthnCredential{
		ID:          base64.RawURLEncoding.EncodeToString(cred.ID),
		TenantID:    int64(u.TenantID),
		UserID:      u.ID,
		Name:        name,
		PublicKey:   cred.PublicKey,
		Attestation: cred.AttestationType,
		Transports:  strings.Join(transport, ","),
		SignCount:   cred.Authenticator.SignCount,
		LastUsedAt:  nil,
		CreatedAt:   time.Now().UTC(),
	}
	if err := w.DB.WithContext(ctx).Create(&row).Error; err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, gin.H{"id": row.ID, "name": row.Name, "createdAt": row.CreatedAt})
}

// List GET /auth/webauthn/credentials。
func (w *WebAuthnStore) List(c *gin.Context) {
	if !w.requireEnabled(c) {
		return
	}
	cl := ClaimsFromContext(c.Request.Context())
	if cl == nil {
		response.Fail(c, response.Unauthorized("error.unauthorized"))
		return
	}
	var rows []WebAuthnCredential
	if err := w.DB.WithContext(c.Request.Context()).
		Select("id, name, last_used_at, created_at").
		Where("user_id = ?", int64(cl.UserID)).Order("created_at DESC").Find(&rows).Error; err != nil {
		response.Fail(c, err)
		return
	}
	out := make([]gin.H, 0, len(rows))
	for _, r := range rows {
		out = append(out, gin.H{"id": r.ID, "name": r.Name, "lastUsedAt": r.LastUsedAt, "createdAt": r.CreatedAt})
	}
	response.OK(c, out)
}

// Delete DELETE /auth/webauthn/credentials/:id：只允许删本人的凭据。
func (w *WebAuthnStore) Delete(c *gin.Context) {
	if !w.requireEnabled(c) {
		return
	}
	cl := ClaimsFromContext(c.Request.Context())
	if cl == nil {
		response.Fail(c, response.Unauthorized("error.unauthorized"))
		return
	}
	res := w.DB.WithContext(c.Request.Context()).
		Where("id = ? AND user_id = ?", c.Param("id"), int64(cl.UserID)).
		Delete(&WebAuthnCredential{})
	if res.Error != nil {
		response.Fail(c, res.Error)
		return
	}
	if res.RowsAffected == 0 {
		response.Fail(c, response.NotFound("error.not_found"))
		return
	}
	response.OK(c, gin.H{"deleted": true})
}
