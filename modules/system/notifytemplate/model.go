package notifytemplate

import (
	"gorm.io/gorm"

	"nexadmin/core/database"
)

// Template 对应 sys_notify_template：按租户维护的通知模板（软删除）。
type Template struct {
	database.TenantModel
	Code      string         `gorm:"size:64;not null" json:"code"` // 模板编码，如 user_register, order_paid
	Name      string         `gorm:"size:128;not null" json:"name"`
	Channel   string         `gorm:"size:32;not null" json:"channel"`   // 渠道：sms, email, wechat
	Subject   string         `gorm:"size:256" json:"subject"`           // 邮件主题（仅 email）
	Content   string         `gorm:"type:text;not null" json:"content"` // 模板内容，支持 {{.变量名}}
	Variables string         `gorm:"type:text" json:"variables"`        // 变量说明 JSON
	Status    int8           `gorm:"default:1" json:"status"`           // 1启用 0禁用
	Remark    string         `gorm:"size:512" json:"remark"`
	DeletedAt gorm.DeletedAt `gorm:"index" json:"-"`
}

func (Template) TableName() string {
	return "sys_notify_template"
}
