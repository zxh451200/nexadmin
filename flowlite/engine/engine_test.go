package engine

import (
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

func approvalFlow() Definition {
	return Definition{
		Key:   "leave",
		Name:  "请假",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "mgr", Name: "主管审批", Kind: KindApproval, Approvers: []string{"alice", "bob"}, Mode: ModeAll},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "mgr"},
			{From: "mgr", To: "end"},
		},
	}
}

func TestStartRejectsInvalidDefinition(t *testing.T) {
	def := Definition{Key: "bad", Start: "start", Nodes: []Node{{Key: "start", Kind: KindStart}}}
	if _, err := Start(def, nil, "u1", time.Now()); err == nil || !errors.Is(err, ErrInvalidDefinition) {
		t.Fatalf("Start() error = %v, want invalid definition", err)
	}
}

func TestAllModeNeedsEveryApprover(t *testing.T) {
	def := approvalFlow()
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inst, err := Start(def, map[string]string{"days": "3"}, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if inst.Status != StatusRunning || len(inst.Current) != 1 || inst.Current[0] != "mgr" {
		t.Fatalf("unexpected state after start: status=%s current=%v", inst.Status, inst.Current)
	}
	if err := Approve(def, inst, "alice", "ok", now); err != nil {
		t.Fatalf("Approve(alice) error = %v", err)
	}
	if inst.Status != StatusRunning {
		t.Fatalf("all mode should stay running after first approval, got %s", inst.Status)
	}
	if err := Approve(def, inst, "bob", "ok", now); err != nil {
		t.Fatalf("Approve(bob) error = %v", err)
	}
	if inst.Status != StatusApproved {
		t.Fatalf("status = %s, want approved", inst.Status)
	}
	if len(inst.Done) != 3 || inst.Done[0] != "start" || inst.Done[1] != "mgr" || inst.Done[2] != "end" {
		t.Fatalf("done = %v, want start, mgr and end", inst.Done)
	}
}

func TestAnyModeAndReject(t *testing.T) {
	def := approvalFlow()
	def.Nodes[1].Mode = ModeAny
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

	inst, err := Start(def, nil, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Approve(def, inst, "alice", "ok", now); err != nil {
		t.Fatalf("Approve() error = %v", err)
	}
	if inst.Status != StatusApproved {
		t.Fatalf("any mode should approve on first vote, got %s", inst.Status)
	}

	inst2, err := Start(def, nil, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Reject(def, inst2, "bob", "no", now); err != nil {
		t.Fatalf("Reject() error = %v", err)
	}
	if inst2.Status != StatusRejected || len(inst2.Current) != 0 {
		t.Fatalf("reject state = %s current=%v, want rejected with no current", inst2.Status, inst2.Current)
	}
	if err := Approve(def, inst2, "alice", "late", now); err == nil {
		t.Fatal("Approve() on rejected instance should fail")
	}
}

func TestNonApproverCannotAct(t *testing.T) {
	def := approvalFlow()
	inst, err := Start(def, nil, "u1", time.Now())
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Approve(def, inst, "mallory", "ok", time.Now()); err == nil || !errors.Is(err, ErrNotApprover) {
		t.Fatalf("Approve(non-approver) error = %v, want ErrNotApprover", err)
	}
}

func TestCountersignReduceSignAndDelegate(t *testing.T) {
	def := approvalFlow()
	def.Nodes[1].Mode = ModeAll
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inst, err := Start(def, nil, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Countersign(def, inst, "alice", "carol", "", now); err != nil {
		t.Fatalf("Countersign() error = %v", err)
	}
	if tasks := PendingTasks(def, inst); len(tasks) != 3 {
		t.Fatalf("pending tasks after countersign = %d, want 3", len(tasks))
	}
	if err := ReduceSign(def, inst, "alice", "carol", "", now); err != nil {
		t.Fatalf("ReduceSign() error = %v", err)
	}
	if tasks := PendingTasks(def, inst); len(tasks) != 2 {
		t.Fatalf("pending tasks after reduce sign = %d, want 2", len(tasks))
	}
	if err := Delegate(def, inst, "alice", "dave", "", now); err != nil {
		t.Fatalf("Delegate() error = %v", err)
	}
	// 委派后 alice 失去直接表决权，被委派人 dave 表态即同步 alice 的票
	if err := Approve(def, inst, "alice", "self", now); err == nil {
		t.Fatal("delegator should not be able to approve directly")
	}
	if err := Approve(def, inst, "dave", "delegated", now); err != nil {
		t.Fatalf("Approve(delegatee) error = %v", err)
	}
	if inst.Votes["mgr"]["alice"] != VoteApprove {
		t.Fatalf("delegator vote not recorded: %v", inst.Votes["mgr"])
	}
}

func TestRollbackClearsDownstream(t *testing.T) {
	def := Definition{
		Key:   "two-step",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "first", Kind: KindApproval, Approvers: []string{"alice"}},
			{Key: "second", Kind: KindApproval, Approvers: []string{"bob"}},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "first"},
			{From: "first", To: "second"},
			{From: "second", To: "end"},
		},
	}
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inst, err := Start(def, nil, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Approve(def, inst, "alice", "ok", now); err != nil {
		t.Fatalf("Approve(first) error = %v", err)
	}
	if err := Rollback(def, inst, "bob", "first", "recheck", now); err != nil {
		t.Fatalf("Rollback() error = %v", err)
	}
	if inst.Status != StatusRunning || len(inst.Current) != 1 || inst.Current[0] != "first" {
		t.Fatalf("after rollback state = %s current=%v, want running at first", inst.Status, inst.Current)
	}
	if inst.Votes["first"] != nil {
		t.Fatalf("rollback should clear votes on first, got %v", inst.Votes["first"])
	}
}

func TestWithdraw(t *testing.T) {
	def := approvalFlow()
	inst, err := Start(def, nil, "u1", time.Now())
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Withdraw(inst, "u1", "cancel", time.Now()); err != nil {
		t.Fatalf("Withdraw() error = %v", err)
	}
	if inst.Status != StatusCancelled {
		t.Fatalf("status = %s, want cancelled", inst.Status)
	}
}

func TestValidateReportsProblems(t *testing.T) {
	def := Definition{
		Key:   "broken",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "gw", Kind: KindExclusive},
			{Key: "end", Kind: KindEnd},
			{Key: "orphan", Kind: KindApproval},
		},
		Edges: []Edge{
			{From: "start", To: "gw"},
			{From: "gw", To: "end", When: "amount>10"},
		},
	}
	errs := Validate(def)
	joined := strings.Join(errs, "\n")
	for _, want := range []string{"缺少默认出边", "没有出边", "不可达"} {
		if !strings.Contains(joined, want) {
			t.Errorf("Validate() missing %q in:\n%s", want, joined)
		}
	}
}

func TestEvalCondition(t *testing.T) {
	vars := map[string]string{"amount": "12000", "level": "high"}
	cases := []struct {
		expr string
		want bool
	}{
		{"", true},
		{"amount>10000", true},
		{"amount<=10000", false},
		{"level==high", true},
		{"level!=low", true},
		{"missing>1", false},
		{"bad expression", false},
	}
	for _, c := range cases {
		if got := EvalCondition(c.expr, vars); got != c.want {
			t.Errorf("EvalCondition(%q) = %v, want %v", c.expr, got, c.want)
		}
	}
}

func TestXMLRoundTrip(t *testing.T) {
	def := Definition{
		Key:   "expense",
		Name:  "报销 & 审批",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "mgr", Name: "主管审批", Kind: KindApproval, Approvers: []string{"alice", "bob"}, Mode: ModeAll,
				EscalateTo: "boss", TimeoutMinutes: 60},
			{Key: "gw", Name: "金额判断", Kind: KindExclusive},
			{Key: "boss", Name: "总监审批", Kind: KindApproval, Approvers: []string{"carol"}},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "mgr"},
			{From: "mgr", To: "gw"},
			{From: "gw", To: "boss", When: "amount>=5000"},
			{From: "gw", To: "end"},
			{From: "boss", To: "end"},
		},
	}
	if errs := Validate(def); len(errs) > 0 {
		t.Fatalf("test definition invalid: %v", errs)
	}
	raw, err := ExportXML(def)
	if err != nil {
		t.Fatalf("ExportXML() error = %v", err)
	}
	got, err := ImportXML(raw)
	if err != nil {
		t.Fatalf("ImportXML() error = %v", err)
	}
	if !reflect.DeepEqual(got, def) {
		t.Fatalf("round trip mismatch:\n got: %+v\nwant: %+v", got, def)
	}
}

func TestImportXMLRejectsUnsupportedElement(t *testing.T) {
	raw := `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="p" isExecutable="true">
    <bpmn:startEvent id="s"/>
    <bpmn:serviceTask id="svc"/>
    <bpmn:endEvent id="e"/>
    <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="svc"/>
    <bpmn:sequenceFlow id="f2" sourceRef="svc" targetRef="e"/>
  </bpmn:process>
</bpmn:definitions>`
	if _, err := ImportXML(raw); err == nil || !strings.Contains(err.Error(), "不支持的 BPMN 元素") {
		t.Fatalf("ImportXML() error = %v, want unsupported element error", err)
	}
}

func TestImportXMLReadsCamundaAttrs(t *testing.T) {
	raw := `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:camunda="http://camunda.org/schema/1.0/bpmn">
  <bpmn:process id="p" name="流程" isExecutable="true">
    <bpmn:startEvent id="s"/>
    <bpmn:userTask id="t" name="审批" camunda:assignee="alice" camunda:candidateUsers="bob,carol"/>
    <bpmn:endEvent id="e"/>
    <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="t"/>
    <bpmn:sequenceFlow id="f2" sourceRef="t" targetRef="e"/>
  </bpmn:process>
</bpmn:definitions>`
	def, err := ImportXML(raw)
	if err != nil {
		t.Fatalf("ImportXML() error = %v", err)
	}
	if def.Start != "s" || len(def.Nodes) != 3 {
		t.Fatalf("unexpected definition: %+v", def)
	}
	if !reflect.DeepEqual(def.Nodes[1].Approvers, []string{"alice"}) {
		t.Fatalf("assignee should win when both present, got %v", def.Nodes[1].Approvers)
	}
}

func TestValidateRejectsAutoCycle(t *testing.T) {
	def := Definition{
		Key:   "loop",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "a", Kind: KindExclusive},
			{Key: "b", Kind: KindExclusive},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "a"},
			{From: "a", To: "b"},
			{From: "b", To: "a", When: "x>1"},
			{From: "b", To: "end"},
		},
	}
	joined := strings.Join(Validate(def), "\n")
	if !strings.Contains(joined, "环路") {
		t.Fatalf("Validate() should report cycle, got:\n%s", joined)
	}
	if _, err := Start(def, map[string]string{"x": "2"}, "u1", time.Now()); err == nil || !errors.Is(err, ErrInvalidDefinition) {
		t.Fatalf("Start() on cyclic definition error = %v, want ErrInvalidDefinition", err)
	}
}

func TestValidateRejectsAutoSelfLoop(t *testing.T) {
	def := Definition{
		Key:   "self",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "a", Kind: KindExclusive},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "a"},
			{From: "a", To: "a", When: "x>1"},
			{From: "a", To: "end"},
		},
	}
	if joined := strings.Join(Validate(def), "\n"); !strings.Contains(joined, "环路") {
		t.Fatalf("Validate() should report self cycle, got:\n%s", joined)
	}
}

func TestValidateRejectsParallelApprovalFork(t *testing.T) {
	fromStart := Definition{
		Key:   "fork-start",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "a", Kind: KindApproval, Approvers: []string{"u1"}},
			{Key: "b", Kind: KindApproval, Approvers: []string{"u2"}},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "a"},
			{From: "start", To: "b"},
			{From: "a", To: "end"},
			{From: "b", To: "end"},
		},
	}
	if joined := strings.Join(Validate(fromStart), "\n"); !strings.Contains(joined, "只能有一条出边") {
		t.Fatalf("Validate() should reject start fork, got:\n%s", joined)
	}
	fromApproval := Definition{
		Key:   "fork-approval",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "a", Kind: KindApproval, Approvers: []string{"u1"}},
			{Key: "b", Kind: KindApproval, Approvers: []string{"u2"}},
			{Key: "c", Kind: KindApproval, Approvers: []string{"u3"}},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "a"},
			{From: "a", To: "b"},
			{From: "a", To: "c"},
			{From: "b", To: "end"},
			{From: "c", To: "end"},
		},
	}
	if joined := strings.Join(Validate(fromApproval), "\n"); !strings.Contains(joined, "只能有一条出边") {
		t.Fatalf("Validate() should reject approval fork, got:\n%s", joined)
	}
}

// 未经 Validate 的环路定义进入 autoAdvance 时必须报错而不是静默成功。
func TestAutoAdvanceStepLimitReturnsError(t *testing.T) {
	def := Definition{
		Key:   "raw-loop",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "a", Kind: KindExclusive},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "a"},
			{From: "a", To: "a"},
			{From: "a", To: "end"},
		},
	}
	inst := &Instance{DefKey: def.Key, Status: StatusRunning, Current: []string{"start"}, Votes: map[string]Vote{}}
	if err := autoAdvance(def, inst); err == nil || !errors.Is(err, ErrStepLimit) {
		t.Fatalf("autoAdvance() error = %v, want ErrStepLimit", err)
	}
}

func TestCountersignRequiresApprover(t *testing.T) {
	def := approvalFlow()
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inst, err := Start(def, nil, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Countersign(def, inst, "mallory", "eve", "", now); err == nil || !errors.Is(err, ErrNotApprover) {
		t.Fatalf("Countersign(non-approver) error = %v, want ErrNotApprover", err)
	}
	if tasks := PendingTasks(def, inst); len(tasks) != 2 {
		t.Fatalf("pending tasks after rejected countersign = %d, want 2", len(tasks))
	}
}

func TestCannotChangeVote(t *testing.T) {
	def := approvalFlow() // all 模式：alice、bob
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inst, err := Start(def, nil, "u1", now)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	if err := Approve(def, inst, "alice", "ok", now); err != nil {
		t.Fatalf("Approve(alice) error = %v", err)
	}
	if err := Approve(def, inst, "alice", "again", now); err == nil || !errors.Is(err, ErrAlreadyVoted) {
		t.Fatalf("duplicate Approve() error = %v, want ErrAlreadyVoted", err)
	}
	if err := Reject(def, inst, "alice", "changed my mind", now); err == nil || !errors.Is(err, ErrAlreadyVoted) {
		t.Fatalf("Reject() after Approve() error = %v, want ErrAlreadyVoted", err)
	}
	if inst.Status != StatusRunning || inst.Votes["mgr"]["alice"] != VoteApprove {
		t.Fatalf("state changed after rejected re-vote: status=%s votes=%v", inst.Status, inst.Votes["mgr"])
	}
	if err := Reject(def, inst, "bob", "no", now); err != nil {
		t.Fatalf("Reject(bob) error = %v", err)
	}
	if inst.Status != StatusRejected {
		t.Fatalf("status = %s, want rejected", inst.Status)
	}
}

func TestImportXMLRejectsMultipleProcesses(t *testing.T) {
	raw := `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="p1" isExecutable="true">
    <bpmn:startEvent id="s1"/>
    <bpmn:endEvent id="e1"/>
    <bpmn:sequenceFlow id="f1" sourceRef="s1" targetRef="e1"/>
  </bpmn:process>
  <bpmn:process id="p2" isExecutable="true">
    <bpmn:startEvent id="s2"/>
    <bpmn:endEvent id="e2"/>
    <bpmn:sequenceFlow id="f2" sourceRef="s2" targetRef="e2"/>
  </bpmn:process>
</bpmn:definitions>`
	if _, err := ImportXML(raw); err == nil || !errors.Is(err, ErrInvalidDefinition) {
		t.Fatalf("ImportXML(multi process) error = %v, want ErrInvalidDefinition", err)
	}
}

func TestExportXMLSanitizesFlowIDs(t *testing.T) {
	def := Definition{
		Key:   "odd-keys",
		Start: "start",
		Nodes: []Node{
			{Key: "start", Kind: KindStart},
			{Key: "审批 1/A:2", Name: "主管", Kind: KindApproval, Approvers: []string{"alice"}},
			{Key: "end", Kind: KindEnd},
		},
		Edges: []Edge{
			{From: "start", To: "审批 1/A:2"},
			{From: "审批 1/A:2", To: "end"},
		},
	}
	if errs := Validate(def); len(errs) > 0 {
		t.Fatalf("test definition invalid: %v", errs)
	}
	raw, err := ExportXML(def)
	if err != nil {
		t.Fatalf("ExportXML() error = %v", err)
	}
	if strings.Contains(raw, `id="flow_0_start_审批`) || strings.Contains(raw, "flow_0_start_审批 1") {
		t.Fatalf("flow id kept illegal characters:\n%s", raw)
	}
	if !strings.Contains(raw, `id="flow_0_start_`) {
		t.Fatalf("missing sanitized flow id:\n%s", raw)
	}
	got, err := ImportXML(raw)
	if err != nil {
		t.Fatalf("ImportXML() error = %v", err)
	}
	if !reflect.DeepEqual(got, def) {
		t.Fatalf("round trip mismatch:\n got: %+v\nwant: %+v", got, def)
	}
}

func TestEvalConditionEdgeCases(t *testing.T) {
	vars := map[string]string{"code": "001", "n": "1", "f": "1.0", "text": "a>b", "url": "http://x?k=v"}
	cases := []struct {
		expr string
		want bool
	}{
		{`code=="1"`, false},
		{`code==001`, true},
		{`f==1`, false},
		{`n=="1"`, true},
		{`n==1`, true},
		{`f>=1`, true},
		{`f>1`, false},
		{`n>0`, true},
		{`text=="a>b"`, true},
		{`url=="http://x?k=v"`, true},
		{`text>1`, false},
		{`n=="1" extra`, false},
		{`n=="1`, false},
		{`n<1.5`, true},
		{`n>1.5`, false},
		{`n==1&&n==1`, false},
	}
	for _, c := range cases {
		if got := EvalCondition(c.expr, vars); got != c.want {
			t.Errorf("EvalCondition(%q) = %v, want %v", c.expr, got, c.want)
		}
	}
}
