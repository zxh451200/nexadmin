package metrics

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// 验证 exportcenter 通过 SetQueueSource 登记的队列长度能从 /metrics 处理器真实输出。
func TestMetricsEndpointOutputsJobQueueLength(t *testing.T) {
	t.Cleanup(func() { SetQueueSource(nil) })
	SetQueueSource(func() map[string]int64 {
		return map[string]int64{"queued": 5, "running": 2}
	})

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/metrics", Handler(Options{}))

	req := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	req.RemoteAddr = "127.0.0.1:43210" // 默认只允许回环地址
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("/metrics 状态码 = %d, want 200; body=%s", w.Code, w.Body.String())
	}
	body := w.Body.String()
	for _, want := range []string{
		"# HELP nexadmin_job_queue_length Async jobs by state.",
		"# TYPE nexadmin_job_queue_length gauge",
		`nexadmin_job_queue_length{state="queued"} 5`,
		`nexadmin_job_queue_length{state="running"} 2`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("/metrics 缺少 %q\n完整输出:\n%s", want, body)
		}
	}
}

func TestSetQueueSourceNilRemovesMetric(t *testing.T) {
	t.Cleanup(func() { SetQueueSource(nil) })
	SetQueueSource(func() map[string]int64 { return map[string]int64{"queued": 1} })
	if !strings.Contains(string(Default.render()), `nexadmin_job_queue_length{state="queued"} 1`) {
		t.Fatal("登记队列来源后应输出指标")
	}
	SetQueueSource(nil)
	if strings.Contains(string(Default.render()), "nexadmin_job_queue_length") {
		t.Fatal("SetQueueSource(nil) 后不应再输出队列指标")
	}
}
