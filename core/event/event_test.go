package event

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"nexadmin/pkg/idgen"
)

func TestScrubRemovesSensitiveKeysAndKeepsBigInts(t *testing.T) {
	payload := map[string]any{
		"id":           idgen.ID(1234567890123456789),
		"name":         "张三",
		"password":     "p@ss",
		"PasswordHash": "abc",
		"api_key":      "k-123",
		"nested": map[string]any{
			"accessToken": "tok",
			"city":        "北京",
		},
		"list": []any{map[string]any{"privateKey": "key", "ok": true}},
	}
	raw, err := Scrub(payload)
	if err != nil {
		t.Fatal(err)
	}
	s := string(raw)
	for _, bad := range []string{"p@ss", "PasswordHash", "k-123", "accessToken", "privateKey"} {
		if strings.Contains(s, bad) {
			t.Fatalf("sensitive field %s leaked in %s", bad, s)
		}
	}
	// 雪花 ID 经 float64 会丢精度，Scrub 必须原样保留大整数。
	if !strings.Contains(s, "1234567890123456789") {
		t.Fatalf("big int lost precision: %s", s)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m["name"] != "张三" {
		t.Fatalf("normal fields missing: %v %s", err, s)
	}
}

func TestBusDeliversAndUnsubscribesIdempotently(t *testing.T) {
	b := NewBus(16)
	defer b.Close()

	gotA := make(chan Event, 4)
	unsubA := b.Subscribe(SubscriberFunc(func(e Event) { gotA <- e }))
	gotB := make(chan Event, 4)
	b.Subscribe(SubscriberFunc(func(e Event) { gotB <- e }))

	// ctx 里没有租户时，从载荷的 EventTenant 取（如异步任务事件）。
	b.Publish(context.Background(), "job.finished", JobData{TenantID: 42})
	ev := recvWithin(t, gotB)
	if ev.TenantID != 42 || ev.ID == "" || ev.Name != "job.finished" {
		t.Fatalf("unexpected event: %+v", ev)
	}
	recvWithin(t, gotA)

	// 取消两次不 panic，之后不再收到 A 的消息（B 收到即说明这条已分发完）。
	unsubA()
	unsubA()
	b.Publish(context.Background(), "job.finished", JobData{TenantID: 43})
	recvWithin(t, gotB)
	select {
	case e := <-gotA:
		t.Fatalf("unsubscribed subscriber still got %v", e)
	default:
	}
}

func recvWithin(t *testing.T, ch <-chan Event) Event {
	t.Helper()
	select {
	case e := <-ch:
		return e
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for event")
		return Event{}
	}
}

func TestBusFullQueueDropsWithoutBlocking(t *testing.T) {
	b := NewBus(1)
	defer b.Close()

	release := make(chan struct{})
	entered := make(chan struct{})
	b.Subscribe(SubscriberFunc(func(e Event) {
		if e.Name == "first" {
			close(entered)
			<-release
		}
	}))

	// 第一条被订阅者拿走并卡住，队列腾空后放第二条占满，第三条必然被丢弃。
	b.Publish(context.Background(), "first", nil)
	<-entered
	b.Publish(context.Background(), "second", nil)
	if b.Publish(context.Background(), "third", nil) {
		t.Fatal("publish on full queue must return false instead of blocking")
	}
	if b.Dropped() != 1 {
		t.Fatalf("Dropped() = %d, want 1", b.Dropped())
	}
	close(release)
}

func TestPanickingSubscriberDoesNotBreakOthers(t *testing.T) {
	b := NewBus(8)
	defer b.Close()

	b.Subscribe(SubscriberFunc(func(Event) { panic("boom") }))
	got := make(chan Event, 1)
	b.Subscribe(SubscriberFunc(func(e Event) { got <- e }))

	b.Publish(context.Background(), "after.panic", nil)
	if ev := recvWithin(t, got); ev.Name != "after.panic" {
		t.Fatalf("unexpected event: %+v", ev)
	}
}
