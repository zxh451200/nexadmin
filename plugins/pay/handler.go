package pay

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

// 路由前缀：/api/v1/plugins/pay（core.Module.Register 收到的 r 已是 /api/v1），
// 契约 02-openapi-pay-v1.yaml 的 /pay/* 在插件形态下即 /plugins/pay/*。
// 权限码：pay:list 查看；pay:edit 关单/补查；pay:channel 渠道配置；
// pay:refund 手动退款；pay:auth 预授权；pay:settle 对账与结算。
type handler struct{ svc *Service }

func respond(c *gin.Context, data any, err error) {
	if err != nil {
		fail(c, err)
		return
	}
	response.OK(c, data)
}

// fail 是 pay 的统一失败出口：框架信封只给文案，机器判断要看 reason。
// 这里把错误 key（pay.PAY_*）落进 reason，调用方才能把「这张结算单已经打过款」与
// 「状态不允许」分开（两者都是 409）；文案随语言变，key 不变。
// 显式设过 Reason 的错误原样保留——那是更具体的机器码（如 NOT_INITIALIZED）。
func fail(c *gin.Context, err error) {
	var e *response.Error
	if errors.As(err, &e) && e.Reason == "" {
		cp := *e
		cp.Reason = e.Key
		response.Fail(c, &cp)
		return
	}
	response.Fail(c, err)
}

func idParam(c *gin.Context, name string) (int64, bool) {
	id, err := strconv.ParseInt(c.Param(name), 10, 64)
	if err != nil || id == 0 {
		fail(c, response.BadRequest("error.bad_request"))
		return 0, false
	}
	return id, true
}

// int64List 接受 JSON 数组里的字符串或数字：雪花 ID 超过 JS 安全整数，
// 管理端以字符串回传才不丢精度。
type int64List []int64

func (l *int64List) UnmarshalJSON(b []byte) error {
	var raw []json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	out := make([]int64, 0, len(raw))
	for _, r := range raw {
		s := strings.Trim(string(r), `"`)
		v, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return err
		}
		out = append(out, v)
	}
	*l = out
	return nil
}

// ---- orders ----

// POST /plugins/pay/orders —— 契约 createPayOrder（支持 Idempotency-Key）。
func (h *handler) createOrder(c *gin.Context) {
	var f struct {
		BizType         string            `json:"bizType"`
		BizNo           string            `json:"bizNo"`
		SubjectType     string            `json:"subjectType"`
		SubjectID       string            `json:"subjectId"`
		Subject         string            `json:"subject"`
		AmountMinor     int64             `json:"amountMinor"`
		AmountOrigMinor int64             `json:"amountOrigMinor"`
		OrigCurrency    string            `json:"origCurrency"`
		FxRateMicro     int64             `json:"fxRateMicro"`
		Currency        string            `json:"currency"`
		ChannelCode     string            `json:"channelCode"`
		Method          string            `json:"method"`
		Scene           string            `json:"scene"`
		PayerID         string            `json:"payerId"`
		PayerOpenID     string            `json:"payerOpenId"`
		OperatorID      string            `json:"operatorId"`
		ReturnURL       string            `json:"returnUrl"`
		ExpireSec       int               `json:"expireSec"`
		Metadata        map[string]string `json:"metadata"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	o, params, err := h.svc.Create(c.Request.Context(), CreateInput{
		BizType: f.BizType, BizNo: f.BizNo, SubjectType: f.SubjectType, SubjectID: f.SubjectID,
		Subject: f.Subject, AmountMinor: f.AmountMinor, AmountOrigMinor: f.AmountOrigMinor,
		OrigCurrency: f.OrigCurrency, FxRateMicro: f.FxRateMicro, Currency: f.Currency,
		ChannelCode: f.ChannelCode, Method: f.Method, Scene: f.Scene,
		PayerID: f.PayerID, PayerOpenID: f.PayerOpenID, OperatorID: f.OperatorID,
		ReturnURL: f.ReturnURL, ExpireSec: f.ExpireSec, Metadata: f.Metadata,
	})
	if err != nil {
		fail(c, err)
		return
	}
	respond(c, orderView(o, params), nil)
}

// orderQueryFrom 把列表/异步导出任务共用的查询参数收拢成 OrderQuery。
func orderQueryFrom(c *gin.Context) OrderQuery {
	sortField, desc := response.ParseSort(c)
	return OrderQuery{
		Keyword:     c.Query("keyword"),
		Status:      response.ParseList(c.Query("status"), response.MaxFilterValues),
		Channel:     response.ParseList(c.Query("channelCode"), response.MaxFilterValues),
		SubjectID:   c.Query("subjectId"),
		BizType:     response.ParseList(c.Query("bizType"), response.MaxFilterValues),
		Scene:       response.ParseList(c.Query("scene"), response.MaxFilterValues),
		FailReason:  response.ParseList(c.Query("failReason"), response.MaxFilterValues),
		CreatedFrom: c.Query("createdFrom"), CreatedTo: c.Query("createdTo"),
		Sort: sortField, Desc: desc,
	}
}

// GET /plugins/pay/orders —— 管理端分页列表（契约外附加，前端列表用）。
func (h *handler) listOrders(c *gin.Context) {
	page, size := response.ParsePage(c)
	q := orderQueryFrom(c)
	q.Page, q.PageSize = page, size
	rows, total, err := h.svc.ListOrders(c.Request.Context(), q)
	if err != nil {
		fail(c, err)
		return
	}
	out := make([]OrderView, len(rows))
	for i := range rows {
		out[i] = orderView(&rows[i], nil)
	}
	response.Page(c, out, total, page, size)
}

// GET /plugins/pay/orders/by-biz —— 契约 getPayOrderByBiz（收款侧主查询入口）。
func (h *handler) orderByBiz(c *gin.Context) {
	o, err := h.svc.QueryByBiz(c.Request.Context(), c.Query("bizType"), c.Query("bizNo"))
	if err != nil {
		fail(c, err)
		return
	}
	respond(c, orderView(o, nil), nil)
}

// GET /plugins/pay/orders/:no —— 契约 getPayOrder。
func (h *handler) getOrder(c *gin.Context) {
	o, err := h.svc.QueryByNo(c.Request.Context(), c.Param("no"))
	if err != nil {
		fail(c, err)
		return
	}
	respond(c, orderView(o, nil), nil)
}

// POST /plugins/pay/orders/:no/close —— 契约 closePayOrder。
func (h *handler) closeOrder(c *gin.Context) {
	o, err := h.svc.Close(c.Request.Context(), c.Param("no"))
	respond(c, orderView(o, nil), err)
}

// POST /plugins/pay/orders/:no/sync —— 契约 syncPayOrder（pending 的补查兜底）。
func (h *handler) syncOrder(c *gin.Context) {
	o, err := h.svc.QueryByNo(c.Request.Context(), c.Param("no"))
	if err != nil {
		fail(c, err)
		return
	}
	respond(c, orderView(o, nil), nil)
}

// ---- refunds ----

// POST /plugins/pay/refunds —— 契约 createRefund。
func (h *handler) createRefund(c *gin.Context) {
	var f struct {
		PaymentNo   string `json:"paymentNo"`
		BizType     string `json:"bizType"`
		BizNo       string `json:"bizNo"`
		AmountMinor int64  `json:"amountMinor"`
		Reason      string `json:"reason"`
		OperatorID  string `json:"operatorId"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	// 契约要求 bizType/bizNo 必填；管理端手动退款给一个稳定可辨识的缺省键。
	bizType, bizNo := strings.TrimSpace(f.BizType), strings.TrimSpace(f.BizNo)
	if bizType == "" {
		bizType = "manual"
	}
	if bizNo == "" {
		bizNo = "manual-" + randomToken(6)
	}
	r, err := h.svc.CreateRefund(c.Request.Context(), RefundInput{
		PaymentNo: f.PaymentNo, BizType: bizType, BizNo: bizNo,
		AmountMinor: f.AmountMinor, Reason: f.Reason, OperatorID: f.OperatorID,
	})
	if r != nil {
		respond(c, refundView(r), err)
		return
	}
	fail(c, err)
}

// GET /plugins/pay/refunds —— 管理端分页列表（契约外附加）。
func (h *handler) listRefunds(c *gin.Context) {
	page, size := response.ParsePage(c)
	sortField, desc := response.ParseSort(c)
	rows, total, err := h.svc.ListRefunds(c.Request.Context(), RefundQuery{
		Status: c.Query("status"), Keyword: c.Query("keyword"), Sort: sortField, Desc: desc, Page: page, PageSize: size,
	})
	if err != nil {
		fail(c, err)
		return
	}
	out := make([]RefundView, len(rows))
	for i := range rows {
		out[i] = refundView(&rows[i])
	}
	response.Page(c, out, total, page, size)
}

// GET /plugins/pay/refunds/:no —— 契约 getRefund。
func (h *handler) getRefund(c *gin.Context) {
	var r Refund
	err := h.svc.db.WithContext(c.Request.Context()).Where("refund_no = ?", c.Param("no")).Take(&r).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			fail(c, response.NotFound(errNotFound))
			return
		}
		fail(c, err)
		return
	}
	respond(c, refundView(&r), nil)
}

// ---- authorizations ----

// POST /plugins/pay/authorizations —— 契约 createAuthorization。
func (h *handler) createAuth(c *gin.Context) {
	var f struct {
		BizType     string `json:"bizType"`
		BizNo       string `json:"bizNo"`
		SubjectID   string `json:"subjectId"`
		ChannelCode string `json:"channelCode"`
		Method      string `json:"method"`
		AmountMinor int64  `json:"amountMinor"`
		Currency    string `json:"currency"`
		PayerID     string `json:"payerId"`
		CardLast4   string `json:"cardLast4"`
		ValidDays   int    `json:"validDays"`
		Remark      string `json:"remark"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	a, err := h.svc.CreateAuth(c.Request.Context(), CreateAuthInput{
		BizType: f.BizType, BizNo: f.BizNo, SubjectID: f.SubjectID, ChannelCode: f.ChannelCode,
		Method: f.Method, AmountMinor: f.AmountMinor, Currency: f.Currency,
		// 渠道侧买家标识：支付宝资金授权必须有它，缺失时渠道会明确拒绝（不伪造冻结）。
		PayerID: f.PayerID, CardLast4: f.CardLast4, ValidDays: f.ValidDays, Remark: f.Remark,
	})
	if a != nil {
		respond(c, authView(a), err)
		return
	}
	fail(c, err)
}

// POST /plugins/pay/authorizations/:no/capture —— 契约 captureAuthorization。
func (h *handler) captureAuth(c *gin.Context) {
	var f struct {
		AmountMinor int64  `json:"amountMinor"`
		BizType     string `json:"bizType"`
		BizNo       string `json:"bizNo"`
		OperatorID  string `json:"operatorId"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	a, err := h.svc.CaptureAuth(c.Request.Context(), c.Param("no"), CaptureAuthInput{
		AmountMinor: f.AmountMinor, BizType: f.BizType, BizNo: f.BizNo, OperatorID: f.OperatorID,
	})
	respond(c, authView(a), err)
}

// POST /plugins/pay/authorizations/:no/void —— 契约 voidAuthorization。
func (h *handler) voidAuth(c *gin.Context) {
	a, err := h.svc.VoidAuth(c.Request.Context(), c.Param("no"))
	respond(c, authView(a), err)
}

// GET /plugins/pay/authorizations/:no —— 管理端查询（契约外附加）。
func (h *handler) getAuth(c *gin.Context) {
	a, err := h.svc.QueryAuth(c.Request.Context(), c.Param("no"))
	respond(c, authView(a), err)
}

// GET /plugins/pay/authorizations —— 管理端分页列表（契约外附加）。
func (h *handler) listAuths(c *gin.Context) {
	page, size := response.ParsePage(c)
	sortField, desc := response.ParseSort(c)
	rows, total, err := h.svc.ListAuths(c.Request.Context(), c.Query("status"), c.Query("keyword"), sortField, desc, page, size)
	if err != nil {
		fail(c, err)
		return
	}
	out := make([]AuthView, len(rows))
	for i := range rows {
		out[i] = authView(&rows[i])
	}
	response.Page(c, out, total, page, size)
}

// ---- channels ----

// GET /plugins/pay/channels —— 契约 listChannels。
func (h *handler) listChannels(c *gin.Context) {
	rows, err := h.svc.ListChannels(c.Request.Context(), c.Query("subjectId"), c.Query("enabled") == "true")
	if err != nil {
		fail(c, err)
		return
	}
	out := make([]*ChannelView, len(rows))
	for i := range rows {
		out[i] = channelToView(&rows[i])
	}
	response.OK(c, out)
}

// POST /plugins/pay/channels —— 契约 upsertChannel（按 code 新建或更新；凭据不回显）。
func (h *handler) upsertChannel(c *gin.Context) {
	var f ChannelForm
	if !response.BindJSON(c, &f) {
		return
	}
	ch, err := h.svc.UpsertChannel(c.Request.Context(), SaveChannelInput{
		Code: f.Code, Name: f.Name, Provider: f.Provider, Method: f.Method, Scene: f.Scene,
		SubjectID: f.SubjectID, FeeRateBp: f.FeeRateBp, NotifyURL: f.NotifyURL,
		Enabled: f.Enabled, Sort: f.Sort, Config: f.Config,
	})
	respond(c, channelToView(ch), err)
}

// DELETE /plugins/pay/channels/:id —— 管理端删除（契约外附加）。
func (h *handler) deleteChannel(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	respond(c, nil, h.svc.DeleteChannel(c.Request.Context(), idgen.ID(id)))
}

// DELETE /plugins/pay/channels?ids=1,2,3 —— 管理端批量删除（契约外附加）。
// 权限码复用单条删除的 pay:channel；ids 缺失或任一项非法由 ParseIDsQuery 直接 400，
// 绝不退化成「不带 ids 就删掉全部渠道」。回执 deleted 是实删条数（越权/不存在的不计入）。
func (h *handler) deleteChannelsBatch(c *gin.Context) {
	ids, err := response.ParseIDsQuery(c)
	if err != nil {
		fail(c, err)
		return
	}
	n, err := h.svc.DeleteChannels(c.Request.Context(), ids)
	if err != nil {
		fail(c, err)
		return
	}
	response.OK(c, gin.H{"deleted": n})
}

// GET /plugins/pay/providers —— 已注册渠道类型与凭据字段（前端建渠道表单用，契约外附加）。
func (h *handler) providers(c *gin.Context) {
	response.OK(c, ProviderInfos())
}

// ---- callbacks ----

// GET /plugins/pay/callbacks —— 契约 listCallbacks（回调审计）。
// 关键词参数名是 keyword：前端筛选框一直发的就是这个名字，此前读 paymentNo
// 导致搜索完全失效；orderDateRange 的两个日期参数与支付单列表同名。
func (h *handler) listCallbacks(c *gin.Context) {
	page, size := response.ParsePage(c)
	sortField, desc := response.ParseSort(c)
	q := CallbackQuery{
		Channel: c.Query("channelCode"), Keyword: c.Query("keyword"),
		CreatedFrom: c.Query("createdFrom"), CreatedTo: c.Query("createdTo"),
		Sort: sortField, Desc: desc,
		Page: page, PageSize: size,
	}
	if v, err := strconv.ParseBool(c.Query("ok")); err == nil {
		q.OK = &v
	}
	rows, total, err := h.svc.ListCallbacks(c.Request.Context(), q)
	if err != nil {
		fail(c, err)
		return
	}
	out := make([]CallbackView, len(rows))
	for i := range rows {
		out[i] = callbackView(&rows[i])
	}
	response.Page(c, out, total, page, size)
}

// POST /plugins/pay/callbacks/:id/replay —— 人工重放一条已验签回调（pay:edit + 操作日志）。
func (h *handler) replayCallback(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	v, err := h.svc.ReplayCallback(c.Request.Context(), idgen.ID(id))
	respond(c, v, err)
}

// ---- reconcile ----

// GET /plugins/pay/reconcile/tasks —— 契约 listReconcileTasks。
func (h *handler) listReconcileTasks(c *gin.Context) {
	rows, err := h.svc.ListReconcileTasks(c.Request.Context(), c.Query("billDate"), c.Query("channelCode"), c.Query("status"))
	respond(c, rows, err)
}

// GET /plugins/pay/reconcile/tasks/:id/bill —— 下载该任务归档的渠道账单 CSV（source=channel 才有）。
func (h *handler) downloadReconcileBill(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	body, err := h.svc.ReconcileBillBody(c.Request.Context(), id)
	if err != nil {
		fail(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="reconcile-bill-`+c.Param("id")+`.csv"`)
	c.Data(http.StatusOK, "text/csv; charset=utf-8", []byte(body))
}

// POST /plugins/pay/reconcile/tasks —— 契约 runReconcileTask。
// source 缺省 manual（渠道金额由入参提供，保持向后兼容）；source=channel 时改走
// BillProvider 下载渠道账单，此时 channelAmounts 一律忽略——渠道账单是资金事实的来源，
// 不接受调用方在旁边补一份「渠道金额」。
func (h *handler) runReconcileTask(c *gin.Context) {
	var f struct {
		ChannelCode    string `json:"channelCode"`
		BillDate       string `json:"billDate"`
		SubjectID      string `json:"subjectId"`
		Source         string `json:"source"`
		ChannelAmounts []struct {
			PaymentNo   string `json:"paymentNo"`
			AmountMinor int64  `json:"amountMinor"`
		} `json:"channelAmounts"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	ctx := c.Request.Context()
	if strings.EqualFold(strings.TrimSpace(f.Source), ReconcileSourceChannel) {
		task, err := h.svc.RunChannelReconcileTask(ctx, f.ChannelCode, f.BillDate, f.SubjectID)
		respond(c, task, err)
		return
	}
	entries := make([]ChannelAmountEntry, len(f.ChannelAmounts))
	for i, e := range f.ChannelAmounts {
		entries[i] = ChannelAmountEntry{PaymentNo: e.PaymentNo, AmountMinor: e.AmountMinor}
	}
	task, err := h.svc.RunReconcileTask(ctx, f.ChannelCode, f.BillDate, f.SubjectID, entries)
	respond(c, task, err)
}

// GET /plugins/pay/reconcile/tasks/:id/diffs —— 任务差异明细（契约外附加）。
func (h *handler) listReconcileDiffs(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	rows, err := h.svc.ListReconcileDiffs(c.Request.Context(), id)
	respond(c, rows, err)
}

// POST /plugins/pay/reconcile/diffs/:id/resolve —— 契约 resolveReconcileDiff。
func (h *handler) resolveReconcileDiff(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	var f struct {
		Action string `json:"action"`
		Note   string `json:"note"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	diff, err := h.svc.ResolveDiff(c.Request.Context(), id, ResolveDiffInput{Action: f.Action, Note: f.Note, By: operatorOf(c)})
	respond(c, diff, err)
}

// ---- settlement ----

// GET /plugins/pay/commission-rules —— 契约 listCommissionRules。
func (h *handler) listCommissionRules(c *gin.Context) {
	rows, err := h.svc.ListCommissionRules(c.Request.Context())
	respond(c, rows, err)
}

// POST /plugins/pay/commission-rules —— 契约 upsertCommissionRule。
func (h *handler) upsertCommissionRule(c *gin.Context) {
	var f CommissionRule
	if !response.BindJSON(c, &f) {
		return
	}
	rule, err := h.svc.UpsertCommissionRule(c.Request.Context(), f)
	respond(c, rule, err)
}

// GET /plugins/pay/settlements —— 契约 listSettlements。
func (h *handler) listSettlements(c *gin.Context) {
	rows, err := h.svc.ListSettlements(c.Request.Context(), c.Query("subjectId"), c.Query("status"))
	respond(c, rows, err)
}

// POST /plugins/pay/settlements/generate —— 账期结算生成（契约外附加；list 的数据来源）。
func (h *handler) generateSettlement(c *gin.Context) {
	var f struct {
		SubjectID   string `json:"subjectId"`
		PeriodStart string `json:"periodStart"`
		PeriodEnd   string `json:"periodEnd"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	rows, err := h.svc.GenerateSettlement(c.Request.Context(), f.SubjectID, f.PeriodStart, f.PeriodEnd)
	respond(c, rows, err)
}

// POST /plugins/pay/settlements/:id/confirm —— 结算确认（契约外附加；打款前置）。
func (h *handler) confirmSettlement(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	st, err := h.svc.ConfirmSettlement(c.Request.Context(), id)
	respond(c, st, err)
}

// POST /plugins/pay/payouts —— 契约 createPayoutBatch。
func (h *handler) createPayout(c *gin.Context) {
	var f struct {
		SettlementIDs int64List `json:"settlementIds"`
		Method        string    `json:"method"`
		Note          string    `json:"note"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	batch, err := h.svc.CreatePayout(c.Request.Context(), CreatePayoutInput{
		SettlementIDs: []int64(f.SettlementIDs), Method: f.Method, Note: f.Note,
	})
	respond(c, batch, err)
}

// GET /plugins/pay/payouts —— 批次列表（契约外附加）。
func (h *handler) listPayouts(c *gin.Context) {
	rows, err := h.svc.ListPayouts(c.Request.Context(), c.Query("status"))
	respond(c, rows, err)
}

// POST /plugins/pay/payouts/:id/mark-paid —— 人工回执（契约外附加）。
func (h *handler) markPayoutPaid(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	var f struct {
		ReceiptNo string `json:"receiptNo"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	batch, err := h.svc.MarkPayoutPaid(c.Request.Context(), id, f.ReceiptNo)
	respond(c, batch, err)
}

// POST /plugins/pay/payouts/:id/pay —— 契约 payPayoutBatch：走渠道代付。
// 请求体只给渠道，金额/币种/收款方一律取自批次与结算单（铁律①：不接受客户端金额）。
// 渠道不支持代付时报 PAY_CAPABILITY_UNSUPPORTED，人工回执路径（mark-paid）保持可用。
func (h *handler) payPayout(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	var f struct {
		ChannelCode string `json:"channelCode"`
	}
	if !response.BindJSON(c, &f) {
		return
	}
	batch, err := h.svc.PayPayoutViaChannel(c.Request.Context(), id, f.ChannelCode)
	respond(c, batch, err)
}

// GET /plugins/pay/payouts/:id/items —— 批次内逐笔代付结论。
// 一笔失败不影响其余笔，所以「批次 partial」必须能下钻到是哪几笔失败、为什么失败。
func (h *handler) listPayoutItems(c *gin.Context) {
	id, ok := idParam(c, "id")
	if !ok {
		return
	}
	rows, err := h.svc.ListPayoutItems(c.Request.Context(), id)
	respond(c, rows, err)
}

// ---- public ----

// POST /plugins/pay/notify/:channelCode —— 契约 handleChannelNotify。
// 匿名、必验签、成败都落审计、重复回调不重复发事件。成功应答按渠道要求回
// （支付宝/易支付必须纯文本 success，微信要 JSON）；失败仍回错误响应，让渠道自己重试。
func (h *handler) notify(c *gin.Context) {
	code := c.Param("channelCode")
	body, err := c.GetRawData()
	if err != nil {
		fail(c, response.BadRequest("error.bad_request"))
		return
	}
	headers := map[string]string{}
	for k := range c.Request.Header {
		headers[strings.ToLower(k)] = c.Request.Header.Get(k)
	}
	o, err := h.svc.HandleCallback(c.Request.Context(), CallbackInput{
		Channel: code, Body: body, Headers: headers,
	})
	if err != nil {
		fail(c, err)
		return
	}
	// 答错格式等于告诉渠道「没收到」：支付宝会重试 24 小时，微信会判失败。
	if ct, ack, ok := h.svc.CallbackAck(c.Request.Context(), code); ok {
		c.Data(http.StatusOK, ct, []byte(ack))
		return
	}
	if o == nil {
		response.OK(c, gin.H{"result": "refund_receipt"})
		return
	}
	response.OK(c, gin.H{"paymentNo": o.PaymentNo, "status": o.Status})
}

// GET /plugins/pay/public/channels —— 平台级站点（官网商品页）公开的启用渠道清单：
// 只回 code/名称/提供方/能力矩阵，绝不回凭据。站点据此渲染购买渠道选择，并在下单时
// 用相同的渠道码调 pay.Create。幂等铁律不受影响：金额仍由业务侧服务端计算。
func (h *handler) publicChannels(c *gin.Context) {
	response.OK(c, h.svc.EnabledChannelsGlobal(c.Request.Context()))
}

// operatorOf 取当前登录者标识（审计字段；匿名上下文为空）。
func operatorOf(c *gin.Context) string {
	if v := c.GetString("operatorId"); v != "" {
		return v
	}
	return c.GetString("username")
}
