package notifytemplate

import (
	"nexadmin/core/response"
	"nexadmin/pkg/idgen"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type Handler struct {
	svc *Service
}

func NewHandler(db *gorm.DB) *Handler {
	return &Handler{svc: NewService(db)}
}

// parseID 解析路径里的雪花 ID；非法时直接写 400 响应。
func parseID(c *gin.Context) (idgen.ID, bool) {
	id, err := idgen.Parse(c.Param("id"))
	if err != nil || id == 0 {
		response.Fail(c, response.BadRequest("error.bad_request"))
		return 0, false
	}
	return id, true
}

func (h *Handler) List(c *gin.Context) {
	page, pageSize := response.ParsePage(c)
	channel := c.Query("channel")
	keyword := c.Query("keyword")
	list, total, err := h.svc.List(c.Request.Context(), page, pageSize, channel, keyword)
	if err != nil {
		response.Fail(c, err)
		return
	}
	response.Page(c, list, total, page, pageSize)
}

func (h *Handler) Get(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	t, err := h.svc.Get(c.Request.Context(), id)
	if err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, t)
}

type createReq struct {
	Code      string `json:"code" binding:"required"`
	Name      string `json:"name" binding:"required"`
	Channel   string `json:"channel" binding:"required,oneof=sms email wechat"`
	Subject   string `json:"subject"`
	Content   string `json:"content" binding:"required"`
	Variables string `json:"variables"`
	Remark    string `json:"remark"`
}

func (h *Handler) Create(c *gin.Context) {
	var req createReq
	if !response.BindJSON(c, &req) {
		return
	}
	t := &Template{
		Code: req.Code, Name: req.Name, Channel: req.Channel,
		Subject: req.Subject, Content: req.Content,
		Variables: req.Variables, Remark: req.Remark, Status: 1,
	}
	if err := h.svc.Create(c.Request.Context(), t); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, t)
}

type updateReq struct {
	Name      *string `json:"name"`
	Channel   *string `json:"channel" binding:"omitempty,oneof=sms email wechat"`
	Subject   *string `json:"subject"`
	Content   *string `json:"content"`
	Variables *string `json:"variables"`
	Remark    *string `json:"remark"`
}

func (h *Handler) Update(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req updateReq
	if !response.BindJSON(c, &req) {
		return
	}
	data := make(map[string]interface{})
	if req.Name != nil {
		data["name"] = *req.Name
	}
	if req.Channel != nil {
		data["channel"] = *req.Channel
	}
	if req.Subject != nil {
		data["subject"] = *req.Subject
	}
	if req.Content != nil {
		data["content"] = *req.Content
	}
	if req.Variables != nil {
		data["variables"] = *req.Variables
	}
	if req.Remark != nil {
		data["remark"] = *req.Remark
	}
	if err := h.svc.Update(c.Request.Context(), id, data); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, nil)
}

func (h *Handler) Delete(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	if err := h.svc.Delete(c.Request.Context(), id); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, nil)
}

type statusReq struct {
	Status int8 `json:"status" binding:"oneof=0 1"`
}

func (h *Handler) UpdateStatus(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req statusReq
	if !response.BindJSON(c, &req) {
		return
	}
	if err := h.svc.UpdateStatus(c.Request.Context(), id, req.Status); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, nil)
}
