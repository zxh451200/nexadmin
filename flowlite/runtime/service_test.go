package runtime_test

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/nexadmin/flowlite/engine"
	"github.com/nexadmin/flowlite/runtime"
	"github.com/nexadmin/flowlite/store"
	"github.com/nexadmin/flowlite/store/memory"
)

func singleApproval(approvers ...string) engine.Definition {
	return engine.Definition{
		Key:   "leave",
		Name:  "请假",
		Start: "start",
		Nodes: []engine.Node{
			{Key: "start", Kind: engine.KindStart},
			{Key: "mgr", Name: "主管审批", Kind: engine.KindApproval, Approvers: approvers, Mode: engine.ModeAll},
			{Key: "end", Kind: engine.KindEnd},
		},
		Edges: []engine.Edge{
			{From: "start", To: "mgr"},
			{From: "mgr", To: "end"},
		},
	}
}

func publish(t *testing.T, b *memory.Bundle, def engine.Definition) *store.Definition {
	t.Helper()
	raw, err := json.Marshal(def)
	if err != nil {
		t.Fatalf("marshal definition: %v", err)
	}
	rec, err := b.Defs.Save(context.Background(), &store.Definition{
		Key: def.Key, Name: def.Name, Status: store.DefPublished, Definition: raw,
	})
	if err != nil {
		t.Fatalf("save definition: %v", err)
	}
	return rec
}

func newService(b *memory.Bundle) *runtime.Service {
	return runtime.New(b.Defs, b.Insts, b.Tasks, b.Actions)
}

func TestIdempotentStart(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	in := runtime.StartInput{DefKey: def.Key, Title: "请假申请", BizType: "leave", BusinessKey: "L-001"}
	first, err := svc.Start(ctx, in, "u1")
	if err != nil {
		t.Fatalf("first Start() error = %v", err)
	}
	in.Title = "重复提交"
	second, err := svc.Start(ctx, in, "u1")
	if err != nil {
		t.Fatalf("second Start() error = %v", err)
	}
	if first.Inst.ID != second.Inst.ID {
		t.Fatalf("same business key created a new instance: %s vs %s", first.Inst.ID, second.Inst.ID)
	}
}

func TestSnapshotPinning(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	ctx := context.Background()
	def := singleApproval("alice")
	rec := publish(t, b, def)

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "旧流程实例"}, "u1")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}

	// 修改定义审批人并发布新版本：在途实例应继续按发起时的快照执行。
	def.Nodes[1].Approvers = []string{"carol"}
	raw, err := json.Marshal(def)
	if err != nil {
		t.Fatalf("marshal updated definition: %v", err)
	}
	if _, err := b.Defs.Save(ctx, &store.Definition{
		ID: rec.ID, Key: rec.Key, Name: rec.Name, Status: store.DefPublished, Definition: raw,
	}); err != nil {
		t.Fatalf("save updated definition: %v", err)
	}

	got, err := svc.Get(ctx, res.Inst.ID)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	if approvers := got.Def.Nodes[1].Approvers; len(approvers) != 1 || approvers[0] != "alice" {
		t.Fatalf("in-flight definition should be pinned to snapshot, got approvers %v", approvers)
	}
	if _, err := svc.Act(ctx, res.Inst.ID, "alice", runtime.ActionApprove, runtime.ActionInput{Comment: "ok"}); err != nil {
		t.Fatalf("snapshot approver should still be able to approve: %v", err)
	}
}

func TestConcurrentApprovals(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice", "bob")
	publish(t, b, def)
	ctx := context.Background()

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "会签"}, "u1")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}

	var wg sync.WaitGroup
	errs := make([]error, 2)
	actors := []string{"alice", "bob"}
	for i, actor := range actors {
		wg.Add(1)
		go func(i int, actor string) {
			defer wg.Done()
			_, errs[i] = svc.Act(ctx, res.Inst.ID, actor, runtime.ActionApprove, runtime.ActionInput{Comment: "ok"})
		}(i, actor)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("concurrent approve by %s: %v", actors[i], err)
		}
	}

	got, err := svc.Get(ctx, res.Inst.ID)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	if got.State.Status != engine.StatusApproved {
		t.Fatalf("status = %s, want approved", got.State.Status)
	}
	for _, actor := range actors {
		if got.State.Votes["mgr"][actor] != engine.VoteApprove {
			t.Fatalf("vote by %s lost: %v", actor, got.State.Votes["mgr"])
		}
	}
}

func TestTimeoutEscalation(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := engine.Definition{
		Key:   "escalate",
		Start: "start",
		Nodes: []engine.Node{
			{Key: "start", Kind: engine.KindStart},
			{Key: "mgr", Name: "主管审批", Kind: engine.KindApproval, Approvers: []string{"alice"},
				TimeoutMinutes: 30, EscalateTo: "boss"},
			{Key: "boss", Name: "总监审批", Kind: engine.KindApproval, Approvers: []string{"carol"}},
			{Key: "end", Kind: engine.KindEnd},
		},
		Edges: []engine.Edge{
			{From: "start", To: "mgr"},
			{From: "mgr", To: "boss"},
			{From: "boss", To: "end"},
		},
	}
	publish(t, b, def)
	t0 := time.Date(2026, 1, 1, 9, 0, 0, 0, time.UTC)
	b.SetClock(func() time.Time { return t0 })
	svc.Now = func() time.Time { return t0 }
	ctx := context.Background()

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "超时升级"}, "u1")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}

	if n, err := svc.Sweep(ctx, t0.Add(10*time.Minute)); err != nil || n != 0 {
		t.Fatalf("Sweep(10m) = %d, %v; want 0, nil", n, err)
	}
	if n, err := svc.Sweep(ctx, t0.Add(31*time.Minute)); err != nil || n != 1 {
		t.Fatalf("Sweep(31m) = %d, %v; want 1, nil", n, err)
	}

	got, err := svc.Get(ctx, res.Inst.ID)
	if err != nil {
		t.Fatalf("Get() error = %v", err)
	}
	if len(got.State.Current) != 1 || got.State.Current[0] != "boss" {
		t.Fatalf("current = %v, want [boss]", got.State.Current)
	}
	tasks := engine.PendingTasks(*got.Def, got.State)
	if len(tasks) != 1 || tasks[0].Assignee != "carol" {
		t.Fatalf("pending tasks = %+v, want carol on boss", tasks)
	}
	last := got.State.History[len(got.State.History)-1]
	if last.Action != engine.ActionEscalate || last.Actor != runtime.SystemActor {
		t.Fatalf("last history event = %+v, want system escalate", last)
	}
}

func TestPendingTaskMaterializationAndAudit(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "待办测试"}, "u1")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	mine, total, err := svc.ListMinePending(ctx, "alice", "", 1, 20)
	if err != nil {
		t.Fatalf("ListMinePending() error = %v", err)
	}
	if total != 1 || len(mine) != 1 || mine[0].Inst.ID != res.Inst.ID {
		t.Fatalf("alice pending = total %d, %d items; want the started instance", total, len(mine))
	}
	if _, err := svc.Act(ctx, res.Inst.ID, "alice", runtime.ActionApprove, runtime.ActionInput{Comment: "同意"}); err != nil {
		t.Fatalf("Act() error = %v", err)
	}
	if _, total, err = svc.ListMinePending(ctx, "alice", "", 1, 20); err != nil || total != 0 {
		t.Fatalf("pending after approve = total %d, %v; want 0", total, err)
	}
	handled, total, err := svc.ListMineHandled(ctx, "alice", "", 1, 20)
	if err != nil {
		t.Fatalf("ListMineHandled() error = %v", err)
	}
	if total != 1 || len(handled) != 1 || handled[0].Inst.ID != res.Inst.ID {
		t.Fatalf("alice handled = total %d, %d items; want the approved instance", total, len(handled))
	}
}

func TestWithdrawOnlyBySubmitter(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "撤回测试"}, "u1")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if _, err := svc.Act(ctx, res.Inst.ID, "someone-else", runtime.ActionWithdraw, runtime.ActionInput{}); !errors.Is(err, runtime.ErrNotOwner) {
		t.Fatalf("withdraw by non-submitter error = %v, want ErrNotOwner", err)
	}
	got, err := svc.Act(ctx, res.Inst.ID, "u1", runtime.ActionWithdraw, runtime.ActionInput{Comment: "不需要了"})
	if err != nil {
		t.Fatalf("withdraw by submitter error = %v", err)
	}
	if got.State.Status != engine.StatusCancelled {
		t.Fatalf("status = %s, want cancelled", got.State.Status)
	}
}

func TestStartRequiresPublishedDefinition(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	raw, err := json.Marshal(def)
	if err != nil {
		t.Fatalf("marshal definition: %v", err)
	}
	if _, err := b.Defs.Save(context.Background(), &store.Definition{
		Key: def.Key, Name: def.Name, Status: store.DefDraft, Definition: raw,
	}); err != nil {
		t.Fatalf("save definition: %v", err)
	}
	if _, err := svc.Start(context.Background(), runtime.StartInput{DefKey: def.Key}, "u1"); !errors.Is(err, runtime.ErrNotPublished) {
		t.Fatalf("Start() on draft error = %v, want ErrNotPublished", err)
	}
}
