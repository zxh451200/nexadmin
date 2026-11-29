package profile

// 登录邮箱绑定：发码（邮件）→ 校验绑定 → 解绑。
//
//	POST /auth/email-code               登录用户给目标邮箱发验证码（冷却 60s、每邮箱每日 10 条、错 5 次作废）
//	POST /profile/bindings/email        body: {email, code} —— 校验并写入
//	DELETE /profile/bindings/email      清空绑定
//
// 验证码存储口径与忘记密码一致（salt|digest|exp + 独立尝试计数，场景隔离的缓存 key）；邮箱在发送时就查重——
// 绑定是本人对自有账号的操作，不存在匿名枚举面，占用直接报错而不是静默吞掉。冷却 / 计数与短信发码同一套
// 原子 Incr 模式（并发只有一个放行；发送失败释放冷却，不让用户被锁 60 秒却没收到邮件）。

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"nexadmin/core/cache"
	"nexadmin/core/response"
	"nexadmin/pkg/mail"
)

var emailRe = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]{2,}$`)

// 发码限流（与短信验证码同一口径）。
const (
	emailCodeTTL     = 5 * time.Minute
	emailCooldown    = 60 * time.Second
	emailDailyLimit  = 10
	emailMaxAttempts = 5
)

func normEmail(raw string) string { return strings.ToLower(strings.TrimSpace(raw)) }

func emailCodeKey(email string) string {
	h := sha256.Sum256([]byte("email-bind:" + email))
	return cache.GlobalKey("profile", "email-bind", "code", hex.EncodeToString(h[:]))
}

func emailCoolKey(email string) string {
	h := sha256.Sum256([]byte("email-bind-cool:" + email))
	return cache.GlobalKey("profile", "email-bind", "cool", hex.EncodeToString(h[:]))
}

func emailDailyKey(email string) string {
	h := sha256.Sum256([]byte("email-bind-daily:" + email))
	return cache.GlobalKey("profile", "email-bind", "daily", hex.EncodeToString(h[:]))
}

func emailTriesKey(email, salt string) string {
	h := sha256.Sum256([]byte("email-bind-tries:" + email + ":" + salt))
	return cache.GlobalKey("profile", "email-bind", "tries", hex.EncodeToString(h[:]))
}

func emailDigest(salt, email, code string) string {
	h := sha256.Sum256([]byte(salt + email + code))
	return hex.EncodeToString(h[:])
}

// SendEmailCode POST /auth/email-code  body: {email}（登录用户；Session 中间件挂在该分组上）
func (h *Handler) SendEmailCode(c *gin.Context) {
	var in struct {
		Email string `json:"email" binding:"required"`
	}
	if !response.BindJSON(c, &in) {
		return
	}
	email := normEmail(in.Email)
	if !emailRe.MatchString(email) || len(email) > 100 {
		response.Fail(c, response.BadRequest("user.email_invalid"))
		return
	}
	ctx := c.Request.Context()
	if h.notify == nil || !h.notify.MailConfigured(ctx) {
		response.Fail(c, response.Unavailable("mail.disabled"))
		return
	}
	if taken, err := h.svc.EmailTaken(ctx, email, uidOf(c)); err != nil {
		response.Fail(c, err)
		return
	} else if taken {
		response.Fail(c, response.Conflict("profile.email_taken"))
		return
	}
	// 冷却原子化：对冷却 key 做 Incr（首次创建时 TTL=Cooldown），结果 ==1 才放行。
	if n, err := cache.Incr(h.cache, ctx, emailCoolKey(email), emailCooldown); err != nil {
		response.Fail(c, err)
		return
	} else if n != 1 {
		response.Fail(c, response.New(429, "sms.too_frequent"))
		return
	}
	// 每邮箱每日上限：被拒的请求也计数（与短信发码语义一致）。
	if n, err := cache.Incr(h.cache, ctx, emailDailyKey(email), 24*time.Hour); err != nil {
		response.Fail(c, err)
		return
	} else if n > emailDailyLimit {
		response.Fail(c, response.New(429, "sms.too_many"))
		return
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		response.Fail(c, err)
		return
	}
	code := fmt.Sprintf("%06d", n.Int64())
	salt := make([]byte, 8)
	if _, err := rand.Read(salt); err != nil {
		response.Fail(c, err)
		return
	}
	sl := hex.EncodeToString(salt)
	val := fmt.Sprintf("%s|%s|%d", sl, emailDigest(sl, email, code), time.Now().Add(emailCodeTTL).Unix())
	if err := h.cache.Set(ctx, emailCodeKey(email), val, emailCodeTTL); err != nil {
		response.Fail(c, err)
		return
	}
	lang := mail.NormalizeLang(c.GetHeader("Accept-Language"))
	// 队列发送：入队失败把刚发的验证码作废并释放冷却，避免用户拿到收不到的码还被锁 60 秒。
	if err := h.notify.SendMail(ctx, email, mail.TplBindEmail, lang,
		mail.Data{SiteName: h.cfg.App.Name, Code: code, Minutes: int(emailCodeTTL.Minutes())}); err != nil {
		_ = h.cache.Del(ctx, emailCodeKey(email), emailCoolKey(email))
		response.Fail(c, response.Unavailable("mail.disabled"))
		return
	}
	response.OK(c, gin.H{"cooldown": int(emailCooldown.Seconds())})
}

// BindEmail POST /profile/bindings/email  body: {email, code}
func (h *Handler) BindEmail(c *gin.Context) {
	var in struct {
		Email string `json:"email" binding:"required"`
		Code  string `json:"code" binding:"required"`
	}
	if !response.BindJSON(c, &in) {
		return
	}
	email := normEmail(in.Email)
	if !emailRe.MatchString(email) || len(email) > 100 {
		response.Fail(c, response.BadRequest("user.email_invalid"))
		return
	}
	if err := h.verifyEmailCode(c.Request.Context(), email, in.Code); err != nil {
		response.Fail(c, err)
		return
	}
	done(c, nil, h.svc.SetEmail(c.Request.Context(), uidOf(c), email))
}

// UnbindEmail DELETE /profile/bindings/email
func (h *Handler) UnbindEmail(c *gin.Context) {
	done(c, nil, h.svc.SetEmail(c.Request.Context(), uidOf(c), ""))
}

// verifyEmailCode 校验并消费验证码：尝试计数独立于验证码存储（对齐 smscode.Verify），错 5 次作废；成功即作废。
func (h *Handler) verifyEmailCode(ctx context.Context, email, code string) error {
	raw, err := h.cache.Get(ctx, emailCodeKey(email))
	if errors.Is(err, cache.ErrNotFound) {
		return badEmailCode()
	}
	if err != nil {
		return err
	}
	parts := strings.Split(raw, "|")
	if len(parts) != 3 {
		return badEmailCode()
	}
	exp, err := parseUnix(parts[2])
	if err != nil {
		return badEmailCode()
	}
	remain := time.Unix(exp, 0).Sub(time.Now())
	if remain <= 0 {
		_ = h.cache.Del(ctx, emailCodeKey(email)) // 尝试计数 key 不删：留给 TTL，避免并发尝试把计数重置
		return badEmailCode()
	}
	n, err := cache.Incr(h.cache, ctx, emailTriesKey(email, parts[0]), remain)
	if err != nil {
		return err
	}
	if n > emailMaxAttempts {
		_ = h.cache.Del(ctx, emailCodeKey(email))
		return badEmailCode()
	}
	if subtle.ConstantTimeCompare([]byte(emailDigest(parts[0], email, code)), []byte(parts[1])) != 1 {
		return badEmailCode()
	}
	// 原子消费：多实例下两个并发的正确校验只有一个成功，另一个按“已作废”处理。
	if _, err := cache.GetDel(h.cache, ctx, emailCodeKey(email)); err != nil {
		return badEmailCode()
	}
	return nil
}

func badEmailCode() error { return response.BadRequest("auth.verify_failed") }

func parseUnix(raw string) (int64, error) {
	var n int64
	if _, err := fmt.Sscanf(raw, "%d", &n); err != nil {
		return 0, err
	}
	return n, nil
}
