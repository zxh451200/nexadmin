package memory

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/nexadmin/flowlite/store"
)

func TestDefaultIDUniqueUnderConcurrency(t *testing.T) {
	const n = 200
	ids := make(chan string, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ids <- defaultID("inst")
		}()
	}
	wg.Wait()
	close(ids)
	seen := map[string]bool{}
	for id := range ids {
		if seen[id] {
			t.Fatalf("duplicate id generated: %s", id)
		}
		seen[id] = true
	}
}

func TestGetByKeyPrefersPublishedVersion(t *testing.T) {
	b := New()
	ctx := context.Background()
	pub, err := b.Defs.Save(ctx, &store.Definition{Key: "leave", Name: "请假", Status: store.DefPublished, Definition: []byte(`{}`)})
	if err != nil {
		t.Fatal(err)
	}
	// 直接放一条更高版本的草稿，验证按 key 查询仍返回已发布版本
	b.Defs.rows["def-draft-high"] = &store.Definition{
		ID: "def-draft-high", Key: "leave", Name: "请假", Status: store.DefDraft, Version: pub.Version + 5, Definition: []byte(`{}`),
	}
	got, err := b.Defs.GetByKey(ctx, "leave")
	if err != nil {
		t.Fatalf("GetByKey error = %v", err)
	}
	if got.ID != pub.ID {
		t.Fatalf("GetByKey returned %s (status %s), want published %s", got.ID, got.Status, pub.ID)
	}

	// 只有草稿时退回最新版本，交给调用方报「未发布」
	b2 := New()
	draft, err := b2.Defs.Save(ctx, &store.Definition{Key: "only-draft", Status: store.DefDraft, Definition: []byte(`{}`)})
	if err != nil {
		t.Fatal(err)
	}
	got2, err := b2.Defs.GetByKey(ctx, "only-draft")
	if err != nil || got2.ID != draft.ID {
		t.Fatalf("GetByKey(draft only) = %v, %v; want draft %s", got2, err, draft.ID)
	}
}

func TestCreateRejectsSecondRunningInstanceForSameBusinessKey(t *testing.T) {
	b := New()
	ctx := context.Background()
	first := &store.Instance{BizType: "leave", BusinessKey: "L-1", Status: "running"}
	if err := b.Insts.Create(ctx, first); err != nil {
		t.Fatalf("Create(first) error = %v", err)
	}
	second := &store.Instance{BizType: "leave", BusinessKey: "L-1", Status: "running"}
	if err := b.Insts.Create(ctx, second); !errors.Is(err, store.ErrConflict) {
		t.Fatalf("Create(second) error = %v, want ErrConflict", err)
	}
	// 已结束实例不占位
	done := &store.Instance{BizType: "leave", BusinessKey: "L-1", Status: "approved"}
	if err := b.Insts.Create(ctx, done); err != nil {
		t.Fatalf("Create(approved same biz) error = %v", err)
	}
	// 空业务键不参与唯一性约束
	for i := 0; i < 2; i++ {
		if err := b.Insts.Create(ctx, &store.Instance{Status: "running"}); err != nil {
			t.Fatalf("Create(no biz key) error = %v", err)
		}
	}
}

func TestTaskAndActionListFilterByInstanceKeyword(t *testing.T) {
	b := New()
	ctx := context.Background()
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inst := &store.Instance{ID: "inst-1", DefKey: "leave", Title: "年假申请", BusinessKey: "LEAVE-9", Status: "running"}
	if err := b.Insts.Create(ctx, inst); err != nil {
		t.Fatal(err)
	}
	if err := b.Tasks.SyncPending(ctx, inst.ID, inst.DefKey, []store.PendingTask{{NodeKey: "mgr", NodeName: "主管", Assignee: "alice"}}); err != nil {
		t.Fatal(err)
	}
	if err := b.Actions.Record(ctx, &store.Action{InstID: inst.ID, DefKey: inst.DefKey, NodeKey: "mgr", Actor: "alice", Action: "approve", At: now}); err != nil {
		t.Fatal(err)
	}

	for _, kw := range []string{"年假", "LEAVE-9", "leave", "leave"} {
		tasks, total, err := b.Tasks.ListPending(ctx, "alice", store.TaskQuery{Keyword: kw})
		if err != nil {
			t.Fatalf("ListPending(%q) error = %v", kw, err)
		}
		if total != 1 || len(tasks) != 1 {
			t.Fatalf("ListPending(%q) = total %d, %d tasks; want 1", kw, total, len(tasks))
		}
		acts, atotal, err := b.Actions.List(ctx, store.ActionQuery{Actor: "alice", Keyword: kw})
		if err != nil {
			t.Fatalf("Actions.List(%q) error = %v", kw, err)
		}
		if atotal != 1 || len(acts) != 1 {
			t.Fatalf("Actions.List(%q) = total %d, %d actions; want 1", kw, atotal, len(acts))
		}
	}
	if tasks, total, _ := b.Tasks.ListPending(ctx, "alice", store.TaskQuery{Keyword: "不存在"}); total != 0 || len(tasks) != 0 {
		t.Fatalf("ListPending(no match) = total %d, %d tasks; want 0", total, len(tasks))
	}
	if acts, total, _ := b.Actions.List(ctx, store.ActionQuery{Actor: "alice", Keyword: "不存在"}); total != 0 || len(acts) != 0 {
		t.Fatalf("Actions.List(no match) = total %d, %d actions; want 0", total, len(acts))
	}
}

// 同一实例有多条待办/动作时，分页按实例计数，返回该页实例的全部记录。
func TestListPaginatesByInstance(t *testing.T) {
	b := New()
	ctx := context.Background()
	for i, id := range []string{"inst-a", "inst-b"} {
		inst := &store.Instance{ID: id, DefKey: "leave", Title: "实例" + id, Status: "running"}
		if err := b.Insts.Create(ctx, inst); err != nil {
			t.Fatal(err)
		}
		at := time.Date(2026, 1, 1, 0, i, 0, 0, time.UTC)
		if err := b.Tasks.SyncPending(ctx, id, inst.DefKey, []store.PendingTask{
			{NodeKey: "n1", Assignee: "alice"}, {NodeKey: "n2", Assignee: "alice"},
		}); err != nil {
			t.Fatal(err)
		}
		for j := 0; j < 2; j++ {
			if err := b.Actions.Record(ctx, &store.Action{InstID: id, Actor: "alice", Action: "approve", At: at.Add(time.Duration(j) * time.Second)}); err != nil {
				t.Fatal(err)
			}
		}
	}
	page1, total, err := b.Tasks.ListPending(ctx, "alice", store.TaskQuery{Page: 1, PageSize: 1})
	if err != nil {
		t.Fatal(err)
	}
	if total != 2 || len(page1) != 2 {
		t.Fatalf("pending page1 = total %d, %d tasks; want total 2 and 2 tasks of one instance", total, len(page1))
	}
	page2, _, err := b.Tasks.ListPending(ctx, "alice", store.TaskQuery{Page: 2, PageSize: 1})
	if err != nil {
		t.Fatal(err)
	}
	if len(page2) != 2 || page2[0].InstID == page1[0].InstID {
		t.Fatalf("pending page2 = %d tasks, inst %s; want other instance", len(page2), page2[0].InstID)
	}
	acts1, atotal, err := b.Actions.List(ctx, store.ActionQuery{Actor: "alice", Page: 1, PageSize: 1})
	if err != nil {
		t.Fatal(err)
	}
	if atotal != 2 || len(acts1) != 2 {
		t.Fatalf("actions page1 = total %d, %d actions; want total 2 and 2 actions of one instance", atotal, len(acts1))
	}
}
