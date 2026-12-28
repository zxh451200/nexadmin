package notifytemplate

import (
	"context"
	"errors"
	"strings"

	"gorm.io/gorm"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

type Service struct {
	db *gorm.DB
}

func NewService(db *gorm.DB) *Service {
	return &Service{db: db}
}

// escapeLike 转义 LIKE 通配符，避免用户输入里的 % / _ 变成通配（与 modules/file 同口径）。
func escapeLike(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

// List 分页查询模板列表。
func (s *Service) List(ctx context.Context, page, pageSize int, channel, keyword string) ([]Template, int64, error) {
	var list []Template
	var total int64
	query := s.db.WithContext(ctx).Model(&Template{})
	if channel != "" {
		query = query.Where("channel = ?", channel)
	}
	if keyword != "" {
		like := "%" + escapeLike(keyword) + "%"
		query = query.Where("(name LIKE ? OR code LIKE ?)", like, like)
	}
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := query.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&list).Error; err != nil {
		return nil, 0, err
	}
	return list, total, nil
}

// Get 获取单个模板。
func (s *Service) Get(ctx context.Context, id idgen.ID) (*Template, error) {
	var t Template
	if err := s.db.WithContext(ctx).First(&t, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, response.NotFound("error.not_found")
		}
		return nil, err
	}
	return &t, nil
}

// GetByCode 根据编码获取启用中的模板。
func (s *Service) GetByCode(ctx context.Context, code string) (*Template, error) {
	var t Template
	if err := s.db.WithContext(ctx).Where("code = ? AND status = 1", code).First(&t).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, response.NotFound("error.not_found")
		}
		return nil, err
	}
	return &t, nil
}

// Create 创建模板；同租户内编码唯一（已软删除的记录不占用编码）。
func (s *Service) Create(ctx context.Context, t *Template) error {
	var n int64
	if err := s.db.WithContext(ctx).Model(&Template{}).Where("code = ?", t.Code).Count(&n).Error; err != nil {
		return err
	}
	if n > 0 {
		return response.Conflict("notifytemplate.code_exists")
	}
	return s.db.WithContext(ctx).Create(t).Error
}

// Update 更新模板；记录不存在时返回 404。
func (s *Service) Update(ctx context.Context, id idgen.ID, data map[string]interface{}) error {
	if _, err := s.Get(ctx, id); err != nil {
		return err
	}
	if len(data) == 0 {
		return nil
	}
	return s.db.WithContext(ctx).Model(&Template{}).Where("id = ?", id).Updates(data).Error
}

// Delete 删除模板（软删除）；记录不存在时返回 404。
func (s *Service) Delete(ctx context.Context, id idgen.ID) error {
	if _, err := s.Get(ctx, id); err != nil {
		return err
	}
	return s.db.WithContext(ctx).Delete(&Template{}, id).Error
}

// UpdateStatus 更新状态；记录不存在时返回 404。
func (s *Service) UpdateStatus(ctx context.Context, id idgen.ID, status int8) error {
	if _, err := s.Get(ctx, id); err != nil {
		return err
	}
	return s.db.WithContext(ctx).Model(&Template{}).Where("id = ?", id).Update("status", status).Error
}
