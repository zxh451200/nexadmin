package i18neditor

import (
	"errors"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"nexadmin/pkg/idgen"
)

const (
	maxBatchSaveItems = 1000
	// peerInChunk 控制占位符比对时 IN 查询的单批 key 数，避免上千词条一次拼出超长 SQL。
	peerInChunk = 500
)

type batchItemInput struct {
	Key   string `json:"key"`
	Value string `json:"value"`
	// Source 是基准语言原文：非空时要求译文的 %s / {{var}} / {var} 占位符与原文完全一致。
	Source string `json:"source"`
}

type batchSaveForm struct {
	Lang string `json:"lang"`
	// Mode: fillMissing（默认，只补不存在或值为空的词条，绝不覆盖已有人工/机翻结果）| upsert（覆盖为草稿）。
	Mode string `json:"mode"`
	// AutoPublish 为 true 时把保存后的该语言工作集整体发布一个新版本快照（一次事务完成，即时生效）。
	AutoPublish bool             `json:"autoPublish"`
	Entries     []batchItemInput `json:"entries"`
}

type batchSaveResult struct {
	Saved    int `json:"saved"`
	Skipped  int `json:"skipped"`
	Rejected int `json:"rejected"`
	Version  int `json:"version"`
}

// saveBatch 批量写入草稿（可选直接发布），供「原文预填」「AI 机翻补全」等批量场景使用。
// 每条独立校验长度与占位符：单条坏译文只计入 rejected 跳过，不让一条模型偶发出错毁掉整批好译文。
func (s *service) saveBatch(c *gin.Context) {
	var form batchSaveForm
	if c.ShouldBindJSON(&form) != nil {
		respond(c, 400, "invalid batch payload")
		return
	}
	form.Lang = strings.TrimSpace(form.Lang)
	if !validLanguage(form.Lang) || len(form.Entries) == 0 || len(form.Entries) > maxBatchSaveItems {
		respond(c, 400, "invalid language or batch size (1..1000)")
		return
	}
	mode := form.Mode
	if mode == "" {
		mode = "fillMissing"
	}
	if mode != "fillMissing" && mode != "upsert" {
		respond(c, 400, "invalid mode")
		return
	}
	tid := mustTenant(c)
	if tid <= 0 {
		respond(c, 403, "missing tenant")
		return
	}

	res := batchSaveResult{}
	ctx := c.Request.Context()
	err := s.mutate(ctx, tid, func(tx *gorm.DB) error {
		now := time.Now().UTC()

		// 入参按键去重（保留首个顺序，值取最后一条）。
		byKey := make(map[string]batchItemInput, len(form.Entries))
		keys := make([]string, 0, len(form.Entries))
		for _, it := range form.Entries {
			if _, seen := byKey[it.Key]; !seen {
				keys = append(keys, it.Key)
			}
			byKey[it.Key] = it
		}

		var existingRows []entry
		if err := tx.Where("tenant_id = ? AND lang = ?", tid, form.Lang).Find(&existingRows).Error; err != nil {
			return err
		}
		existing := make(map[string]entry, len(existingRows))
		for _, row := range existingRows {
			existing[row.Key] = row
		}

		// 分批查其他语言的同 key 词条做占位符基准比对（跨语言人工词条互相兜底）。
		peersByKey := make(map[string][]string, len(keys))
		for start := 0; start < len(keys); start += peerInChunk {
			end := min(start+peerInChunk, len(keys))
			var peers []entry
			chunkKeys := keys[start:end]
			vals := make([]any, len(chunkKeys))
			for i, k := range chunkKeys {
				vals[i] = k
			}
			// key 是 MySQL 保留字，用 clause.Column / clause.IN 让 GORM 按当前方言加引号。
			if err := tx.Select("key", "value").
				Where("tenant_id = ? AND lang <> ?", tid, form.Lang).
				Where(clause.IN{Column: clause.Column{Name: "key"}, Values: vals}).
				Find(&peers).Error; err != nil {
				return err
			}
			for _, p := range peers {
				peersByKey[p.Key] = append(peersByKey[p.Key], p.Value)
			}
		}

		toInsert := make([]entry, 0, len(keys))
		for _, key := range keys {
			it := byKey[key]
			cur, found := existing[it.Key]
			// fillMissing 的语义是“已有人工/机翻值一律不动”：命中非空行直接跳过，
			// 不必再校验这条根本不会落库的候选值，避免把它误计入 rejected。
			if mode == "fillMissing" && found && strings.TrimSpace(cur.Value) != "" {
				res.Skipped++
				continue
			}
			in := entryInput{Lang: form.Lang, Key: it.Key, Value: it.Value}
			if !validEntry(in) {
				res.Rejected++
				continue
			}
			if it.Source != "" && !samePlaceholders(it.Source, it.Value) {
				res.Rejected++
				continue
			}
			ok := true
			for _, pv := range peersByKey[it.Key] {
				if !samePlaceholders(pv, it.Value) {
					ok = false
					break
				}
			}
			if !ok {
				res.Rejected++
				continue
			}

			if !found {
				id, err := idgen.Next()
				if err != nil {
					return err
				}
				toInsert = append(toInsert, entry{
					ID: id, TenantID: tid, Lang: form.Lang, Key: it.Key, Value: it.Value,
					Status: "draft", Version: 0, CreatedAt: now, UpdatedAt: now,
				})
				res.Saved++
				continue
			}
			if err := tx.Model(&entry{}).Where("id = ? AND tenant_id = ?", cur.ID, tid).
				Updates(map[string]any{"value": it.Value, "status": "draft", "updated_at": now}).Error; err != nil {
				return err
			}
			res.Saved++
		}
		if len(toInsert) > 0 {
			if err := tx.CreateInBatches(&toInsert, 200).Error; err != nil {
				return err
			}
		}

		if form.AutoPublish {
			next, _, err := publishTx(tx, tid, form.Lang)
			if err != nil {
				return err
			}
			res.Version = next
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, errPlaceholders) {
			respond(c, 400, err.Error())
			return
		}
		respondInternal(c, err)
		return
	}
	if form.AutoPublish {
		s.refresh(c.Request.Context(), tid, form.Lang)
		s.broadcast(tid, form.Lang)
	}
	respond(c, 200, res)
}

// publishTx 把当前语言工作集生成新版本快照并标为 published；调用方须在 s.mutate 事务内。
func publishTx(tx *gorm.DB, tid idgen.ID, lang string) (version int, count int, err error) {
	values := map[string]string{}
	var rows []entry
	if err := tx.Where("tenant_id = ? AND lang = ?", tid, lang).Find(&rows).Error; err != nil {
		return 0, 0, err
	}
	for _, row := range rows {
		in := entryInput{Lang: lang, Key: row.Key, Value: row.Value}
		if !validEntry(in) {
			return 0, 0, errPlaceholders
		}
		if err := validateValue(tx, tid, in); err != nil {
			return 0, 0, err
		}
		values[row.Key] = row.Value
	}
	next, err := createSnapshot(tx, tid, lang, values)
	if err != nil {
		return 0, 0, err
	}
	if err := tx.Model(&entry{}).Where("tenant_id = ? AND lang = ?", tid, lang).
		Updates(map[string]any{"status": "published", "version": next, "updated_at": time.Now().UTC()}).Error; err != nil {
		return 0, 0, err
	}
	return next, len(values), nil
}
