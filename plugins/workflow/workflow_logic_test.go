package workflow

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"go.uber.org/zap"

	"github.com/nexadmin/flowlite/engine"
	"github.com/nexadmin/flowlite/runtime"
	"github.com/nexadmin/flowlite/store"

	"nexadmin/core"
	"nexadmin/core/event"
	"nexadmin/core/notify"
	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
)

type captureSender struct {
	msgs []notify.Msg
	err  error
}

func (s *captureSender) Send(_ context.Context, m notify.Msg) error {
	s.msgs = append(s.msgs, m)
	return s.err
}

func errorKey(t *testing.T, err error) string {
	t.Helper()
	if err == nil {
		t.Fatal("expected error, got nil")
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	return re.Key
}

func TestWorkflowEventHelpers(t *testing.T) {
	infos := CatalogInfos()
	if len(infos) != 3 {
		t.Fatalf("CatalogInfos len = %d", len(infos))
	}
	if infos[0].Name != EventStarted || infos[1].Name != EventTodo || infos[2].Name != EventCompleted {
		t.Fatalf("CatalogInfos names = %q, %q, %q", infos[0].Name, infos[1].Name, infos[2].Name)
	}
	for _, info := range infos {
		if strings.TrimSpace(info.Description) == "" {
			t.Errorf("catalog %q has empty description", info.Name)
		}
	}

	if got := titleOr(EventData{Title: "  报销单  ", DefKey: "expense"}); got != "报销单" {
		t.Errorf("titleOr(trim) = %q", got)
	}
	if got := titleOr(EventData{Title: "   ", DefKey: "expense"}); got != "expense" {
		t.Errorf("titleOr(fallback) = %q", got)
	}
	if got := titleOr(EventData{}); got != "" {
		t.Errorf("titleOr(empty) = %q", got)
	}
	if got := instIDOf(runtime.Event{}); got != "" {
		t.Errorf("instIDOf(nil) = %q", got)
	}
	if got := instIDOf(runtime.Event{Inst: &store.Instance{ID: "42"}}); got != "42" {
		t.Errorf("instIDOf(inst) = %q", got)
	}
}

func TestWorkflowTodoNotifierQueueAndSend(t *testing.T) {
	if n := newTodoNotifier(context.Background(), nil); n != nil {
		t.Fatal("newTodoNotifier(nil deps) should be nil")
	}
	if n := newTodoNotifier(context.Background(), &core.Deps{}); n != nil {
		t.Fatal("newTodoNotifier(no notify) should be nil")
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sender := &captureSender{}
	n := &todoNotifier{
		ctx: ctx, sender: sender, log: zap.NewNop(),
		queue: make(chan EventData, 2), seen: map[string]bool{},
	}

	n.forget(7)
	n.seen["7|8"] = true
	n.handle(event.Event{Name: EventCompleted, Data: EventData{InstID: 7}})
	if len(n.seen) != 0 {
		t.Fatalf("EventCompleted did not clear seen: %v", n.seen)
	}

	n.handle(event.Event{Name: EventTodo, Data: EventData{InstID: 7}})
	n.handle(event.Event{Name: EventTodo, Data: &EventData{InstID: 8}})
	n.handle(event.Event{Name: EventTodo, Data: (*EventData)(nil)})
	n.handle(event.Event{Name: EventTodo, Data: "wrong"})
	if len(n.queue) != 2 {
		t.Fatalf("queue len = %d, want 2", len(n.queue))
	}
	n.handle(event.Event{Name: EventTodo, Data: EventData{InstID: 9}})
	if len(n.queue) != 2 {
		t.Fatal("full queue should drop without blocking")
	}

	cancelled, stop := context.WithCancel(context.Background())
	stop()
	nc := &todoNotifier{ctx: cancelled, sender: sender, queue: make(chan EventData, 1)}
	nc.handle(event.Event{Name: EventTodo, Data: EventData{InstID: 1}})
	if len(nc.queue) != 0 {
		t.Fatal("cancelled notifier should ignore events")
	}

	// 实例结束后清账，新实例或重新流转可再次提醒；同一实例同一审批人只发一次。
	base := EventData{InstID: 5, DefKey: "expense", Title: "报销", TenantID: "1", Approvers: []string{" 8 ", "9", "8", "bad", ""}}
	n.notify(base)
	if len(sender.msgs) != 1 {
		t.Fatalf("first notify sent %d messages", len(sender.msgs))
	}
	msg := sender.msgs[0]
	if len(msg.To) != 2 || msg.To[0] != idgen.ID(8) || msg.To[1] != idgen.ID(9) {
		t.Fatalf("notify recipients = %v", msg.To)
	}
	if msg.Category != notifyCategory || msg.Link != inboxLink || len(msg.Channels) != 1 || msg.Channels[0] != notify.ChannelInApp {
		t.Fatalf("notify msg = %+v", msg)
	}
	if strings.TrimSpace(msg.Title) == "" || strings.TrimSpace(msg.Content) == "" {
		t.Fatalf("notify title/content = %q / %q", msg.Title, msg.Content)
	}
	n.notify(base)
	if len(sender.msgs) != 1 {
		t.Fatal("duplicate approvers should not be sent twice")
	}
	n.notify(EventData{InstID: 5, Title: "报销", TenantID: "1", Approvers: []string{"8"}})
	if len(sender.msgs) != 1 {
		t.Fatal("already notified approver should be skipped")
	}
	n.forget(5)
	n.notify(EventData{InstID: 5, DefKey: "expense", TenantID: "1", Approvers: []string{"8"}})
	if len(sender.msgs) != 2 {
		t.Fatal("forget should allow notifying again")
	}

	before := len(sender.msgs)
	n.notify(EventData{InstID: 6, TenantID: "", Approvers: []string{"8"}})
	n.notify(EventData{InstID: 6, TenantID: "bad", Approvers: []string{"8"}})
	n.notify(EventData{InstID: 6, TenantID: "1", Approvers: []string{"bad", ""}})
	if len(sender.msgs) != before {
		t.Fatalf("invalid notify cases sent extra messages: %d -> %d", before, len(sender.msgs))
	}

	n.sender = nil
	n.notify(EventData{InstID: 10, TenantID: "1", Approvers: []string{"11"}})
	n.sender = &captureSender{err: errors.New("send failed")}
	n.notify(EventData{InstID: 11, TenantID: "1", Title: "x", Approvers: []string{"12"}})

	// run 从队列取消息并响应取消退出。
	runCtx, runCancel := context.WithCancel(context.Background())
	runSender := &captureSender{}
	runner := &todoNotifier{ctx: runCtx, sender: runSender, log: zap.NewNop(), queue: make(chan EventData, 1), seen: map[string]bool{}}
	done := make(chan struct{})
	go func() {
		runner.run()
		close(done)
	}()
	runner.handle(event.Event{Name: EventTodo, Data: EventData{InstID: 20, Title: "待办", TenantID: "1", Approvers: []string{"21"}}})
	deadline := time.After(2 * time.Second)
	for len(runSender.msgs) == 0 {
		select {
		case <-deadline:
			t.Fatal("notifier run did not send queued todo")
		case <-time.After(time.Millisecond):
		}
	}
	runCancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("notifier run did not stop after cancel")
	}
	for _, m := range runSender.msgs {
		if len(m.To) != 1 || m.To[0] != idgen.ID(21) {
			t.Fatalf("run sender recipients = %v", m.To)
		}
	}
}

func TestWorkflowErrorMapping(t *testing.T) {
	existing := response.BadRequest("existing.key")
	if got := mapStoreErr(store.ErrNotFound, "workflow.def_not_found"); got != nil && errorKey(t, got) != "workflow.def_not_found" {
		t.Fatalf("mapStoreErr(not found) = %v", got)
	}
	other := errors.New("other")
	if got := mapStoreErr(other, "x"); !errors.Is(got, other) {
		t.Fatalf("mapStoreErr(other) = %v", got)
	}
	if got := mapRuntimeErr(existing, "x"); got != existing {
		t.Fatalf("existing response error should pass through, got %v", got)
	}

	cases := []struct {
		err  error
		want string
	}{
		{store.ErrNotFound, "workflow.def_not_found"},
		{store.ErrConflict, "workflow.concurrent_update"},
		{runtime.ErrActorRequired, "workflow.actor_required"},
		{runtime.ErrDefRequired, "workflow.def_required"},
		{runtime.ErrNotPublished, "workflow.def_not_published"},
		{runtime.ErrNotOwner, "workflow.withdraw_not_owner"},
		{engine.ErrNotApprover, "workflow.not_approver"},
		{engine.ErrNotRunning, "workflow.inst_not_running"},
		{engine.ErrNoActiveTask, "workflow.no_active_task"},
		{engine.ErrMultipleActiveTasks, "workflow.no_active_task"},
		{engine.ErrNoEscalateTarget, "workflow.escalate_target_missing"},
		{engine.ErrInvalidDefinition, "workflow.def_invalid"},
	}
	for _, c := range cases {
		if got := errorKey(t, mapRuntimeErr(c.err, "workflow.def_not_found")); got != c.want {
			t.Errorf("mapRuntimeErr(%v) key = %q, want %q", c.err, got, c.want)
		}
	}
	plain := errors.New("plain")
	if got := mapRuntimeErr(plain, "x"); !errors.Is(got, plain) {
		t.Fatalf("mapRuntimeErr(plain) = %v", got)
	}
	if got := truncate("abcdef", 3); got != "abc" {
		t.Fatalf("truncate = %q", got)
	}
	if got := truncate("abc", 5); got != "abc" {
		t.Fatalf("truncate short = %q", got)
	}
}
