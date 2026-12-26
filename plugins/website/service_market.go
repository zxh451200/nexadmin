package website

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

// ---- 市场统计与评分 ----
func ratingVoter(pluginID, ip string) string {
	sum := sha256.Sum256([]byte(pluginID + "|" + ip))
	return hex.EncodeToString(sum[:])
}

// MarketStats 返回所有插件的下载与评分汇总。
func (s *Service) MarketStats(ctx context.Context) (map[string]MarketStat, error) {
	var rows []MarketStat
	if err := s.db.WithContext(ctx).Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[string]MarketStat, len(rows))
	for _, r := range rows {
		out[r.PluginID] = r
	}
	return out, nil
}

// IncrementDownload 记录一次公开下载。失败只影响统计，不影响下载本身。
func (s *Service) IncrementDownload(ctx context.Context, pluginID string) error {
	return bumpMarketStat(s.db.WithContext(ctx), pluginID, 1, 0, 0)
}

// Rate 记录一次匿名评分：同一 IP 对同一插件只有一行，重复评分会替换旧分。
// score=0 表示取消评分：删掉该行并回退汇总；本来就没评分时是幂等空操作。
func (s *Service) Rate(ctx context.Context, pluginID, ip string, score int) error {
	if score < 0 || score > 5 {
		// 与 handler 的预校验同一口径走 i18n 键：这里兜的是绕过 handler 的直接调用
		return response.BadRequest("website.rating_invalid")
	}
	voter := ratingVoter(pluginID, ip)
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var old MarketRating
		err := tx.Where("plugin_id = ? AND voter = ?", pluginID, voter).First(&old).Error
		switch {
		case errors.Is(err, gorm.ErrRecordNotFound):
			if score == 0 {
				return nil
			}
			row := MarketRating{PluginID: pluginID, Voter: voter, Score: score}
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
			return bumpMarketStat(tx, pluginID, 0, int64(score), 1)
		case err != nil:
			return err
		case score == 0:
			if err := tx.Delete(&old).Error; err != nil {
				return err
			}
			return bumpMarketStat(tx, pluginID, 0, int64(-old.Score), -1)
		case old.Score == score:
			return nil
		default:
			// 先算增量：GORM 的 Update 会同步改写 old.Score，之后再算会得到 0。
			delta := score - old.Score
			if err := tx.Model(&old).Update("score", score).Error; err != nil {
				return err
			}
			return bumpMarketStat(tx, pluginID, 0, int64(delta), 0)
		}
	})
}

// MyRating 返回该 IP 对插件的评分，0 表示未评分。
func (s *Service) MyRating(ctx context.Context, pluginID, ip string) int {
	var row MarketRating
	err := s.db.WithContext(ctx).Select("score").
		Where("plugin_id = ? AND voter = ?", pluginID, ratingVoter(pluginID, ip)).First(&row).Error
	if err != nil {
		return 0
	}
	return row.Score
}

// bumpMarketStat 原子累加统计；不存在时插入一行。
func bumpMarketStat(db *gorm.DB, pluginID string, downloads, sum, count int64) error {
	if downloads == 0 && sum == 0 && count == 0 {
		return nil
	}
	row := MarketStat{PluginID: pluginID, Downloads: downloads, RatingSum: sum, RatingCount: count}
	return db.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "plugin_id"}},
		DoUpdates: clause.Assignments(map[string]any{
			"downloads":    gorm.Expr("downloads + ?", downloads),
			"rating_sum":   gorm.Expr("rating_sum + ?", sum),
			"rating_count": gorm.Expr("rating_count + ?", count),
			"updated_at":   time.Now(),
		}),
	}).Create(&row).Error
}

// ---- 在线留言 ----

// emailReg 比 net/mail 严格一档：ParseAddress 接受 a@b 这种无域名后缀的地址。
var emailReg = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)

// CreateMessage 保存一条匿名留言。限流与蜜罐在 HTTP 层，这里只校验内容。
// 落库成功后发 website.message.created；通知由订阅者异步做（见 notify.go），
// 请求路径不等发送结果——宁可丢事件，也不拖慢访客投稿。
func (s *Service) CreateMessage(ctx context.Context, f ContactForm, ip, ua string) (*Message, error) {
	name := trimRunes(f.Name, 64)
	email := trimRunes(f.Email, 128)
	phone := trimRunes(f.Phone, 32)
	content := trimRunes(f.Content, 2000)
	if name == "" {
		return nil, response.BadRequest("website.contact_name_required")
	}
	if _, err := mail.ParseAddress(email); err != nil || !emailReg.MatchString(email) {
		return nil, response.BadRequest("website.contact_email_invalid")
	}
	if utf8.RuneCountInString(content) < 5 {
		return nil, response.BadRequest("website.contact_content_short")
	}
	row := &Message{
		Name: name, Email: email, Phone: phone, Content: content,
		IP: trimLen(ip, 64), UA: trimLen(ua, 255),
		Status: MsgNew, CardConsent: f.CardConsent,
	}
	// 来源商品：传了且能解析就记下来，解析不了当普通询盘（不能因为一个坏 ID 拒收线索）。
	if pid, perr := idgen.Parse(strings.TrimSpace(f.ProductID)); perr == nil && pid > 0 {
		row.ProductID = pid
	}
	// 留言与附件绑定在同一个事务里：绑定失败就整条回滚，不能出现「留言进了库、附件丢了」
	// 还回成功的情况。附件行是上传时先落的（message_id = 0），这里只认领。
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(row).Error; err != nil {
			return err
		}
		return bindMessageFilesTx(tx, row.ID, f.FileTokens)
	})
	if err != nil {
		return nil, err
	}
	s.publishCreated(ctx, row)
	return row, nil
}

// messageFilter 是列表与导出共用的筛选条件：保证导出的文件和页面上看到的列表是同一批数据。
func messageFilter(tx *gorm.DB, q MessageQuery) *gorm.DB {
	if len(q.Status) > 0 {
		tx = tx.Where("status IN ?", q.Status)
	}
	if kw := strings.TrimSpace(q.Keyword); kw != "" {
		like := "%" + kw + "%"
		tx = tx.Where("LOWER(name) LIKE LOWER(?) OR LOWER(email) LIKE LOWER(?) OR LOWER(content) LIKE LOWER(?)", like, like, like)
	}
	return tx
}

// ListMessages 是后台留言列表：按时间倒序，可按状态与关键字筛。
func (s *Service) ListMessages(ctx context.Context, q MessageQuery) ([]Message, int64, error) {
	tx := messageFilter(s.db.WithContext(ctx).Model(&Message{}), q)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []Message
	// 表头排序（状态/时间）命中白名单时覆盖默认「最新留言在前」。
	if err := tx.Order(contentOrder(q.Sort, q.Desc, map[string]string{
		"status":     "status",
		"created_at": "created_at",
	}, "created_at DESC, id DESC")).
		Offset((q.Page - 1) * q.PageSize).Limit(q.PageSize).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	// 附件一次性装配：列表页详情弹窗直接读 row.attachments，不再逐条回查。
	ids := make([]idgen.ID, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	if files, err := s.MessageFilesOf(ctx, ids); err == nil {
		for i := range rows {
			rows[i].Attachments = files[int64(rows[i].ID)]
		}
	}
	// 超时未处理的红点在这里现算：状态列是唯一事实来源，不再多存一列「超时」。
	now := time.Now()
	for i := range rows {
		rows[i].Overdue = msgOverdue(&rows[i], now)
	}
	// 来源商品一次补齐：后台要知道这条询盘问的是哪款，才能回得准。
	s.attachMessageSources(ctx, rows)
	return rows, total, nil
}

// CountNewMessages 返回未读（new）留言数：侧边栏徽标与收件箱入口的数据源。
func (s *Service) CountNewMessages(ctx context.Context) (int64, error) {
	var n int64
	err := s.db.WithContext(ctx).Model(&Message{}).Where("status = ?", MsgNew).Count(&n).Error
	return n, err
}

// SetMessagesStatus 批量把 ids 里的留言置为某个状态，返回实际改动条数。
// 全部没命中（被别人删了）才算 404；部分命中是并发下的常态，如实返回条数让界面刷新。
func (s *Service) SetMessagesStatus(ctx context.Context, ids []idgen.ID, status string) (int64, error) {
	if len(ids) == 0 {
		return 0, response.BadRequest("website.message_ids_empty")
	}
	if !ValidMessageStatus(status) {
		return 0, response.BadRequest("website.message_status_invalid")
	}
	res := s.db.WithContext(ctx).Model(&Message{}).
		Where("id IN ?", int64IDs(ids)).Update("status", status)
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, response.NotFound("website.message_not_found")
	}
	return res.RowsAffected, nil
}

// DeleteMessages 批量删除留言，返回实际删除条数（语义同 SetMessagesStatus）。
func (s *Service) DeleteMessages(ctx context.Context, ids []idgen.ID) (int64, error) {
	if len(ids) == 0 {
		return 0, response.BadRequest("website.message_ids_empty")
	}
	res := s.db.WithContext(ctx).Delete(&Message{}, "id IN ?", int64IDs(ids))
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, response.NotFound("website.message_not_found")
	}
	// 附件行与存储对象跟着留言一起清：留着只是占空间，也没有别的入口能再看它们。
	s.deleteMessageFiles(ctx, ids)
	return res.RowsAffected, nil
}

// int64IDs 把 ID 列表转成 IN 子句认得的类型：[]idgen.ID 走反射取值，
// 不同驱动对自定义整数别名的处理不一致，转 int64 是三库都稳的写法。
func int64IDs(ids []idgen.ID) []int64 {
	out := make([]int64, len(ids))
	for i, id := range ids {
		out[i] = int64(id)
	}
	return out
}
