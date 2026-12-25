package cache

import (
	"context"
	"testing"
	"time"
)

func TestMemoryConditionalOps(t *testing.T) {
	ctx := context.Background()
	m := newMemory()
	if err := m.Set(ctx, "k", "a", time.Minute); err != nil {
		t.Fatal(err)
	}
	if ok, _ := m.SetNX(ctx, "k", "x", time.Minute); ok {
		t.Fatal("已存在的 key，SetNX 应返回 false")
	}
	if ok, _ := m.CompareAndSwap(ctx, "k", "b", "c"); ok {
		t.Fatal("old 值不匹配，CAS 应返回 false")
	}
	if ok, _ := m.CompareAndSwap(ctx, "k", "a", "b"); !ok {
		t.Fatal("old 值匹配，CAS 应成功")
	}
	if ok, _ := m.ExpireIfEqual(ctx, "k", "a", time.Minute); ok {
		t.Fatal("值不等，ExpireIfEqual 应返回 false")
	}
	if ok, _ := m.DelIfEqual(ctx, "k", "a"); ok {
		t.Fatal("值不等，DelIfEqual 应返回 false")
	}
	if ok, _ := m.DelIfEqual(ctx, "k", "b"); !ok {
		t.Fatal("值相等，DelIfEqual 应删除")
	}
	if ok, _ := m.Exists(ctx, "k"); ok {
		t.Fatal("删除后 key 应不存在")
	}
}

func TestMemorySortedSet(t *testing.T) {
	ctx := context.Background()
	m := newMemory()
	for i, mem := range []string{"a", "b", "c"} {
		if err := m.ZAdd(ctx, "z", mem, float64(i+1), time.Minute); err != nil {
			t.Fatal(err)
		}
	}
	got, err := m.ZRange(ctx, "z", 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != "b" || got[1] != "c" {
		t.Fatalf("ZRange 应按 score 升序返回 b,c，实得 %v", got)
	}
	// ZRemRangeByScore 删 score < maxScore 的成员
	if err := m.ZRemRangeByScore(ctx, "z", 2); err != nil {
		t.Fatal(err)
	}
	got, _ = m.ZRange(ctx, "z", 0)
	if len(got) != 2 || got[0] != "b" {
		t.Fatalf("删掉 score<2 后应剩 b,c，实得 %v", got)
	}
	_ = m.ZRem(ctx, "z", "b", "c")
	if got, _ := m.ZRange(ctx, "z", 0); len(got) != 0 {
		t.Fatalf("成员删空后集合应不存在，实得 %v", got)
	}
}

func TestMemoryUpdateLeases(t *testing.T) {
	ctx := context.Background()
	m := newMemory()
	add := func(le map[string]LeaseEntry) error {
		le["u1"] = LeaseEntry{Bytes: 10, Until: time.Now().Add(time.Minute)}
		return nil
	}
	if err := m.UpdateLeases(ctx, "leases", time.Minute, add); err != nil {
		t.Fatal(err)
	}
	var seen map[string]LeaseEntry
	if err := m.UpdateLeases(ctx, "leases", time.Minute, func(le map[string]LeaseEntry) error {
		seen = le
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if seen["u1"].Bytes != 10 {
		t.Fatalf("上一次提交的预占应可见，实得 %+v", seen)
	}
	if err := m.UpdateLeases(ctx, "leases", 0, add); err == nil {
		t.Fatal("ttl <= 0 应报错")
	}
}
