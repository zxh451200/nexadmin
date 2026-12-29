package auth

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"nexadmin/core/cache"
	"nexadmin/core/config"
	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

type refreshTestProvider struct {
	user User
	err  error
}

func (p *refreshTestProvider) Login(context.Context, LoginRequest) (*User, error) {
	return &p.user, nil
}
func (p *refreshTestProvider) Profile(context.Context, idgen.ID) (*User, error) {
	if p.err != nil {
		return nil, p.err
	}
	u := p.user
	return &u, nil
}

func newRefreshTestService(t *testing.T, singleSession bool) (*Service, cache.Cache, *refreshTestProvider) {
	t.Helper()
	c, err := cache.New(config.Cache{Driver: "memory"})
	if err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{}
	cfg.Auth.JWTSecret = strings.Repeat("k", 32)
	cfg.Auth.AccessTTL = time.Hour
	cfg.Auth.RefreshTTL = 24 * time.Hour
	cfg.Auth.SingleSession = singleSession
	svc, err := NewService(cfg, c)
	if err != nil {
		t.Fatal(err)
	}
	p := &refreshTestProvider{user: User{ID: idgen.ID(5), TenantID: 1, Username: "alice", Super: true}}
	svc.SetProvider(p)
	return svc, c, p
}

// 正常轮换后的 old refresh 再过一次：必须吊销后继 access + refresh，而不是因为旧 refresh
// 已在吊销表里就直接返回 401（那样继承的会话仍可继续使用）。
func TestRefreshReuseRevokesRotatedPair(t *testing.T) {
	svc, _, _ := newRefreshTestService(t, false)
	ctx := context.Background()
	u := &User{ID: idgen.ID(5), TenantID: 1, Username: "alice", Super: true}
	first, err := svc.issuePair(ctx, u, "", 0, "")
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.Refresh(ctx, first.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	third, err := svc.Refresh(ctx, second.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Refresh(ctx, first.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("复用旧 refresh 应返回 ErrInvalidToken，得到 %v", err)
	}
	if _, err := svc.ParseAccess(ctx, third.AccessToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("复用旧 refresh 后后继 access 应失效，得到 %v", err)
	}
	if _, err := svc.Refresh(ctx, third.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("复用旧 refresh 后后继 refresh 应失效，得到 %v", err)
	}
	if _, err := svc.Refresh(ctx, second.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("复用旧 refresh 应沿轮换链吊销中间 refresh，得到 %v", err)
	}
}

// 单会话模式同样依赖轮换复用检测：租约里已经没有旧 refresh，直接先查单会话会漏掉后继吊销。
func TestRefreshReuseSingleSessionRevokesSuccessor(t *testing.T) {
	svc, _, _ := newRefreshTestService(t, true)
	ctx := context.Background()
	u := &User{ID: idgen.ID(5), TenantID: 1, Username: "alice", Super: true}
	first, err := svc.issuePair(ctx, u, "", 0, "")
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.Refresh(ctx, first.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Refresh(ctx, first.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("单会话复用旧 refresh 应返回 ErrInvalidToken，得到 %v", err)
	}
	if _, err := svc.ParseAccess(ctx, second.AccessToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("单会话复用旧 refresh 后后继 access 应失效，得到 %v", err)
	}
	if _, err := svc.Refresh(ctx, second.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("单会话复用旧 refresh 后后继 refresh 应失效，得到 %v", err)
	}
}

// 兼容旧版本只写裸 refresh JTI 的轮换标记。
func TestDecodeRotatedStateCompatibility(t *testing.T) {
	if a, r := decodeRotatedState("legacy-refresh-jti"); a != "" || r != "legacy-refresh-jti" {
		t.Fatalf("legacy rotated state = %q, %q", a, r)
	}
	if a, r := decodeRotatedState(encodeRotatedState("a1", "r1")); a != "a1" || r != "r1" {
		t.Fatalf("encoded rotated state = %q, %q", a, r)
	}
}

func TestWSTicketBindsSessionAndHonorsRevocation(t *testing.T) {
	svc, _, provider := newRefreshTestService(t, false)
	ctx := context.Background()
	u := &User{ID: idgen.ID(5), TenantID: 1, Username: "alice", Super: true}
	pair, err := svc.issuePair(ctx, u, "", 0, "saml:9:alice")
	if err != nil {
		t.Fatal(err)
	}
	access, err := svc.ParseAccess(ctx, pair.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	ticket1, _, err := svc.IssueWSTicket(ctx, access)
	if err != nil {
		t.Fatal(err)
	}
	ticket2, _, err := svc.IssueWSTicket(ctx, access)
	if err != nil {
		t.Fatal(err)
	}

	redeemed, err := svc.RedeemWSTicket(ctx, ticket1)
	if err != nil {
		t.Fatal(err)
	}
	if redeemed.ID != access.ID || redeemed.RID != access.RID || redeemed.SessionStart != access.SessionStart ||
		redeemed.SessionBinding != "saml:9:alice" {
		t.Fatalf("票据兑换后丢失会话绑定: %+v vs %+v", redeemed, access)
	}
	if _, err := svc.ValidateSession(ctx, redeemed); err != nil {
		t.Fatalf("有效票据的会话校验不应失败: %v", err)
	}

	// 登出吊销 access 后，未消费的旧票建连失败，已兑换的票据心跳校验也失败。
	if err := svc.RevokeSession(ctx, access); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateSession(ctx, redeemed); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("登出后已兑换票据应失效，得到 %v", err)
	}
	stale, err := svc.RedeemWSTicket(ctx, ticket2)
	if err != nil {
		t.Fatalf("票据本身仍可兑换，应由 ValidateSession 拒绝: %v", err)
	}
	if _, err := svc.ValidateSession(ctx, stale); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("登出后未消费票据应失效，得到 %v", err)
	}

	// 安全版本递增（改密/停用用户）后，新票据也随之失效。
	pair2, err := svc.issuePair(ctx, u, "", 0, "")
	if err != nil {
		t.Fatal(err)
	}
	access2, err := svc.ParseAccess(ctx, pair2.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	ticket3, _, err := svc.IssueWSTicket(ctx, access2)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.InvalidateUser(ctx, u.TenantID, u.ID); err != nil {
		t.Fatal(err)
	}
	redeemed3, err := svc.RedeemWSTicket(ctx, ticket3)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateSession(ctx, redeemed3); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("安全版本变化后票据应失效，得到 %v", err)
	}

	// Profile 拒绝（用户被停用/删除）时 ValidateSession 保留其 401 业务错误。
	provider.err = response.Unauthorized("error.unauthorized")
	pair3, err := svc.issuePair(ctx, u, "", 0, "")
	if err != nil {
		t.Fatal(err)
	}
	access3, err := svc.ParseAccess(ctx, pair3.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	ticket4, _, err := svc.IssueWSTicket(ctx, access3)
	if err != nil {
		t.Fatal(err)
	}
	redeemed4, err := svc.RedeemWSTicket(ctx, ticket4)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateSession(ctx, redeemed4); err == nil {
		t.Fatal("用户被拒绝后票据校验应失败")
	}
}
