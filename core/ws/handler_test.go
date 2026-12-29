package ws

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"nexadmin/core/auth"
	"nexadmin/core/cache"
	"nexadmin/core/config"
	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

type testWSProvider struct{ user auth.User }

func (p *testWSProvider) Login(context.Context, auth.LoginRequest) (*auth.User, error) {
	return &p.user, nil
}
func (p *testWSProvider) Profile(context.Context, idgen.ID) (*auth.User, error) {
	u := p.user
	return &u, nil
}

func newTestWSService(t *testing.T) *auth.Service {
	t.Helper()
	c, err := cache.New(config.Cache{Driver: "memory"})
	if err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{}
	cfg.Auth.JWTSecret = strings.Repeat("k", 32)
	cfg.Auth.AccessTTL = time.Hour
	cfg.Auth.RefreshTTL = 24 * time.Hour
	svc, err := auth.NewService(cfg, c)
	if err != nil {
		t.Fatal(err)
	}
	svc.SetProvider(&testWSProvider{user: auth.User{ID: idgen.ID(7), TenantID: 1, Username: "alice", Super: true}})
	return svc
}

func TestWSAuthErrorMapping(t *testing.T) {
	cases := []struct {
		name   string
		err    error
		status int
		key    string
	}{
		{"invalid token", auth.ErrInvalidToken, http.StatusUnauthorized, "error.unauthorized"},
		{"provider missing", auth.ErrNoProvider, http.StatusServiceUnavailable, "auth.provider_missing"},
		{"tenant forbidden", response.Forbidden("tenant.expired"), http.StatusForbidden, "tenant.expired"},
		{"cache failure", errors.New("cache down"), http.StatusServiceUnavailable, "error.unavailable"},
	}
	for _, tc := range cases {
		got := wsAuthError(tc.err)
		var re *response.Error
		if !errors.As(got, &re) {
			t.Fatalf("%s: 期望 *response.Error，得到 %T", tc.name, got)
		}
		if re.Status != tc.status || re.Key != tc.key {
			t.Errorf("%s: 得到 %d/%s，想要 %d/%s", tc.name, re.Status, re.Key, tc.status, tc.key)
		}
	}
}

// 登出后拿旧票握手应返回 401 而不是 500（旧实现因票据没带 access JTI，
// ValidateSession 直接返回裸 ErrInvalidToken，response.Fail 会把它当 500）。
func TestHandleRejectsRevokedTicketWithUnauthorized(t *testing.T) {
	gin.SetMode(gin.TestMode)
	svc := newTestWSService(t)
	ctx := context.Background()
	u := &auth.User{ID: idgen.ID(7), TenantID: 1, Username: "alice", Super: true}
	out, err := svc.FinishLogin(ctx, u, auth.LoginMeta{Method: "password"})
	if err != nil {
		t.Fatal(err)
	}
	access, err := svc.ParseAccess(ctx, out.Pair.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	ticket, _, err := svc.IssueWSTicket(ctx, access)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RevokeSession(ctx, access); err != nil {
		t.Fatal(err)
	}

	h := NewHandler(NewHub(4), svc)
	r := gin.New()
	r.GET("/ws", h.Handle)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/ws?ticket="+ticket, nil)
	r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("登出后握手应返回 401，得到 %d: %s", w.Code, w.Body.String())
	}
}
