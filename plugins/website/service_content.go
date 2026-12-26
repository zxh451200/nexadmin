package website

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"nexadmin/core/auth"
	"nexadmin/core/response"
	"nexadmin/pkg/htmlsafe"
	pi18n "nexadmin/pkg/i18n"
	"nexadmin/pkg/idgen"
	"nexadmin/pkg/slug"
)

// ---- 页面 / 新闻共用的列表查询 ----

// ContentQuery 是页面/新闻的列表查询。
// 枚举/类目筛选是逗号拼接多值（?status=published,draft），空切片 = 不过滤。
type ContentQuery struct {
	Keyword string
	// Statuses 多值："published" | "draft" | "scheduled"（已发布但 published_at 在未来，到点才公开）。
	Statuses []string
	// Missings 是语言码集合：筛「缺任一所选语言译文」的条目（OR）。不是「缺某个字段」，
	// 那种细粒度要靠译文 JSON 里的键判断，跨引擎不通用，交给界面上的 done/total 徽标。
	Missings []string
	// CategoryIDs 是新闻分类筛选（多选取并集）；页面列表不消费这个字段。
	CategoryIDs []idgen.ID
	// Sort/Desc 是表头排序参数（白名单各列表自定，见 ListPages/ListPosts/ListProducts）。
	Sort     string
	Desc     bool
	Page     int
	PageSize int
}

// contentOrder 把表头排序收口成安全片段：命中白名单用「列 + 方向」，未命中退回
// 各列表的默认口径（保持既有排序语义不变）。列名永远从白名单出，查询值只当键用。
func contentOrder(sort string, desc bool, allow map[string]string, fallback string) string {
	col, ok := allow[strings.ToLower(strings.TrimSpace(sort))]
	if !ok {
		return fallback
	}
	dir := "DESC"
	if !desc {
		dir = "ASC"
	}
	return col + " " + dir + ", id DESC"
}

// contentStatusTx 追加页面/新闻的状态筛选：三种状态 SQL 语义各不同，多选时按 OR 组合。
func contentStatusTx(tx *gorm.DB, statuses []string) *gorm.DB {
	conds, args := []string{}, []any{}
	seen := map[string]bool{}
	for _, st := range statuses {
		if seen[st] {
			continue
		}
		seen[st] = true
		switch st {
		case "published":
			conds = append(conds, "published = ?")
			args = append(args, true)
		case "draft":
			conds = append(conds, "published = ?")
			args = append(args, false)
		case "scheduled":
			// 定时发布：整篇已置发布、但发布时间还在未来。
			conds = append(conds, "(published = ? AND published_at IS NOT NULL AND published_at > ?)")
			args = append(args, true, time.Now().UTC())
		}
	}
	if len(conds) > 0 {
		tx = tx.Where("("+strings.Join(conds, " OR ")+")", args...)
	}
	return tx
}

// missingTx 追加「缺译文语言」筛选：只接受已配置的语言，并用规范 code 匹配。拼出来的是
// LIKE 的**参数值**，走占位符绑定，不进 SQL 文本；未知 code 就当没有这个取值。
func missingTx(tx *gorm.DB, codes []string) *gorm.DB {
	conds, args := []string{}, []any{}
	for _, code := range codes {
		l, ok := LanguageByCode(code)
		if !ok {
			continue
		}
		// nexadmin:like-exempt 非关键词筛选：匹配的是配置里的语言 code，两侧同源、
		// 大小写天然一致（不是人随手打的大写），折叠没有意义。见 plugins/like_case_insensitive_test.go。
		conds = append(conds, "i18n_json IS NULL OR i18n_json = '' OR i18n_json NOT LIKE ?")
		args = append(args, "%\""+l.Code+":\"%")
	}
	if len(conds) > 0 {
		tx = tx.Where("("+strings.Join(conds, " OR ")+")", args...)
	}
	return tx
}

func contentTx(tx *gorm.DB, q ContentQuery) *gorm.DB {
	if kw := strings.TrimSpace(q.Keyword); kw != "" {
		tx = tx.Where("LOWER(title) LIKE LOWER(?) OR LOWER(slug) LIKE LOWER(?)", "%"+kw+"%", "%"+kw+"%")
	}
	tx = contentStatusTx(tx, q.Statuses)
	// 分类筛选只对新闻生效（关联表固定，无用户输入拼接）；多类目取并集。
	if len(q.CategoryIDs) > 0 {
		ids := make([]int64, 0, len(q.CategoryIDs))
		for _, id := range q.CategoryIDs {
			ids = append(ids, int64(id))
		}
		tx = tx.Where("id IN (SELECT post_id FROM plg_website_post_category WHERE category_id IN ?)", ids)
	}
	tx = missingTx(tx, q.Missings)
	return tx
}

func (s *Service) ListPages(ctx context.Context, q ContentQuery) ([]Page, int64, error) {
	tx := contentTx(s.db.WithContext(ctx).Model(&Page{}), q)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []Page
	// 默认口径：排序权重在前（0 = 未设置排在最后），同序号内按更新时间倒序。
	// 表头排序（标题/状态/权重/时间）命中白名单时覆盖默认。
	if err := tx.Order(contentOrder(q.Sort, q.Desc, map[string]string{
		"title":      "title",
		"status":     "published",
		"sort":       "sort",
		"updated_at": "updated_at",
		"created_at": "created_at",
	}, "CASE WHEN sort > 0 THEN 0 ELSE 1 END, sort ASC, updated_at DESC, id DESC")).
		Offset((q.Page - 1) * q.PageSize).Limit(q.PageSize).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	return rows, total, nil
}

func (s *Service) SavePage(ctx context.Context, id idgen.ID, f PageForm) (*Page, error) {
	f.Slug = strings.TrimSpace(f.Slug)
	f.Title = trimLen(f.Title, 200)
	f.SeoTitle = trimLen(f.SeoTitle, 200)
	f.SeoDesc = trimLen(f.SeoDesc, 300)
	f.OgImage = trimLen(f.OgImage, 255)
	if f.Title == "" {
		return nil, response.BadRequest("website.page_title_required")
	}
	slugOut, err := s.resolveSlug(ctx, &Page{}, f.Slug, f.Title, id)
	if err != nil {
		return nil, err
	}
	var row Page
	if id != 0 {
		if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
			return nil, err
		}
	} else {
		row = Page{}
	}
	i18n, err := pi18n.Normalize(f.I18nJSON, siteLocales{}, pageI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	if slugOut != "" {
		row.Slug = slugOut
	}
	row.Title, row.SeoTitle, row.SeoDesc = f.Title, f.SeoTitle, f.SeoDesc
	row.OgImage, row.Noindex, row.Sort = f.OgImage, f.NoIndex, f.Sort
	row.Content, row.Published, row.I18nJSON = htmlsafe.Sanitize(f.Content), f.Published, i18n
	pub, err := pi18n.NormalizePublish(f.PublishedJSON, f.Published, pi18n.ParseDoc(i18n),
		map[string]string{"title": row.Title, "seoTitle": row.SeoTitle, "seoDesc": row.SeoDesc, "content": row.Content}, siteLocales{}, pageI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	row.PublishedJSON = pub
	if err := s.db.WithContext(ctx).Save(&row).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

func (s *Service) DeletePage(ctx context.Context, id idgen.ID) error {
	return s.db.WithContext(ctx).Delete(&Page{}, "id = ?", int64(id)).Error
}

// SetPagesStatus 批量发布或下线单页，返回实际改动条数。语义与新闻批量一致：
// 只动原文发布位，各语言的发布开关（published_json）不碰。
func (s *Service) SetPagesStatus(ctx context.Context, ids []idgen.ID, status string) (int64, error) {
	if len(ids) == 0 {
		return 0, response.BadRequest("website.page_ids_empty")
	}
	tx := s.db.WithContext(ctx).Model(&Page{}).Where("id IN ?", int64IDs(ids))
	switch status {
	case "published":
		tx = tx.Where("published = ?", false).Update("published", true)
	case "draft":
		tx = tx.Where("published = ?", true).Update("published", false)
	default:
		return 0, response.BadRequest("website.page_status_invalid")
	}
	return tx.RowsAffected, tx.Error
}

// DeletePages 批量删除单页，返回实际删除条数。
func (s *Service) DeletePages(ctx context.Context, ids []idgen.ID) (int64, error) {
	res := s.db.WithContext(ctx).Delete(&Page{}, "id IN ?", int64IDs(ids))
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, response.NotFound("website.page_not_found")
	}
	return res.RowsAffected, nil
}

// PageByID 按主键取页面（含草稿）；管理端签发预览链接用。
func (s *Service) PageByID(ctx context.Context, id idgen.ID) (*Page, error) {
	var row Page
	if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

// PageBySlug 按 slug 取页面（不看发布态）并按语言落译文。预览链路用：
// 发布校验由调用方决定（PublishedPageBy 管公开访问，预览令牌管例外放行）。
func (s *Service) PageBySlug(ctx context.Context, slug, lang string) (*Page, error) {
	var row Page
	if err := s.db.WithContext(ctx).Where("slug = ?", slug).First(&row).Error; err != nil {
		return nil, err
	}
	row.localize(lang)
	return &row, nil
}

// CopyPage 复制一篇页面：内容与译文原样带走，发布态归零（副本一律是草稿，
// 不会顺手把整份多语言内容顶上线），slug 取 <slug>-copy，撞车递增为 -copy-2、-copy-3…。
func (s *Service) CopyPage(ctx context.Context, id idgen.ID) (*Page, error) {
	var src Page
	if err := s.db.WithContext(ctx).First(&src, "id = ?", int64(id)).Error; err != nil {
		return nil, err
	}
	slug, err := s.freePageSlug(ctx, src.Slug)
	if err != nil {
		return nil, err
	}
	row := Page{
		Slug: slug, Title: src.Title, SeoTitle: src.SeoTitle, SeoDesc: src.SeoDesc, Content: src.Content,
		OgImage: src.OgImage, I18nJSON: src.I18nJSON,
	}
	if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

// freePageSlug 给副本挑一个没被占用的 slug；slug 列上限 64，放不下后缀就先截短原文
// （base 本身只含合法字符，截短不破坏 slug 规则）。
func (s *Service) freePageSlug(ctx context.Context, base string) (string, error) {
	candidate := truncateSlug(base+"-copy", "page")
	for i := 2; ; i++ {
		var n int64
		if err := s.db.WithContext(ctx).Model(&Page{}).Where("slug = ?", candidate).Count(&n).Error; err != nil {
			return "", err
		}
		if n == 0 {
			return candidate, nil
		}
		candidate = truncateSlug(fmt.Sprintf("%s-copy-%d", base, i), "page")
	}
}

// truncateSlug 把 slug 收进列宽（64）内；截到空串就回退 fallback，保证仍是合法 slug。
// 规则统一收敛在 pkg/slug（行业标准：限长、去尾部悬空连字符），这里只是旧调用点的别名。
func truncateSlug(s, fallback string) string {
	return slug.Clamp(s, slug.MaxLen, fallback)
}

func (s *Service) ListPosts(ctx context.Context, q ContentQuery) ([]Post, int64, error) {
	tx := contentTx(s.db.WithContext(ctx).Model(&Post{}), q)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []Post
	// 列表要展示分类徽标，整页一次带出；关联行数远小于页面行数，不构成 N+1。
	// 表头排序（标题/状态/浏览量/时间）命中白名单时覆盖默认「最近更新在前」。
	if err := tx.Preload("Categories").Preload("Tags").Order(contentOrder(q.Sort, q.Desc, map[string]string{
		"title":      "title",
		"status":     "published",
		"views":      "views",
		"updated_at": "updated_at",
		"created_at": "created_at",
	}, "updated_at DESC, id DESC")).
		Offset((q.Page - 1) * q.PageSize).Limit(q.PageSize).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	return rows, total, nil
}

func (s *Service) SavePost(ctx context.Context, id idgen.ID, f PostForm) (*Post, error) {
	f.Slug = strings.TrimSpace(f.Slug)
	f.Title = trimLen(f.Title, 200)
	f.Summary = trimLen(f.Summary, 500)
	f.SeoTitle = trimLen(f.SeoTitle, 200)
	f.SeoDesc = trimLen(f.SeoDesc, 300)
	f.SeoKeywords = trimLen(f.SeoKeywords, 300)
	f.CoverURL = trimLen(f.CoverURL, 255)
	if f.Title == "" {
		return nil, response.BadRequest("website.post_title_required")
	}
	slugOut, err := s.resolveSlug(ctx, &Post{}, f.Slug, f.Title, id)
	if err != nil {
		return nil, err
	}
	// 标签上限先挡住：超出的部分静默丢弃会让人以为都打上了。
	if len(f.Tags) > maxTagsPerPost {
		return nil, response.BadRequest("website.tag_too_many", maxTagsPerPost)
	}
	// 分类只认已存在的：并发下被删掉的分类静默剔除，保存后回读的真实关联就是界面的下一帧。
	var cats []Category
	if len(f.CategoryIDs) > 0 {
		ids := make([]int64, 0, len(f.CategoryIDs))
		for _, c := range f.CategoryIDs {
			if c > 0 {
				ids = append(ids, int64(c))
			}
		}
		if len(ids) > 0 {
			if err := s.db.WithContext(ctx).Where("id IN ?", ids).Find(&cats).Error; err != nil {
				return nil, err
			}
		}
	}
	var row Post
	updating := id != 0
	var prev Post // 覆盖前的旧行快照：进事务后先归档再覆盖，改坏了能回滚
	if updating {
		if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
			return nil, err
		}
		prev = row
	} else {
		row = Post{}
	}
	wasPublished := row.Published
	i18n, err := pi18n.Normalize(f.I18nJSON, siteLocales{}, postI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	if slugOut != "" {
		row.Slug = slugOut
	}
	row.Title, row.CoverURL, row.SeoDesc = f.Title, f.CoverURL, f.SeoDesc
	row.SeoKeywords, row.SeoTitle, row.Noindex = f.SeoKeywords, f.SeoTitle, f.NoIndex
	row.Author, row.Pinned = trimLen(f.Author, 64), f.Pinned
	row.Content, row.Published, row.I18nJSON = htmlsafe.Sanitize(f.Content), f.Published, i18n
	// 摘要留空时从正文截一段：竞品的入门体验，别让每篇文章都得手写摘要。
	if f.Summary == "" && row.Content != "" {
		f.Summary = summaryFromHTML(row.Content, summaryMaxRunes)
	}
	row.Summary = f.Summary
	pub, err := pi18n.NormalizePublish(f.PublishedJSON, f.Published, pi18n.ParseDoc(i18n),
		map[string]string{"title": row.Title, "summary": row.Summary, "seoTitle": row.SeoTitle, "seoDesc": row.SeoDesc, "content": row.Content}, siteLocales{}, postI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	row.PublishedJSON = pub
	if f.Published {
		switch {
		case f.PublishedAt != nil:
			// 手动指定：回填历史文章的真实发布时间、修正误发，或设未来时间做定时发布。
			t := f.PublishedAt.UTC()
			row.PublishedAt = &t
		case !wasPublished || row.PublishedAt == nil:
			now := time.Now().UTC()
			row.PublishedAt = &now
		}
	}
	// 正文与关联一起写：分类挂一半算保存失败，界面上重新来一遍比解释一半成功容易。
	// 标签也在事务里找或建：新闻没存上却长出一个新标签，是没人会来清理的脏数据。
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// 覆盖前留档（同 workflow 定义版本）：旧行进版本历史表，正文与译文都没变不重复存。
		if updating {
			if _, err := archivePostVersion(ctx, tx, &prev, row.Content, row.I18nJSON); err != nil {
				return err
			}
		}
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		if err := tx.Model(&row).Association("Categories").Replace(cats); err != nil {
			return err
		}
		tags, terr := resolveTagsTx(tx, f.Tags)
		if terr != nil {
			return terr
		}
		if err := tx.Model(&row).Association("Tags").Replace(tags); err != nil {
			return err
		}
		row.Tags = tags
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// summaryMaxRunes 是自动摘要的截取长度（rune 数）：列表页一行简介的量级。
const summaryMaxRunes = 120

// plainFromHTML 从消毒后的富文本里剥出纯文本、压掉空白并还原转义实体。
// 输入已经过 htmlsafe.Sanitize，剩下的实体只剩转义文本（&amp; 之类），顺手还原。
// 自动摘要与版本历史的字数统计共用这一份剥离逻辑，两边口径不漂移。
func plainFromHTML(s string) string {
	var b strings.Builder
	inTag := false
	for _, r := range s {
		switch {
		case r == '<':
			inTag = true
			b.WriteRune(' ') // 块级标签的边界退化为一个空格，词与词不粘连
		case r == '>':
			inTag = false
		case !inTag:
			b.WriteRune(r)
		}
	}
	plain := strings.Join(strings.Fields(b.String()), " ")
	return strings.NewReplacer("&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`, "&#39;", "'").Replace(plain)
}

// summaryFromHTML 从消毒后的富文本里剥纯文本，截 max 个 rune 当摘要。
func summaryFromHTML(s string, max int) string {
	plain := plainFromHTML(s)
	runes := []rune(plain)
	if len(runes) > max {
		return string(runes[:max]) + "…"
	}
	return plain
}

// DeletePost 删除新闻并级联清掉它的版本历史与分类/标签关联：彻底删除不留孤儿。
// 关联表不清的话，分类/标签的「新闻数」计数（join 行 COUNT）会永久虚高。
func (s *Service) DeletePost(ctx context.Context, id idgen.ID) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Delete(&Post{}, "id = ?", int64(id)).Error; err != nil {
			return err
		}
		if err := tx.Where("post_id = ?", int64(id)).Delete(&PostVersion{}).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM plg_website_post_category WHERE post_id = ?", int64(id)).Error; err != nil {
			return err
		}
		return tx.Exec("DELETE FROM plg_website_post_tag WHERE post_id = ?", int64(id)).Error
	})
}

// ---- 新闻分类 ----

// ListCategories 带每个栏目当前的新闻数：界面要按「这个栏目下有多少篇」排栏目，
// 删栏目之前也得让人先看见影响面。
func (s *Service) ListCategories(ctx context.Context) ([]Category, error) {
	var rows []Category
	if err := s.db.WithContext(ctx).Order("sort, id").Find(&rows).Error; err != nil {
		return nil, err
	}
	counts, err := categoryPostCounts(s.db.WithContext(ctx))
	if err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].PostCount = counts[int64(rows[i].ID)]
	}
	return rows, nil
}

func (s *Service) SaveCategory(ctx context.Context, id idgen.ID, f CategoryForm) (*Category, error) {
	f.Title = trimLen(f.Title, 100)
	f.Slug = strings.TrimSpace(f.Slug)
	if f.Title == "" {
		return nil, response.BadRequest("website.category_title_required")
	}
	taken, err := categoryTitleTaken(s.db.WithContext(ctx), f.Title, id)
	if err != nil {
		return nil, err
	}
	if taken {
		return nil, response.BadRequest("website.category_title_taken")
	}
	slugOut, err := s.resolveSlug(ctx, &Category{}, f.Slug, f.Title, id)
	if err != nil {
		return nil, err
	}
	var row Category
	if id != 0 {
		if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
			return nil, err
		}
	} else {
		row = Category{}
	}
	i18n, err := pi18n.Normalize(f.I18nJSON, siteLocales{}, categoryI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	row.Title, row.Sort, row.I18nJSON = f.Title, f.Sort, i18n
	if slugOut != "" {
		row.Slug = slugOut
	}
	if err := s.db.WithContext(ctx).Save(&row).Error; err != nil {
		// 与 SaveTag 同：判重到落库之间撞上标题唯一索引，报同一句话而不是 500。
		if dupKeyOnErr(err, "uk_plg_website_category_title") {
			return nil, response.BadRequest("website.category_title_taken")
		}
		return nil, err
	}
	return &row, nil
}

// DeleteCategory 连同新闻-分类关联一起删：留着悬空关联会让列表的分类徽标显示幽灵分类。
func (s *Service) DeleteCategory(ctx context.Context, id idgen.ID) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Delete(&Category{}, "id = ?", int64(id)).Error; err != nil {
			return err
		}
		return tx.Exec("DELETE FROM plg_website_post_category WHERE category_id = ?", int64(id)).Error
	})
}

// ---- 新闻批量操作 / 导出 ----

// SetPostsStatus 批量发布或下线新闻，返回实际改动条数。
// 发布时只补齐空的发布时间：定时文章的未来时间不动（批量发布不是「立即上线」的强制令），
// 各语言的发布开关（published_json）也不动——那是对编辑工作成果的按语言裁剪，批量动作不该覆盖。
func (s *Service) SetPostsStatus(ctx context.Context, ids []idgen.ID, status string) (int64, error) {
	if len(ids) == 0 {
		return 0, response.BadRequest("website.post_ids_empty")
	}
	tx := s.db.WithContext(ctx).Model(&Post{}).Where("id IN ?", int64IDs(ids))
	switch status {
	case "published":
		tx = tx.Where("published = ?", false).Updates(map[string]any{
			"published":    true,
			"published_at": gorm.Expr("COALESCE(published_at, ?)", time.Now().UTC()),
		})
	case "draft":
		// 原文下线 = 整篇下线（含全部语言），语义与单条保存一致。
		tx = tx.Where("published = ?", true).Update("published", false)
	default:
		return 0, response.BadRequest("website.post_status_invalid")
	}
	return tx.RowsAffected, tx.Error
}

// DeletePosts 批量删除新闻，返回实际删除条数；部分没命中是并发下的常态，如实返回。
// 与单条删除同口径：版本历史与分类/标签关联级联清掉，不留孤儿。
func (s *Service) DeletePosts(ctx context.Context, ids []idgen.ID) (int64, error) {
	if len(ids) == 0 {
		return 0, response.BadRequest("website.post_ids_empty")
	}
	var deleted int64
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Delete(&Post{}, "id IN ?", int64IDs(ids))
		if res.Error != nil {
			return res.Error
		}
		deleted = res.RowsAffected
		if deleted == 0 {
			return nil
		}
		if err := tx.Where("post_id IN ?", int64IDs(ids)).Delete(&PostVersion{}).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM plg_website_post_category WHERE post_id IN ?", int64IDs(ids)).Error; err != nil {
			return err
		}
		return tx.Exec("DELETE FROM plg_website_post_tag WHERE post_id IN ?", int64IDs(ids)).Error
	})
	if err != nil {
		return 0, err
	}
	if deleted == 0 {
		return 0, response.NotFound("website.post_not_found")
	}
	return deleted, nil
}

// PostByID 按主键取新闻（含草稿）；管理端签发预览链接用。
func (s *Service) PostByID(ctx context.Context, id idgen.ID) (*Post, error) {
	var row Post
	if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

// PostBySlug 按 slug 取新闻（不看发布态）并按语言落译文。预览链路用：
// 发布校验由调用方决定（PublishedPostBy 管公开访问，预览令牌管例外放行）。
func (s *Service) PostBySlug(ctx context.Context, slug, lang string) (*Post, error) {
	var row Post
	if err := s.db.WithContext(ctx).Preload("Categories").Preload("Tags").Where("slug = ?", slug).First(&row).Error; err != nil {
		return nil, err
	}
	row.localize(lang)
	return &row, nil
}

// CopyPost 复制一篇新闻：内容、译文、分类与标签原样带走，发布态归零（副本一律是草稿，
// 不会顺手把整份多语言内容顶上线），slug 取 <slug>-copy，撞车递增为 -copy-2、-copy-3…。
func (s *Service) CopyPost(ctx context.Context, id idgen.ID) (*Post, error) {
	var src Post
	if err := s.db.WithContext(ctx).Preload("Categories").Preload("Tags").First(&src, "id = ?", int64(id)).Error; err != nil {
		return nil, err
	}
	slug, err := s.freePostSlug(ctx, src.Slug)
	if err != nil {
		return nil, err
	}
	row := Post{
		Slug: slug, Title: src.Title, CoverURL: src.CoverURL, Summary: src.Summary,
		SeoDesc: src.SeoDesc, SeoKeywords: src.SeoKeywords, Content: src.Content,
		I18nJSON: src.I18nJSON,
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		if err := tx.Model(&row).Association("Categories").Replace(src.Categories); err != nil {
			return err
		}
		return tx.Model(&row).Association("Tags").Replace(src.Tags)
	})
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// freePostSlug 给副本挑一个没被占用的 slug；slug 列上限 64，放不下后缀就先截短原文
// （base 本身只含合法字符，截短不破坏 slug 规则）。
func (s *Service) freePostSlug(ctx context.Context, base string) (string, error) {
	candidate := truncateSlug(base+"-copy", "post")
	for i := 2; ; i++ {
		var n int64
		if err := s.db.WithContext(ctx).Model(&Post{}).Where("slug = ?", candidate).Count(&n).Error; err != nil {
			return "", err
		}
		if n == 0 {
			return candidate, nil
		}
		candidate = truncateSlug(fmt.Sprintf("%s-copy-%d", base, i), "post")
	}
}

// ---- 新闻版本历史 ----

// maxPostVersions 是单条新闻的版本保留上限：官网新闻编辑频繁，超限若按 formbuilder
// 的做法报 conflict 会把正常保存整个挡住，编辑寸步难行；这里选滚动丢弃最旧的，
// 恒定保留最近 maxPostVersions 条。归档与裁剪都在覆盖保存的同一事务里完成。
const maxPostVersions = 50

// contentFingerprint 是快照守卫的正文指纹：content 是 mediumtext，先哈希再比
// 比整串逐字节比较便宜，也让「内容相同不重复存」这条守卫在测试里可断言。
func contentFingerprint(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// editorName 取当前登录用户名作为快照归属（归档时正在保存的那位编辑）；
// 用户名空的老令牌回退用户 ID 串，无登录态（种子、后台任务）返回空。
func editorName(ctx context.Context) string {
	cl := auth.ClaimsFromContext(ctx)
	if cl == nil {
		return ""
	}
	if name := strings.TrimSpace(cl.Username); name != "" {
		return trimLen(name, 64)
	}
	return strconv.FormatInt(int64(cl.UserID), 10)
}

// archivePostVersion 把覆盖前的旧行存进版本历史表（同 workflow 定义版本的范式）：
// 正文指纹没变就不重复存——只挪标题/分类的历史没有回看价值，还会白占保留额度；
// 版本号 = 该新闻现有最大 version+1（滚动丢弃后表行数不等于最大版本号，不能拿行号或下标发号）。
// 超过上限时删掉最旧的整段，保留最近 maxPostVersions 条。返回本次落的版本号（没存给 0）。
func archivePostVersion(ctx context.Context, tx *gorm.DB, prev *Post, newContent, newI18n string) (int, error) {
	// 指纹同时覆盖原文与译文（双语站改的是译文正文时也要留档）；
	// 只挪标题/分类的历史没有回看价值，仍不重复存。
	if contentFingerprint(prev.Content+"\x00"+prev.I18nJSON) == contentFingerprint(newContent+"\x00"+newI18n) {
		return 0, nil
	}
	var maxVer int
	if err := tx.Model(&PostVersion{}).Where("post_id = ?", int64(prev.ID)).
		Select("COALESCE(MAX(version), 0)").Scan(&maxVer).Error; err != nil {
		return 0, err
	}
	next := maxVer + 1
	snap := PostVersion{
		PostID: prev.ID, Version: next, Title: prev.Title, Summary: prev.Summary,
		CoverURL: prev.CoverURL, Content: prev.Content, I18nJSON: prev.I18nJSON,
		SeoTitle: prev.SeoTitle, SeoDesc: prev.SeoDesc, Noindex: prev.Noindex,
		Published: prev.Published, PublishedAt: prev.PublishedAt, CreatedBy: editorName(ctx),
	}
	if err := tx.Create(&snap).Error; err != nil {
		return 0, err
	}
	// 版本号逐次 +1 连续递增，所以 version <= next-上限 恰好是超额的最旧段。
	if next > maxPostVersions {
		if err := tx.Where("post_id = ? AND version <= ?", int64(prev.ID), next-maxPostVersions).
			Delete(&PostVersion{}).Error; err != nil {
			return 0, err
		}
	}
	return next, nil
}

// PostVersionView 是版本历史的一条展示行：不含正文（mediumtext 不进列表响应），
// 要看内容走 GetPostVersion 单版本详情。
type PostVersionView struct {
	Version   int       `json:"version"`
	Title     string    `json:"title"`
	Summary   string    `json:"summary"`
	CreatedBy string    `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
}

// PostVersionDetail 是单个历史版本的详情：唯一回传快照正文的接口，
// Words 是剥掉 HTML 后的字符数——界面按「标题/摘要 + 字数」预览，不把整篇 HTML 上屏。
type PostVersionDetail struct {
	PostVersionView
	CoverURL    string     `json:"coverUrl"`
	Content     string     `json:"content"`
	Words       int        `json:"words"`
	Published   bool       `json:"published"`
	PublishedAt *time.Time `json:"publishedAt,omitempty"`
}

func (r *PostVersion) versionView() PostVersionView {
	return PostVersionView{
		Version: r.Version, Title: r.Title, Summary: r.Summary,
		CreatedBy: r.CreatedBy, CreatedAt: r.CreatedAt,
	}
}

// ListPostVersions 列出一条新闻的版本历史（不含正文），新→旧，最多 maxPostVersions 条。
// 新闻不存在给 404：对着已删新闻的历史列表静默回空，界面会把「没权限看」误报成「没历史」。
func (s *Service) ListPostVersions(ctx context.Context, postID idgen.ID) ([]PostVersionView, error) {
	if _, err := s.PostByID(ctx, postID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, response.NotFound("website.post_not_found")
		}
		return nil, err
	}
	var rows []PostVersion
	// Select 只取展示列：列表绝不把 mediumtext 正文带出来。
	err := s.db.WithContext(ctx).Model(&PostVersion{}).
		Where("post_id = ?", int64(postID)).
		Select("version", "title", "summary", "created_by", "created_at").
		Order("version DESC").Limit(maxPostVersions).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make([]PostVersionView, 0, len(rows))
	for i := range rows {
		out = append(out, rows[i].versionView())
	}
	return out, nil
}

func (s *Service) postVersionRow(ctx context.Context, postID idgen.ID, version int) (*PostVersion, error) {
	var row PostVersion
	err := s.db.WithContext(ctx).Where("post_id = ? AND version = ?", int64(postID), version).
		First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, response.NotFound("website.post_not_found")
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// GetPostVersion 取单个历史版本的详情（正文只在这里回传）。
func (s *Service) GetPostVersion(ctx context.Context, postID idgen.ID, version int) (*PostVersionDetail, error) {
	row, err := s.postVersionRow(ctx, postID, version)
	if err != nil {
		return nil, err
	}
	detail := &PostVersionDetail{
		PostVersionView: row.versionView(),
		CoverURL:        row.CoverURL,
		Content:         row.Content,
		Words:           utf8.RuneCountInString(plainFromHTML(row.Content)),
		Published:       row.Published,
		PublishedAt:     row.PublishedAt,
	}
	return detail, nil
}

// postWithTaxonomy 取当前行并带上分类/标签：回滚要在「不改这些快照外字段」的前提下构造表单，
// PostByID 不带关联（列表路径不预载），拿它当底会把分类清空——回滚恢复内容，不该拆栏目。
func (s *Service) postWithTaxonomy(ctx context.Context, postID idgen.ID) (*Post, error) {
	var row Post
	err := s.db.WithContext(ctx).Preload("Categories").Preload("Tags").First(&row, "id = ?", int64(postID)).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, response.NotFound("website.post_not_found")
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// RollbackPostVersion 回滚到历史版本：拿那份快照走一次正常 SavePost——覆盖前先归档当前内容，
// 版本继续递增、回滚本身也可被再回滚（同 workflow 定义版本的范式，不删不改历史行）。
// 快照没有的字段沿用当前行：slug 与分类/标签不动（回滚恢复的是内容，不是 URL 与视图），
// 按语言发布态由 SavePost 依恢复出的译文重新校验，缺译语言照旧被服务端降级。
func (s *Service) RollbackPostVersion(ctx context.Context, postID idgen.ID, version int) (*Post, error) {
	snap, err := s.postVersionRow(ctx, postID, version)
	if err != nil {
		return nil, err
	}
	cur, err := s.postWithTaxonomy(ctx, postID)
	if err != nil {
		return nil, err
	}
	f := PostForm{
		Slug: cur.Slug, Title: snap.Title, CoverURL: snap.CoverURL, Summary: snap.Summary,
		SeoTitle: snap.SeoTitle, SeoDesc: snap.SeoDesc, SeoKeywords: cur.SeoKeywords,
		Content: snap.Content, Published: snap.Published, PublishedAt: snap.PublishedAt,
		I18nJSON: snap.I18nJSON, PublishedJSON: cur.PublishedJSON,
		NoIndex: snap.Noindex, Author: cur.Author, Pinned: cur.Pinned,
	}
	for _, c := range cur.Categories {
		f.CategoryIDs = append(f.CategoryIDs, c.ID)
	}
	for _, tg := range cur.Tags {
		f.Tags = append(f.Tags, tg.Name)
	}
	return s.SavePost(ctx, postID, f)
}
