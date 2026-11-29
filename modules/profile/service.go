package profile

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"nexadmin/core/auth"
	"nexadmin/core/config"
	"nexadmin/core/i18n"
	"nexadmin/core/response"
	"nexadmin/modules/internal/password"
	"nexadmin/pkg/idgen"
)

// Service 是个人中心的业务层，所有方法只操作传入的 uid 自己的数据。
type Service struct {
	db   *gorm.DB
	cfg  *config.Config
	auth *auth.Service
}

func (s *Service) me(ctx context.Context, uid idgen.ID) (*userRow, error) {
	var u userRow
	err := s.db.WithContext(ctx).Where("id = ? AND deleted_at IS NULL", int64(uid)).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, response.NotFound("error.not_found")
	}
	return &u, err
}

// Get 读取个人资料。
func (s *Service) Get(ctx context.Context, uid idgen.ID) (*Profile, error) {
	u, err := s.me(ctx, uid)
	if err != nil {
		return nil, err
	}
	return toProfile(u), nil
}

// Update 修改个人资料（昵称、头像、性别、邮箱、地区、简介）。
func (s *Service) Update(ctx context.Context, uid idgen.ID, in ProfileInput) (*Profile, error) {
	if _, err := s.me(ctx, uid); err != nil {
		return nil, err
	}
	if in.Gender == "" {
		in.Gender = "0"
	}
	err := s.db.WithContext(ctx).Model(&userRow{}).Where("id = ?", int64(uid)).Updates(map[string]any{
		"nickname": in.Nickname, "avatar": in.Avatar, "gender": in.Gender, "email": in.Email,
		"province": in.Province, "city": in.City, "district": in.District, "address": in.Address, "remark": in.Bio,
		"updated_at": time.Now().UTC(),
	}).Error
	if err != nil {
		return nil, err
	}
	return s.Get(ctx, uid)
}

// ChangePassword 校验旧密码后改密。旧密码错误与新密码不合规返回 400。
// 新密码走全站统一的密码策略（modules/internal/password：最小长度 / 混合要求 /
// 不得与初始口令相同）；bcrypt 只取前 72 字节，所以上限 72 字节（超出会被截断，必须拒绝）。
func (s *Service) ChangePassword(ctx context.Context, uid idgen.ID, oldPw, newPw string) error {
	u, err := s.me(ctx, uid)
	if err != nil {
		return err
	}
	if u.Password == "" || !auth.CheckPassword(u.Password, oldPw) {
		return response.BadRequest("profile.old_password_invalid")
	}
	if oldPw == newPw {
		return response.BadRequest("profile.password_same")
	}
	if newPw == "" || len(newPw) > 72 {
		return response.BadRequest("profile.password_length")
	}
	if perr := password.Load(ctx, s.db).Validate(newPw, password.DefaultPassword(ctx, s.db)); perr != nil {
		return perr
	}
	hash, err := auth.HashPassword(newPw)
	if err != nil {
		return err
	}
	// 先吊销再落库；缓存写入失败时改密直接失败，旧凭据不会继续可用。
	if err := s.auth.InvalidateUser(ctx, u.TenantID, u.ID); err != nil {
		return err
	}
	return s.db.WithContext(ctx).Model(&userRow{}).Where("id = ?", int64(uid)).
		Updates(map[string]any{"password": hash, "updated_at": time.Now().UTC()}).Error
}

// providerKeys 是可展示的第三方账号，顺序固定（与 auth.KnownProviders 一致）。
var providerKeys = auth.KnownProviders

// identityModel 映射 sys_user_identity（由 user 模块的迁移建表）。带 TenantID，查询会自动限定当前租户。
type identityModel struct {
	ID           idgen.ID `gorm:"primaryKey;autoIncrement:false"`
	TenantID     idgen.ID
	UserID       idgen.ID
	Provider     string
	ExternalID   string
	ExternalName string
	CreatedAt    time.Time
}

func (identityModel) TableName() string { return "sys_user_identity" }

func (s *Service) identities(ctx context.Context, uid idgen.ID) ([]identityModel, error) {
	var ids []identityModel
	err := s.db.WithContext(ctx).Where("user_id = ?", int64(uid)).Find(&ids).Error
	return ids, err
}

// HasIdentity 当前用户是否已绑定该 provider。
func (s *Service) HasIdentity(ctx context.Context, uid idgen.ID, key string) (bool, error) {
	var n int64
	err := s.db.WithContext(ctx).Model(&identityModel{}).Where("user_id = ? AND provider = ?", int64(uid), key).Count(&n).Error
	return n > 0, err
}

// PhoneBound 该手机号是否绑定了一个启用的账号（供匿名发验证码时决定是否真发短信，不对外暴露结果）。
func (s *Service) PhoneBound(ctx context.Context, phone string) (bool, error) {
	var n int64
	err := s.db.WithContext(ctx).Model(&userRow{}).
		Where("phone IN ? AND status = ? AND deleted_at IS NULL", []string{phone, "+86" + phone, "86" + phone, "+86 " + phone}, "1").Count(&n).Error
	return n > 0, err
}

// Bindings 手机号（打码）与第三方账号绑定情况。只列出已配置且可用的第三方（缺 client_id 等必填项的不列）。
func (s *Service) Bindings(ctx context.Context, uid idgen.ID) (*Bindings, error) {
	u, err := s.me(ctx, uid)
	if err != nil {
		return nil, err
	}
	ids, err := s.identities(ctx, uid)
	if err != nil {
		return nil, err
	}
	bound := map[string]identityModel{}
	for _, r := range ids {
		bound[r.Provider] = r
	}
	out := &Bindings{Phone: maskPhone(u.Phone), Providers: []ProviderBinding{}}
	for _, k := range providerKeys {
		pc, configured := auth.EffectiveProviderConf(ctx, s.cfg.Auth, k)
		if !configured {
			continue
		}
		name := i18n.T(ctx, "auth.provider."+k)
		if k == "oidc" && pc.Name != "" {
			name = pc.Name
		} else if name == "" || name == "auth.provider."+k {
			name = auth.ProviderDisplay(k)
		}
		p := ProviderBinding{Key: k, Name: name}
		if r, ok := bound[k]; ok {
			t := r.CreatedAt
			p.Bound, p.ExternalName, p.BoundAt = true, r.ExternalName, &t
		}
		out.Providers = append(out.Providers, p)
	}
	return out, nil
}

// SetPhone 写入（或清空）手机号。调用前必须已校验验证码。手机号不能被同租户其他用户占用。
func (s *Service) SetPhone(ctx context.Context, uid idgen.ID, phone string) error {
	if phone != "" {
		var n int64
		err := s.db.WithContext(ctx).Model(&userRow{}).
			Where("phone = ? AND id <> ? AND deleted_at IS NULL", phone, int64(uid)).Count(&n).Error
		if err != nil {
			return err
		}
		if n > 0 {
			return response.Conflict("profile.phone_taken")
		}
	}
	return s.db.WithContext(ctx).Model(&userRow{}).Where("id = ?", int64(uid)).
		Updates(map[string]any{"phone": phone, "updated_at": time.Now().UTC()}).Error
}

// SetEmail 写入（或清空）登录邮箱。调用前必须已校验邮件验证码。邮箱不能被其他用户占用（跨租户全局唯一口径与手机号一致）。
func (s *Service) SetEmail(ctx context.Context, uid idgen.ID, email string) error {
	if email != "" {
		var n int64
		err := s.db.WithContext(ctx).Model(&userRow{}).
			Where("email = ? AND id <> ? AND deleted_at IS NULL", email, int64(uid)).Count(&n).Error
		if err != nil {
			return err
		}
		if n > 0 {
			return response.Conflict("profile.email_taken")
		}
	}
	return s.db.WithContext(ctx).Model(&userRow{}).Where("id = ?", int64(uid)).
		Updates(map[string]any{"email": email, "updated_at": time.Now().UTC()}).Error
}

// EmailTaken 报告邮箱是否已被其他启用账号占用（发码时查重：占用直接报错，绑定是本人操作）。
func (s *Service) EmailTaken(ctx context.Context, email string, self idgen.ID) (bool, error) {
	var n int64
	err := s.db.WithContext(ctx).Model(&userRow{}).
		Where("email = ? AND id <> ? AND deleted_at IS NULL", email, int64(self)).Count(&n).Error
	return n > 0, err
}

// canUnbind 解绑保底：解绑后至少还要剩一种可登录方式 —— 有密码，或还有其他第三方绑定。
func canUnbind(hasPassword bool, otherBindings int) bool { return hasPassword || otherBindings > 0 }

// UnbindProvider 解绑第三方账号。没绑过则幂等返回；解绑后若会失去全部可登录方式（无密码且无其他绑定）则拒绝。
func (s *Service) UnbindProvider(ctx context.Context, uid idgen.ID, key string) error {
	if !auth.KnownProvider(key) {
		return response.NotFound("error.not_found")
	}
	u, err := s.me(ctx, uid)
	if err != nil {
		return err
	}
	ids, err := s.identities(ctx, uid)
	if err != nil {
		return err
	}
	bound, others := false, 0
	for _, r := range ids {
		if r.Provider == key {
			bound = true
		} else {
			others++
		}
	}
	if !bound {
		return nil
	}
	if !canUnbind(u.Password != "", others) {
		return response.BadRequest("profile.last_login_method")
	}
	return s.db.WithContext(ctx).Where("user_id = ? AND provider = ?", int64(uid), key).Delete(&identityModel{}).Error
}
