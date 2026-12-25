package i18neditor

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

// 内部错误要回 500 并中止，不能递归调用自己（曾因自调用导致栈溢出）。
func TestRespondInternalWrites500(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("GET", "/api/v1/plugins/i18n-editor/entries", nil)

	respondInternal(c, errors.New("db connection refused"))

	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", w.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("响应不是 JSON: %v (%s)", err, w.Body.String())
	}
	if code, ok := body["code"].(float64); !ok || int(code) != 500 {
		t.Fatalf("body.code = %v, want 500", body["code"])
	}
	if len(c.Errors) != 1 || c.Errors[0].Err.Error() != "db connection refused" {
		t.Fatalf("根因应记入 Gin 错误链供日志输出: %v", c.Errors)
	}
}
