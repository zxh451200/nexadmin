package event

import (
	"context"
	"sync"
	"testing"
	"time"
)

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(2 * time.Millisecond)
	}
	t.Fatal("等待事件超时")
}

func TestBusPublishAndUnsubscribe(t *testing.T) {
	b := NewBus(8)
	defer b.Close()
	var mu sync.Mutex
	var names []string
	unsub := b.Subscribe(SubscriberFunc(func(e Event) {
		mu.Lock()
		names = append(names, e.Name)
		mu.Unlock()
	}))

	b.Publish(context.Background(), "user.created", nil)
	waitFor(t, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(names) == 1
	})

	unsub()
	unsub() // 取消函数幂等
	b.Publish(context.Background(), "user.deleted", nil)
	time.Sleep(20 * time.Millisecond)

	mu.Lock()
	defer mu.Unlock()
	if len(names) != 1 || names[0] != "user.created" {
		t.Fatalf("取消订阅后不应再收到事件: %v", names)
	}
}

func TestBusSubscriberPanicDoesNotStopOthers(t *testing.T) {
	b := NewBus(8)
	defer b.Close()
	got := make(chan string, 1)
	b.Subscribe(SubscriberFunc(func(Event) { panic("boom") }))
	b.Subscribe(SubscriberFunc(func(e Event) { got <- e.Name }))

	b.Publish(context.Background(), "order.paid", nil)
	select {
	case name := <-got:
		if name != "order.paid" {
			t.Fatalf("收到的事件名 = %q", name)
		}
	case <-time.After(time.Second):
		t.Fatal("前一个订阅者 panic 不应影响其它订阅者")
	}
}
