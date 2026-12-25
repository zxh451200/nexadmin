package response_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"nexadmin/core/config"
	"nexadmin/core/i18n"
	"nexadmin/core/response"
)

func init() { gin.SetMode(gin.TestMode) }

func newCtx(lang string) (*gin.Context, *httptest.ResponseRecorder) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	req := httptest.NewRequest("GET", "/", nil)
	c.Request = req.WithContext(i18n.WithLang(context.Background(), lang))
	return c, w
}

func setupBundle(t *testing.T) {
	t.Helper()
	b, err := i18n.New([]config.Language{{Code: "zh-CN"}, {Code: "en-US"}}, "zh-CN", "")
	if err != nil {
		t.Fatalf("i18n.New: %v", err)
	}
	i18n.SetDefault(b)
}

func decode(t *testing.T, w *httptest.ResponseRecorder) response.Body {
	t.Helper()
	var body response.Body
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("响应不是合法 JSON: %v (%s)", err, w.Body.String())
	}
	return body
}

// Fail 按请求语言渲染 key，并递归渲染嵌套的 DetailError 参数。
func TestFailLocalizesNestedDetail(t *testing.T) {
	setupBundle(t)
	c, w := newCtx("en-US")
	response.Fail(c, response.BadRequest("role.scope_rule_invalid", i18n.NewDetail("datascope.err_rparen_missing")))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", w.Code)
	}
	body := decode(t, w)
	if body.Code != http.StatusBadRequest {
		t.Fatalf("code = %d", body.Code)
	}
	want := "Invalid row-level rule expression: missing closing parenthesis"
	if body.Message != want {
		t.Fatalf("message = %q, want %q", body.Message, want)
	}
	if !c.IsAborted() {
		t.Fatal("Fail 应中止后续 handler")
	}
}

func TestFailWithMsgOverrides(t *testing.T) {
	setupBundle(t)
	c, w := newCtx("en-US")
	response.Fail(c, response.NotFound("error.not_found").WithMsg("custom text"))
	body := decode(t, w)
	if w.Code != http.StatusNotFound || body.Message != "custom text" {
		t.Fatalf("WithMsg 未生效: %d %q", w.Code, body.Message)
	}
}

// 普通 error 一律 500，细节只进日志，不泄漏给调用方。
func TestFailHidesUnknownErrorDetail(t *testing.T) {
	setupBundle(t)
	c, w := newCtx("en-US")
	response.Fail(c, errors.New("db password is hunter2"))
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d", w.Code)
	}
	body := decode(t, w)
	if strings.Contains(body.Message, "hunter2") {
		t.Fatalf("内部错误细节泄漏: %q", body.Message)
	}
	if len(c.Errors) == 0 {
		t.Fatal("内部错误应记入 c.Errors 供日志使用")
	}
}

func TestLockedSetsRetryAfter(t *testing.T) {
	setupBundle(t)
	c, w := newCtx("zh-CN")
	response.Fail(c, response.Locked(42))
	if w.Code != 423 {
		t.Fatalf("status = %d, want 423", w.Code)
	}
	if got := w.Header().Get("Retry-After"); got != "42" {
		t.Fatalf("Retry-After = %q", got)
	}
	if body := decode(t, w); !strings.Contains(body.Message, "42") {
		t.Fatalf("锁定文案应带剩余秒数: %q", body.Message)
	}
}

func TestNotInitializedReason(t *testing.T) {
	setupBundle(t)
	c, w := newCtx("en-US")
	response.Fail(c, response.NotInitialized())
	body := decode(t, w)
	if w.Code != http.StatusServiceUnavailable || body.Reason != "NOT_INITIALIZED" {
		t.Fatalf("响应不符: %d %+v", w.Code, body)
	}
}

func TestParsePageBounds(t *testing.T) {
	cases := []struct {
		query      string
		page, size int
	}{
		{"", 1, 10},
		{"page=0&pageSize=0", 1, 10},
		{"page=-3&pageSize=9999", 1, 200},
		{"page=5&pageSize=20", 5, 20},
	}
	for _, cs := range cases {
		c, _ := newCtx("zh-CN")
		c.Request = httptest.NewRequest("GET", "/?"+cs.query, nil)
		page, size := response.ParsePage(c)
		if page != cs.page || size != cs.size {
			t.Errorf("ParsePage(%q) = %d,%d want %d,%d", cs.query, page, size, cs.page, cs.size)
		}
	}
}
