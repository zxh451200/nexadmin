package middleware

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"go.uber.org/zap"
	"go.uber.org/zap/zaptest/observer"

	"nexadmin/core/cache"
)

type brokenCache struct{ err error }

func (b brokenCache) Get(context.Context, string) (string, error)              { return "", b.err }
func (b brokenCache) Set(context.Context, string, string, time.Duration) error { return b.err }
func (b brokenCache) Del(context.Context, ...string) error                     { return b.err }
func (b brokenCache) Exists(context.Context, string) (bool, error)             { return false, b.err }
func (b brokenCache) Close() error                                             { return nil }

var _ cache.Cache = brokenCache{}

func TestLimiterDegradedLogMatchesPolicy(t *testing.T) {
	boom := errors.New("cache down")
	for _, failClosed := range []bool{false, true} {
		obs, logs := observer.New(zap.WarnLevel)
		lim := NewLimiter(brokenCache{err: boom}, zap.New(obs), "scope", 5, time.Minute)
		lim.failClosed = failClosed

		allowed, _, degraded := lim.HitDegrade(context.Background(), "k")
		if !degraded {
			t.Fatalf("failClosed=%v 应报告降级", failClosed)
		}
		if allowed != !failClosed {
			t.Errorf("failClosed=%v 放行=%v，不符合预期", failClosed, allowed)
		}
		entries := logs.TakeAll()
		if len(entries) != 1 {
			t.Fatalf("failClosed=%v 应记一条告警，得到 %d", failClosed, len(entries))
		}
		msg := entries[0].Message
		want := "failing open"
		if failClosed {
			want = "failing closed"
		}
		if !strings.Contains(msg, want) {
			t.Errorf("failClosed=%v 日志文案应包含 %q，得到 %q", failClosed, want, msg)
		}
		fields := entries[0].ContextMap()
		if fields["scope"] != "scope" || fields["failClosed"] != failClosed {
			t.Errorf("failClosed=%v 日志字段不对: %v", failClosed, fields)
		}
	}
}
