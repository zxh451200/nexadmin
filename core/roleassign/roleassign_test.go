package roleassign

import "testing"

func TestScopeNotWiderMatrix(t *testing.T) {
	tree := map[int64]string{
		1: "0001",
		2: "0001.0002",
		3: "0001.0002.0003",
		4: "0004",
	}
	cases := []struct {
		name  string
		role  string
		depts []int64
		op    OperatorScope
		want  bool
	}{
		{"仅本人角色：操作者无任何范围也可分配", ScopeSelf, nil, OperatorScope{}, true},
		{"仅本人恒可分配", ScopeSelf, nil, OperatorScope{Preset: ScopeSelf}, true},
		{"规则角色是收窄过滤器", ScopeRule, nil, OperatorScope{Preset: ScopeSelf}, true},
		{"全部 vs 全部", ScopeAll, nil, OperatorScope{All: true}, true},
		{"全部 vs 本部门", ScopeAll, nil, OperatorScope{Preset: ScopeDept}, false},
		{"全部 vs 本部门及以下", ScopeAll, nil, OperatorScope{Preset: ScopeDeptAndChild}, false},
		{"本部门及以下 vs 本部门", ScopeDeptAndChild, nil, OperatorScope{Preset: ScopeDept}, false},
		{"本部门及以下 vs 本部门及以下", ScopeDeptAndChild, nil, OperatorScope{Preset: ScopeDeptAndChild}, true},
		{"本部门 vs 仅本人", ScopeDept, nil, OperatorScope{Preset: ScopeSelf}, false},
		{"本部门 vs 自定义集合", ScopeDept, nil, OperatorScope{Custom: true, Depts: []int64{2}}, true},
		{"本部门及以下 vs 自定义（子树封闭）", ScopeDeptAndChild, nil, OperatorScope{Custom: true, Depts: []int64{1, 2, 3}}, true},
		{"本部门及以下 vs 自定义（子树不封闭）", ScopeDeptAndChild, nil, OperatorScope{Custom: true, Depts: []int64{1, 2}}, false},
		{"自定义子集可分配", ScopeCustom, []int64{2, 3}, OperatorScope{Custom: true, Depts: []int64{1, 2, 3}}, true},
		{"自定义非子集不可分配", ScopeCustom, []int64{2, 4}, OperatorScope{Custom: true, Depts: []int64{2, 3}}, false},
		{"自定义空集可分配", ScopeCustom, nil, OperatorScope{Preset: ScopeSelf}, true},
		{"未知范围按更宽处理", "weird", nil, OperatorScope{Preset: ScopeSelf}, false},
	}
	for _, c := range cases {
		if got := ScopeNotWider(c.role, c.depts, c.op, tree); got != c.want {
			t.Errorf("%s: ScopeNotWider = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestPermsWithin(t *testing.T) {
	cases := []struct {
		own, need []string
		want      bool
	}{
		{[]string{"*"}, []string{"user:list", "role:update"}, true},
		{[]string{"user:*"}, []string{"user:list", "user:delete"}, true},
		{[]string{"user:*"}, []string{"role:list"}, false},
		{[]string{"user:list"}, []string{"user:list"}, true},
		{[]string{"user:list"}, nil, true},
		{nil, []string{"user:list"}, false},
	}
	for _, c := range cases {
		if got := PermsWithin(c.own, c.need); got != c.want {
			t.Errorf("PermsWithin(%v, %v) = %v, want %v", c.own, c.need, got, c.want)
		}
	}
}

func TestCheckReportsFirstFailedRule(t *testing.T) {
	op := &Operator{
		Perms: []string{"user:*"},
		Scope: OperatorScope{Preset: ScopeDept},
		Tree:  map[int64]string{},
	}
	if got := op.Check(Role{Assignable: true, Perms: []string{"user:list"}, DataScope: ScopeDept}); got != "" {
		t.Fatalf("应放行，实得 %q", got)
	}
	if got := op.Check(Role{Assignable: false, Perms: []string{"role:list"}}); got != ReasonNotAssignable {
		t.Fatalf("不可分配角色应报 %q，实得 %q", ReasonNotAssignable, got)
	}
	if got := op.Check(Role{Assignable: true, Builtin: true}); got != ReasonNotAssignable {
		t.Fatalf("内置角色应报 %q，实得 %q", ReasonNotAssignable, got)
	}
	if got := op.Check(Role{Assignable: true, Perms: []string{"*"}}); got != ReasonNotAssignable {
		t.Fatalf("含 * 权限的角色应报 %q，实得 %q", ReasonNotAssignable, got)
	}
	if got := op.Check(Role{Assignable: true, Perms: []string{"role:list"}}); got != ReasonPerms {
		t.Fatalf("越权角色应报 %q，实得 %q", ReasonPerms, got)
	}
	if got := op.Check(Role{Assignable: true, Perms: []string{"user:list"}, DataScope: ScopeAll}); got != ReasonScope {
		t.Fatalf("范围更宽应报 %q，实得 %q", ReasonScope, got)
	}
	// 超管豁免全部三道
	super := &Operator{Super: true}
	if got := super.Check(Role{Assignable: false, Builtin: true, Perms: []string{"*"}, DataScope: ScopeAll}); got != "" {
		t.Fatalf("超管应放行，实得 %q", got)
	}
}
