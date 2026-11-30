package notifytemplate

import (
	"strconv"

	"nexadmin/core/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type Handler struct {
	svc *Service
}

func NewHandler(db *gorm.DB) *Handler {
	return &Handler{svc: NewService(db)}
}

func (h *Handler) Register(r *gin.RouterGroup) {
	g := r.Group("/notify-templates")
	g.GET("", h.List)
	g.GET("/:id", h.Get)
	g.POST("", h.Create)
	g.PUT("/:id", h.Update)
	g.DELETE("/:id", h.Delete)
	g.PATCH("/:id/status", h.UpdateStatus)
}

func (h *Handler) List(c *gin.Context) {
	page, pageSize := response.ParsePage(c)
	channel := c.Query("channel")
	keyword := c.Query("keyword")
	list, total, err := h.svc.List(page, pageSize, channel, keyword)
	if err != nil {
		response.Fail(c, err)
		return
	}
	response.Page(c, list, total, page, pageSize)
}

func (h *Handler) Get(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	t, err := h.svc.Get(uint(id))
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
	if err := h.svc.Create(t); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, t)
}

type updateReq struct {
	Name      *string `json:"name"`
	Channel   *string `json:"channel"`
	Subject   *string `json:"subject"`
	Content   *string `json:"content"`
	Variables *string `json:"variables"`
	Remark    *string `json:"remark"`
}

func (h *Handler) Update(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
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
	if err := h.svc.Update(uint(id), data); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, nil)
}

func (h *Handler) Delete(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.Delete(uint(id)); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, nil)
}

type statusReq struct {
	Status int8 `json:"status" binding:"oneof=0 1"`
}

func (h *Handler) UpdateStatus(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req statusReq
	if !response.BindJSON(c, &req) {
		return
	}
	if err := h.svc.UpdateStatus(uint(id), req.Status); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, nil)
}
