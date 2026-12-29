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

// 多节点流程中同一人在同一实例上多次审批：已办分页与 total 必须按实例去重计数，
// 跨页不能漏项或重复。
func TestListMineHandledPagesByInstance(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := engine.Definition{
		Key:   "two-step",
		Name:  "两步审批",
		Start: "start",
		Nodes: []engine.Node{
			{Key: "start", Kind: engine.KindStart},
			{Key: "first", Kind: engine.KindApproval, Approvers: []string{"alice"}},
			{Key: "second", Kind: engine.KindApproval, Approvers: []string{"alice"}},
			{Key: "end", Kind: engine.KindEnd},
		},
		Edges: []engine.Edge{
			{From: "start", To: "first"},
			{From: "first", To: "second"},
			{From: "second", To: "end"},
		},
	}
	publish(t, b, def)
	ctx := context.Background()

	a, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "实例A"}, "u1")
	if err != nil {
		t.Fatalf("Start A error = %v", err)
	}
	// A 上 alice 连续批两次 -> 同一实例两条 approve 动作
	for _, node := range []string{"first", "second"} {
		if _, err := svc.Act(ctx, a.Inst.ID, "alice", runtime.ActionApprove, runtime.ActionInput{Comment: node}); err != nil {
			t.Fatalf("approve %s error = %v", node, err)
		}
	}
	bres, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "实例B"}, "u1")
	if err != nil {
		t.Fatalf("Start B error = %v", err)
	}
	if _, err := svc.Act(ctx, bres.Inst.ID, "alice", runtime.ActionApprove, runtime.ActionInput{Comment: "first"}); err != nil {
		t.Fatalf("approve B error = %v", err)
	}

	page1, total, err := svc.ListMineHandled(ctx, "alice", "", 1, 1)
	if err != nil {
		t.Fatalf("ListMineHandled(page1) error = %v", err)
	}
	if total != 2 || len(page1) != 1 {
		t.Fatalf("page1 = total %d, %d items; want total 2 and 1 item", total, len(page1))
	}
	page2, total2, err := svc.ListMineHandled(ctx, "alice", "", 2, 1)
	if err != nil {
		t.Fatalf("ListMineHandled(page2) error = %v", err)
	}
	if total2 != 2 || len(page2) != 1 {
		t.Fatalf("page2 = total %d, %d items; want total 2 and 1 item", total2, len(page2))
	}
	if page1[0].Inst.ID == page2[0].Inst.ID {
		t.Fatalf("pages overlap: both returned %s", page1[0].Inst.ID)
	}
	seen := map[string]bool{page1[0].Inst.ID: true, page2[0].Inst.ID: true}
	if !seen[a.Inst.ID] || !seen[bres.Inst.ID] {
		t.Fatalf("pages missing instances: got %v, want both %s and %s", seen, a.Inst.ID, bres.Inst.ID)
	}
}

func TestListMinePendingPagesAndKeyword(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	first, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "报销单 甲", BizType: "exp", BusinessKey: "EXP-1"}, "u1")
	if err != nil {
		t.Fatalf("Start first error = %v", err)
	}
	second, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "报销单 乙", BizType: "exp", BusinessKey: "EXP-2"}, "u1")
	if err != nil {
		t.Fatalf("Start second error = %v", err)
	}

	page1, total, err := svc.ListMinePending(ctx, "alice", "", 1, 1)
	if err != nil {
		t.Fatalf("ListMinePending(page1) error = %v", err)
	}
	if total != 2 || len(page1) != 1 {
		t.Fatalf("page1 = total %d, %d items; want total 2 and 1 item", total, len(page1))
	}
	page2, total2, err := svc.ListMinePending(ctx, "alice", "", 2, 1)
	if err != nil {
		t.Fatalf("ListMinePending(page2) error = %v", err)
	}
	if total2 != 2 || len(page2) != 1 {
		t.Fatalf("page2 = total %d, %d items; want total 2 and 1 item", total2, len(page2))
	}
	if page1[0].Inst.ID == page2[0].Inst.ID {
		t.Fatalf("pages overlap: both returned %s", page1[0].Inst.ID)
	}

	filtered, ftotal, err := svc.ListMinePending(ctx, "alice", "EXP-2", 1, 20)
	if err != nil {
		t.Fatalf("ListMinePending(keyword) error = %v", err)
	}
	if ftotal != 1 || len(filtered) != 1 || filtered[0].Inst.ID != second.Inst.ID {
		t.Fatalf("keyword filter = total %d, %d items; want only %s (not %s)", ftotal, len(filtered), second.Inst.ID, first.Inst.ID)
	}
	handled, htotal, err := svc.ListMineHandled(ctx, "alice", "甲", 1, 20)
	if err != nil {
		t.Fatalf("ListMineHandled(keyword) error = %v", err)
	}
	if htotal != 0 || len(handled) != 0 {
		t.Fatalf("handled keyword before voting = total %d, %d items; want empty", htotal, len(handled))
	}
}

// 待办列表遇到损坏实例时必须报错，不能静默返回空结果。
func TestListMinePendingPropagatesHydrateError(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "损坏实例"}, "u1")
	if err != nil {
		t.Fatalf("Start error = %v", err)
	}
	rec, err := b.Insts.Get(ctx, res.Inst.ID)
	if err != nil {
		t.Fatalf("Get error = %v", err)
	}
	rec.State = []byte("{not-json")
	if err := b.Insts.Update(ctx, rec, rec.Revision); err != nil {
		t.Fatalf("corrupt update error = %v", err)
	}
	if _, _, err := svc.ListMinePending(ctx, "alice", "", 1, 20); err == nil {
		t.Fatal("ListMinePending() on corrupt instance should return error")
	}
}

// 并发用同一业务键发起：只能创建一个实例，所有调用都拿到同一个实例。
func TestConcurrentStartSameBusinessKey(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	const n = 8
	ids := make([]string, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			res, err := svc.Start(ctx, runtime.StartInput{
				DefKey: def.Key, Title: "并发", BizType: "leave", BusinessKey: "L-race",
			}, "u1")
			if err != nil {
				errs[i] = err
				return
			}
			ids[i] = res.Inst.ID
		}(i)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("Start(%d) error = %v", i, err)
		}
		if ids[i] != ids[0] {
			t.Fatalf("concurrent Start returned different instances: %s vs %s", ids[i], ids[0])
		}
	}
	_, total, err := b.Insts.List(ctx, store.InstQuery{})
	if err != nil {
		t.Fatalf("List error = %v", err)
	}
	if total != 1 {
		t.Fatalf("running instances = %d, want 1", total)
	}
}

// Sweep 遇到损坏实例时必须把失败汇总返回，而不是静默返回 nil。
func TestSweepReportsFailures(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	publish(t, b, def)
	ctx := context.Background()

	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "损坏"}, "u1")
	if err != nil {
		t.Fatalf("Start error = %v", err)
	}
	rec, err := b.Insts.Get(ctx, res.Inst.ID)
	if err != nil {
		t.Fatalf("Get error = %v", err)
	}
	rec.State = []byte("{not-json")
	if err := b.Insts.Update(ctx, rec, rec.Revision); err != nil {
		t.Fatalf("corrupt update error = %v", err)
	}
	n, err := svc.Sweep(ctx, time.Now().Add(time.Hour))
	if err == nil {
		t.Fatal("Sweep() should report failure for corrupt instance")
	}
	if n != 0 {
		t.Fatalf("Sweep() escalated = %d, want 0", n)
	}
}

// 最新版本是 draft 时，按 key 发起仍应命中已发布版本；只有草稿时仍报未发布。
func TestStartPrefersPublishedOverNewerDraft(t *testing.T) {
	b := memory.New()
	svc := newService(b)
	def := singleApproval("alice")
	raw, err := json.Marshal(def)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	ctx := context.Background()
	rec, err := b.Defs.Save(ctx, &store.Definition{
		Key: def.Key, Name: def.Name, Status: store.DefPublished, Definition: raw,
	})
	if err != nil {
		t.Fatalf("save published: %v", err)
	}
	// 同一 key 上再存一份草稿（新记录，ID 更靠后）：按 key 查询应仍命中已发布版本。
	if _, err := b.Defs.Save(ctx, &store.Definition{
		Key: def.Key, Name: def.Name, Status: store.DefDraft, Definition: raw,
	}); err != nil {
		t.Fatalf("save draft: %v", err)
	}
	res, err := svc.Start(ctx, runtime.StartInput{DefKey: def.Key, Title: "发布优先"}, "u1")
	if err != nil {
		t.Fatalf("Start() should use published version, error = %v", err)
	}
	if res.Inst.DefID != rec.ID {
		t.Fatalf("started def = %s, want published %s", res.Inst.DefID, rec.ID)
	}
}
