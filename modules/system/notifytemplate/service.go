package notifytemplate

import (
	"gorm.io/gorm"
)

type Service struct {
	db *gorm.DB
}

func NewService(db *gorm.DB) *Service {
	return &Service{db: db}
}

// List 分页查询模板列表
func (s *Service) List(page, pageSize int, channel, keyword string) ([]Template, int64, error) {
	var list []Template
	var total int64
	query := s.db.Model(&Template{})
	if channel != "" {
		query = query.Where("channel = ?", channel)
	}
	if keyword != "" {
		query = query.Where("name LIKE ? OR code LIKE ?", "%"+keyword+"%", "%"+keyword+"%")
	}
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := query.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&list).Error; err != nil {
		return nil, 0, err
	}
	return list, total, nil
}

// Get 获取单个模板
func (s *Service) Get(id uint) (*Template, error) {
	var t Template
	if err := s.db.First(&t, id).Error; err != nil {
		return nil, err
	}
	return &t, nil
}

// GetByCode 根据编码获取模板
func (s *Service) GetByCode(code string) (*Template, error) {
	var t Template
	if err := s.db.Where("code = ? AND status = 1", code).First(&t).Error; err != nil {
		return nil, err
	}
	return &t, nil
}

// Create 创建模板
func (s *Service) Create(t *Template) error {
	return s.db.Create(t).Error
}

// Update 更新模板
func (s *Service) Update(id uint, data map[string]interface{}) error {
	return s.db.Model(&Template{}).Where("id = ?", id).Updates(data).Error
}

// Delete 删除模板
func (s *Service) Delete(id uint) error {
	return s.db.Delete(&Template{}, id).Error
}

// UpdateStatus 更新状态
func (s *Service) UpdateStatus(id uint, status int8) error {
	return s.db.Model(&Template{}).Where("id = ?", id).Update("status", status).Error
}
