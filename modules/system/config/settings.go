package config

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"go.uber.org/zap"
	"gorm.io/gorm"

	coreai "nexadmin/core/ai"
	"nexadmin/core/response"
	"nexadmin/core/secret"
	ctenant "nexadmin/core/tenant"
)

// 设置页的分区，顺序与前端 AllSettings 一致。
var sections = []string{"site", "security", "cache", "storage", "ai", "sms", "auth", "notify"}

// secretMask 与前端 SECRET_MASK 一致：密钥类字段已设置时 GET 返回它；保存时仍是它则保持原值。
const secretMask = "********"

// secretFields 是需要打码的字段名（任意层级）。
var secretFields = map[string]bool{"password": true, "secretKey": true, "apiKey": true, "embedApiKey": true, "clientSecret": true}

func isSection(s string) bool {
	for _, x := range sections {
		if x == s {
			return true
		}
	}
	return false
}

// readonlySections：值由 config/config.yaml 在启动时决定（storage.* 决定文件存放，
// cache.* 决定缓存驱动，core/router.go 据此构造缓存），设置页保存下来的这份没有任何地方会读。
// 让它显示「保存成功」却不生效比直接拒绝更糟，所以这两个分区明确拒绝写入，前端也只展示不给编辑入口。
//
// sms 分区同样是「保存下来的这份没有任何地方会读」（smscode.New 只取 config.yaml），仍在只读清单之外；
// auth 分区不再是：设置页的登录方式 / provider 凭据 / 代理经 core/auth 的运行时源注入（auth_runtime.go），
// 保存后下一次请求即生效，config.yaml 退为回退与种子。
var readonlySections = map[string]string{
	"storage": "config.storage_readonly",
	"cache":   "config.cache_readonly",
}

func readonlySection(name string) (string, bool) {
	key, ok := readonlySections[name]
	return key, ok
}

// provider 是第三方登录 provider 的默认值（与前端 mock 一致）。redirectUris 每行一个完整 URL；
// agentId 只对企业微信有意义、issuer 只对 OIDC 有意义，其余 provider 留空。
func provider() map[string]any {
	return map[string]any{"enabled": false, "clientId": "", "clientSecret": "", "redirectUris": "", "agentId": ""}
}

// defaultSettings 是各分区的默认值（与前端 mock 一致），同时决定每个分区允许哪些字段。
func defaultSettings() map[string]map[string]any {
	oidc := provider()
	oidc["issuer"] = ""
	return map[string]map[string]any{
		"site": {"siteName": "NexAdmin", "logoUrl": "/icon.svg", "copyright": "© 2026 NexAdmin", "defaultLanguage": "zh-CN", "watermark": false},
		// idleMinutes / maxHours：闲置自动退出、最长会话（0 = 不限制）；登录与刷新时实时生效
		// captchaEnabled：验证码总开关（密码登录 / 自助注册 / 匿名短信取码），每次请求现读，保存即生效
		"security": {"maxAttempts": "5", "lockMinutes": "15", "idleMinutes": "120", "maxHours": "12", "captchaEnabled": true},
		"cache":    {"type": "memory", "address": "", "password": ""},
		"storage":  {"type": "local", "endpoint": "", "bucket": "", "region": "", "accessKey": "", "secretKey": ""},
		"ai":       {"enabled": true, "baseUrl": "https://api.example.com/v1", "apiKey": "", "model": "qwen-plus", "embedBaseUrl": "", "embedApiKey": "", "embedModel": "", "timeoutSec": 30, "maxTokens": 2048, "redact": true},
		"sms":      {"provider": "none", "accessKey": "", "secretKey": "", "signName": "", "templateCode": ""},
		"notify":   notifyDefaults(),
		"auth": {
			"account": true, "phone": false, "passkey": false,
			"providers": map[string]any{
				"wecom": provider(), "dingtalk": provider(), "feishu": provider(),
				"google": provider(), "github": provider(), "oidc": oidc,
			},
			"matchBy": "phone", "autoCreate": false, "allowedDomains": "", "proxy": "",
		},
	}
}

// merge 把 patch 合并进 base：只接受 base 里已有的字段，嵌套对象递归合并。
func merge(base map[string]any, patch map[string]any) map[string]any {
	out := make(map[string]any, len(base))
	for k, v := range base {
		out[k] = v
	}
	for k, pv := range patch {
		bv, ok := out[k]
		if !ok {
			continue // 未知字段丢弃
		}
		bm, bIsMap := bv.(map[string]any)
		pm, pIsMap := pv.(map[string]any)
		if bIsMap && pIsMap {
			out[k] = merge(bm, pm)
		} else if !bIsMap {
			out[k] = pv
		}
	}
	return out
}

// keepSecrets 递归处理：值是占位符的，保留旧值。
func keepSecrets(next, prev any) any {
	if next == secretMask {
		if prev == nil {
			return ""
		}
		return prev
	}
	if ns, ok := next.([]any); ok { // 列表（如机器人）：按引用名或 name 找回旧值，删除 / 重排 / 改名后不会串号
		ps, _ := prev.([]any)
		out := make([]any, len(ns))
		for i, e := range ns {
			var old any
			if em, ok := e.(map[string]any); ok {
				ref, _ := em["secretKeyRef"].(string)
				if ref == "" {
					ref, _ = em["name"].(string)
				}
				for _, p := range ps {
					if pm, ok := p.(map[string]any); ok && ref != "" && pm["name"] == ref {
						old = pm
						break
					}
				}
			}
			out[i] = keepSecrets(e, old)
		}
		return out
	}
	nm, ok := next.(map[string]any)
	if !ok {
		return next
	}
	pm, _ := prev.(map[string]any)
	out := make(map[string]any, len(nm))
	for k, v := range nm {
		out[k] = keepSecrets(v, pm[k])
	}
	return out
}

// maskSecrets 递归处理：已设置的密钥字段返回占位符。
func maskSecrets(v any) any {
	if l, ok := v.([]any); ok {
		out := make([]any, len(l))
		for i, e := range l {
			out[i] = maskSecrets(e)
		}
		return out
	}
	m, ok := v.(map[string]any)
	if !ok {
		return v
	}
	out := make(map[string]any, len(m))
	for k, val := range m {
		if s, isStr := val.(string); isStr && secretFields[k] && s != "" {
			out[k] = secretMask
		} else {
			out[k] = maskSecrets(val)
		}
	}
	return out
}

// section 读取某个分区的当前值：默认值叠加库里保存的内容。
func (s *Service) section(ctx context.Context, name string) (map[string]any, error) {
	base := defaultSettings()[name]
	var row Setting
	err := s.db.WithContext(ctx).Where("section = ?", name).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return base, nil
	}
	if err != nil {
		return nil, err
	}
	var saved map[string]any
	if json.Unmarshal([]byte(row.Content), &saved) != nil {
		return base, nil // 内容损坏时回落默认值，不让设置页打不开
	}
	s.decryptSecrets(name, saved)
	return merge(base, saved), nil
}

// encryptSecrets 返回 v 的副本，其中密钥类字段（secretFields，任意层级）的非空字符串值换成 enc:v1: 密文。
// 入参必须是明文视图（section 已解密）；用户填的值即使恰好以 enc:v1: 开头也会被当作明文再加密一次。
func encryptSecrets(v any) (any, error) {
	if l, ok := v.([]any); ok {
		out := make([]any, len(l))
		for i, e := range l {
			enc, err := encryptSecrets(e)
			if err != nil {
				return nil, err
			}
			out[i] = enc
		}
		return out, nil
	}
	m, ok := v.(map[string]any)
	if !ok {
		return v, nil
	}
	out := make(map[string]any, len(m))
	for k, val := range m {
		if str, isStr := val.(string); isStr && secretFields[k] && str != "" {
			enc, err := secret.Encrypt(str)
			if err != nil {
				return nil, err
			}
			out[k] = enc
			continue
		}
		sub, err := encryptSecrets(val)
		if err != nil {
			return nil, err
		}
		out[k] = sub
	}
	return out, nil
}

// decryptSecrets 就地解密 m 里的密钥类字段。无前缀的存量明文原样保留（下次保存时才加密）；
// 密文无效（被篡改或主密钥不对）时该字段置空并记警告，让设置页仍能打开、管理员可以重新填写。
func (s *Service) decryptSecrets(section string, m map[string]any) {
	for k, val := range m {
		switch x := val.(type) {
		case string:
			if !secretFields[k] || !secret.IsEncrypted(x) {
				continue
			}
			plain, err := secret.Decrypt(x)
			if err != nil {
				if s.log != nil {
					s.log.Warn("settings: cannot decrypt secret, treating as unset", zap.String("section", section), zap.String("field", k), zap.Error(err))
				}
				plain = ""
			}
			m[k] = plain
		case map[string]any:
			s.decryptSecrets(section, x)
		case []any:
			for _, e := range x {
				if em, ok := e.(map[string]any); ok {
					s.decryptSecrets(section, em)
				}
			}
		}
	}
}

// DecryptSecretsForRuntime 解密运行时需要使用的设置值，不返回前端打码视图。
// 它与设置页使用同一套字段白名单和密钥格式，避免业务模块把 enc:v1: 密文直接交给下游客户端。
func DecryptSecretsForRuntime(m map[string]any) {
	for k, val := range m {
		switch x := val.(type) {
		case string:
			if !secretFields[k] || !secret.IsEncrypted(x) {
				continue
			}
			if plain, err := secret.Decrypt(x); err == nil {
				m[k] = plain
			} else {
				m[k] = ""
			}
		case map[string]any:
			DecryptSecretsForRuntime(x)
		case []any:
			for _, e := range x {
				if em, ok := e.(map[string]any); ok {
					DecryptSecretsForRuntime(em)
				}
			}
		}
	}
}

// AllSettings 返回全部分区（密钥已打码）。
func (s *Service) AllSettings(ctx context.Context) (map[string]any, error) {
	out := make(map[string]any, len(sections))
	for _, name := range sections {
		v, err := s.section(ctx, name)
		if err != nil {
			return nil, err
		}
		if name == "auth" {
			s.hydrateAuth(ctx, v) // 设置页展示的是运行时生效值，config.yaml 里配好的登录方式也看得见
		}
		out[name] = maskSecrets(v)
	}
	return out, nil
}

// SaveSection 保存一个分区：占位符保持原值，其余覆盖；返回打码后的新值。
func (s *Service) SaveSection(ctx context.Context, name string, body map[string]any) (map[string]any, error) {
	if !isSection(name) {
		return nil, response.NotFound("error.not_found")
	}
	if key, ok := readonlySection(name); ok {
		return nil, response.BadRequest(key)
	}
	cur, err := s.section(ctx, name)
	if err != nil {
		return nil, err
	}
	merged := merge(cur, keepSecrets(body, cur).(map[string]any))
	if name == "notify" {
		if merged, err = normalizeNotify(merged); err != nil {
			return nil, err
		}
	}
	if name == "ai" {
		if err := s.validateAI(ctx, cur, body, merged); err != nil {
			return nil, err
		}
	}
	if name == "auth" {
		// 「保存成功却不生效」在这个分区代价最大：开关打开但凭据/回调地址不全，登录页一行都不会出现。
		// 所以保存前就按同一套合并规则算一遍，不完整直接拒绝并说明是哪一家。
		if err := s.validateAuth(ctx, merged); err != nil {
			return nil, err
		}
	}
	stored, err := encryptSecrets(merged) // 落库的是密文；merged（明文）只用来生成打码后的返回值
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(stored)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	res := db.Model(&Setting{}).Where("section = ?", name).Update("content", string(raw))
	if res.Error != nil {
		return nil, res.Error
	}
	var n int64
	if err := db.Model(&Setting{}).Where("section = ?", name).Count(&n).Error; err != nil {
		return nil, err
	}
	if n == 0 {
		if err := db.Create(&Setting{Section: name, Content: string(raw)}).Error; err != nil {
			return nil, err
		}
	}
	return maskSecrets(merged).(map[string]any), nil
}

// PublicSettings 是无需登录的站点信息（前端 PublicSettings）。
type PublicSettings struct {
	SiteName  string `json:"siteName"`
	LogoURL   string `json:"logoUrl"`
	Copyright string `json:"copyright"`
	Watermark bool   `json:"watermark"`
}

// Public 返回公开站点信息。
func (s *Service) Public(ctx context.Context) (*PublicSettings, error) {
	site, err := s.section(ctx, "site")
	if err != nil {
		return nil, err
	}
	str := func(k string) string { v, _ := site[k].(string); return v }
	wm, _ := site["watermark"].(bool)
	out := &PublicSettings{SiteName: str("siteName"), LogoURL: str("logoUrl"), Copyright: str("copyright"), Watermark: wm}
	// 按域名/请求头解析到租户时，租户自己的名称与 logo 覆盖平台站点设置。
	var t struct {
		Name    string `gorm:"column:name"`
		LogoURL string `gorm:"column:logo_url"`
	}
	if ctenant.HasSource() {
		if id, ok := ctenant.From(ctx); ok && id != ctenant.DefaultID {
			err := s.db.WithContext(ctx).Table(ctenant.TableName()).Select("name, logo_url").Where("id = ?", int64(id)).Take(&t).Error
			if err == nil {
				if strings.TrimSpace(t.Name) != "" {
					out.SiteName = strings.TrimSpace(t.Name)
				}
				if strings.TrimSpace(t.LogoURL) != "" {
					out.LogoURL = strings.TrimSpace(t.LogoURL)
				}
			}
		}
	}
	return out, nil
}

// TestResult 是连接测试结果（前端 TestResult），reason 对应 settings.test.reason.* 文案。
type TestResult struct {
	OK     bool   `json:"ok"`
	Reason string `json:"reason,omitempty"`
}

// TestSection 用表单里待测试的值（占位符回落到已保存值）做配置完整性检查。
// 这里只检查必填项，不会真的连接外部服务。
func (s *Service) TestSection(ctx context.Context, name string, body map[string]any) (*TestResult, error) {
	if !isSection(name) {
		return nil, response.NotFound("error.not_found")
	}
	if name == "notify" {
		return s.testNotify(ctx, body) // 真实发送一条测试消息（SMTP / 机器人），见 notify.go
	}
	cur, err := s.section(ctx, name)
	if err != nil {
		return nil, err
	}
	v := merge(cur, keepSecrets(body, cur).(map[string]any))
	str := func(k string) string { x, _ := v[k].(string); return x }
	fail := func(reason string) (*TestResult, error) { return &TestResult{Reason: reason}, nil }
	ok := &TestResult{OK: true}
	switch name {
	case "cache":
		if str("type") == "valkey" && str("address") == "" {
			return fail("noAddress")
		}
	case "storage":
		if str("type") == "s3" && (str("endpoint") == "" || str("bucket") == "" || str("accessKey") == "" || str("secretKey") == "") {
			return fail("incomplete")
		}
	case "ai":
		if str("baseUrl") == "" || str("apiKey") == "" || str("model") == "" {
			return fail("incomplete")
		}
	case "sms":
		switch str("provider") {
		case "none":
			return fail("noProvider")
		case "log":
		default:
			if str("accessKey") == "" || str("secretKey") == "" {
				return fail("incomplete")
			}
		}
	}
	return ok, nil
}

func trimURL(v any) string {
	str, _ := v.(string)
	return strings.TrimRight(strings.TrimSpace(str), "/")
}

// validateAI 校验 ai 分区：baseUrl 必须通过 SSRF 检查（scheme、链路本地 / 云元数据、默认私网与回环）；
// 修改 baseUrl 时必须同时重新提交 apiKey（不是占位符），不得把旧密钥发往新地址。
// embedBaseUrl / embedApiKey（向量化独立地址与密钥）同一套规则：换地址必须换密钥；
// 留空 = 沿用对话模型的地址与密钥，此时新地址必须与对话地址一致。
func (s *Service) validateAI(ctx context.Context, cur, body, merged map[string]any) error {
	next := trimURL(merged["baseUrl"])
	if next != "" {
		if err := coreai.ValidateBaseURL(ctx, next, s.aiAllowPrivate, s.aiResolver); err != nil {
			return bad("config.ai.base_url_invalid")
		}
	}
	if next != trimURL(cur["baseUrl"]) {
		key, present := body["apiKey"].(string)
		if !present || key == secretMask {
			return bad("config.ai.apikey_required")
		}
	}
	embedNext := trimURL(merged["embedBaseUrl"])
	if embedNext != "" {
		if err := coreai.ValidateBaseURL(ctx, embedNext, s.aiAllowPrivate, s.aiResolver); err != nil {
			return bad("config.ai.base_url_invalid")
		}
		// 独立向量地址换成了新地址（既不是旧向量地址，也不是对话地址）：
		// 必须同时重新提交该地址自己的 embedApiKey，不收占位符，也不沿用任何旧密钥。
		if embedNext != trimURL(cur["embedBaseUrl"]) && embedNext != next {
			key, present := body["embedApiKey"].(string)
			if !present || key == secretMask || strings.TrimSpace(key) == "" {
				return bad("config.ai.embed_apikey_required")
			}
		}
	}
	return nil
}
