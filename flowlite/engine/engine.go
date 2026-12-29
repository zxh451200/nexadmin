package engine

import (
	"strings"
	"time"

	"github.com/nexadmin/flowlite/i18n"
)

// maxAutoSteps 防止定义成环时死循环。
const maxAutoSteps = 1000

// eErr 构造引擎的业务错误：文案走 i18n key，cause 保留原哨兵错误供 errors.Is 判断。
func eErr(cause error, key string, args ...any) error {
	return i18n.New(key, args...).WithCause(cause)
}

// Start 依据定义新建并启动一个实例：token 从开始节点自动推进到第一个审批节点。
func Start(def Definition, vars map[string]string, actor string, now time.Time) (*Instance, error) {
	if issues := validateIssues(def); len(issues) > 0 {
		return nil, invalidDefErr(issues)
	}
	inst := &Instance{
		DefKey:            def.Key,
		Status:            StatusRunning,
		Current:           []string{def.Start},
		Done:              []string{},
		Votes:             map[string]Vote{},
		ExtraApprovers:    map[string][]string{},
		ReplacedApprovers: map[string][]string{},
		Vars:              map[string]string{},
		History:           []Event{},
	}
	for k, v := range vars {
		inst.Vars[k] = v
	}
	inst.History = append(inst.History, Event{At: now, Node: def.Start, Actor: actor, Action: ActionStart})
	inst.Revision = 1
	if err := autoAdvance(def, inst); err != nil {
		return nil, err
	}
	return inst, nil
}

// autoAdvance 反复消费 start / exclusive / end 节点，直到 Current 只剩审批节点或为空。
// Current 变空说明所有分支都已到达结束事件 —— 实例自动通过。
func autoAdvance(def Definition, inst *Instance) error {
	idx := nodeMap(def)
	for step := 0; step < maxAutoSteps; step++ {
		changed := false
		out := make([]string, 0, len(inst.Current))
		for _, key := range dedup(inst.Current) {
			n, ok := idx[key]
			if !ok {
				return eErr(ErrUnknownNode, "flowlite.engine.unknown_node", key)
			}
			switch n.Kind {
			case KindStart, KindExclusive:
				targets, err := follow(def, inst, n)
				if err != nil {
					return err
				}
				inst.Done = appendUnique(inst.Done, key)
				out = append(out, targets...)
				changed = true
			case KindEnd:
				inst.Done = appendUnique(inst.Done, key)
				changed = true
			default: // approval：等待人工投票
				out = append(out, key)
			}
		}
		inst.Current = dedup(out)
		if len(inst.Current) == 0 {
			inst.Status = StatusApproved
			return nil
		}
		if !changed {
			return nil
		}
	}
	return eErr(ErrStepLimit, "flowlite.engine.step_limit", maxAutoSteps)
}

// follow 计算节点的后继节点：排他网关走第一条命中的分支，其余节点走全部出边。
func follow(def Definition, inst *Instance, n Node) ([]string, error) {
	edges := outEdges(def, n.Key)
	if len(edges) == 0 {
		return nil, nil // 无出边的分支：token 消失（Validate 只放行结束节点，这里防御定义被改坏）
	}
	if n.Kind == KindExclusive {
		for _, e := range edges {
			if EvalCondition(e.When, inst.Vars) {
				return []string{e.To}, nil
			}
		}
		return nil, eErr(ErrNoBranch, "flowlite.engine.no_branch", n.Key)
	}
	targets := make([]string, 0, len(edges))
	for _, e := range edges {
		targets = append(targets, e.To)
	}
	return targets, nil
}

// activeApproval 返回当前唯一的活动审批节点；没有或多个都报错。
func activeApproval(def Definition, inst *Instance) (Node, error) {
	idx := nodeMap(def)
	found := make([]Node, 0, 1)
	for _, key := range dedup(inst.Current) {
		if n, ok := idx[key]; ok && n.Kind == KindApproval {
			found = append(found, n)
		}
	}
	if len(found) == 0 {
		return Node{}, ErrNoActiveTask
	}
	if len(found) > 1 {
		return Node{}, ErrMultipleActiveTasks
	}
	return found[0], nil
}

func requireRunning(inst *Instance) error {
	if inst.Status != StatusRunning {
		return eErr(ErrNotRunning, "flowlite.engine.not_running", inst.Status)
	}
	return nil
}

// Approve 记录一次同意；满足条件则推进到后继节点。
func Approve(def Definition, inst *Instance, actor, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	approvers := effectiveApprovers(node, inst)
	if !canAct(approvers, actor) {
		return eErr(ErrNotApprover, "flowlite.engine.not_approver", actor, nodeName(node))
	}
	// 委托人在被委派人表态前不能直接投票：委派即把这一票交给被委派人代行
	if to := delegatingTo(inst, node.Key, actor); to != "" {
		return eErr(nil, "flowlite.engine.delegated_pending", to)
	}
	// 一票只能投一次：已表态者不能重复同意或改票（会签模式下改票会破坏落定语义与审计）
	if inst.Votes[node.Key][actor] != "" {
		return eErr(ErrAlreadyVoted, "flowlite.engine.already_voted", actor)
	}
	if inst.Votes[node.Key] == nil {
		inst.Votes[node.Key] = Vote{}
	}
	inst.Votes[node.Key][actor] = VoteApprove
	// 被委派人表态：委托人的票同记（委派即代为表态），随后解除委派关系
	if from := inst.Delegated[node.Key][actor]; from != "" {
		inst.Votes[node.Key][from] = VoteApprove
		delete(inst.Delegated[node.Key], actor)
	}
	inst.History = append(inst.History, Event{At: now, Node: node.Key, Actor: actor, Action: ActionApprove, Comment: comment})
	inst.Revision++
	if !satisfied(modeOf(node), approvers, inst.Votes[node.Key]) {
		return nil
	}
	inst.Done = appendUnique(inst.Done, node.Key)
	delete(inst.Delegated, node.Key)
	inst.Current = removeKey(inst.Current, node.Key)
	targets, err := follow(def, inst, node)
	if err != nil {
		return err
	}
	inst.Current = dedup(append(inst.Current, targets...))
	return autoAdvance(def, inst)
}

// Reject 记录一次否决：政策上任一节点被否决即整条实例失败（rejected）。
func Reject(def Definition, inst *Instance, actor, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	approvers := effectiveApprovers(node, inst)
	if !canAct(approvers, actor) {
		return eErr(ErrNotApprover, "flowlite.engine.not_approver", actor, nodeName(node))
	}
	if to := delegatingTo(inst, node.Key, actor); to != "" {
		return eErr(nil, "flowlite.engine.delegated_pending", to)
	}
	if inst.Votes[node.Key][actor] != "" {
		return eErr(ErrAlreadyVoted, "flowlite.engine.already_voted", actor)
	}
	if inst.Votes[node.Key] == nil {
		inst.Votes[node.Key] = Vote{}
	}
	inst.Votes[node.Key][actor] = VoteReject
	if from := inst.Delegated[node.Key][actor]; from != "" {
		inst.Votes[node.Key][from] = VoteReject
		delete(inst.Delegated[node.Key], actor)
	}
	inst.History = append(inst.History, Event{At: now, Node: node.Key, Actor: actor, Action: ActionReject, Comment: comment})
	inst.Done = appendUnique(inst.Done, node.Key)
	delete(inst.Delegated, node.Key)
	inst.Current = nil
	inst.Status = StatusRejected
	inst.Revision++
	return nil
}

// Countersign 加签：往当前审批节点追加一个审批人（all 模式下需其也同意）。
func Countersign(def Definition, inst *Instance, actor, approver, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	approver = strings.TrimSpace(approver)
	if approver == "" {
		return eErr(nil, "flowlite.engine.sign_required")
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	// 加签会改变审批人集合，必须与其它审批动作同口径校验操作人资格
	if !canAct(effectiveApprovers(node, inst), actor) {
		return eErr(ErrNotApprover, "flowlite.engine.not_approver", actor, nodeName(node))
	}
	if inst.ExtraApprovers == nil {
		inst.ExtraApprovers = map[string][]string{}
	}
	if !contains(effectiveApprovers(node, inst), approver) {
		inst.ExtraApprovers[node.Key] = append(inst.ExtraApprovers[node.Key], approver)
	}
	inst.History = append(inst.History, Event{At: now, Node: node.Key, Actor: actor, Action: ActionCountersign, Comment: trimComment(comment, "加签 "+approver)})
	inst.Revision++
	return nil
}

// Transfer 转办：把当前审批节点的待办转给另一个人。该节点此后的审批人集合
// 整组替换为受让人（all 模式等于把会签改单人），转办人自己随即失去审批权；
// 已投出的票保留——受让人接管的是「剩余的审批」，不是从零重签。
func Transfer(def Definition, inst *Instance, actor, to, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	to = strings.TrimSpace(to)
	if to == "" {
		return eErr(nil, "flowlite.engine.transfer_required")
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	if !canAct(effectiveApprovers(node, inst), actor) {
		return eErr(ErrNotApprover, "flowlite.engine.not_approver", actor, nodeName(node))
	}
	if inst.ReplacedApprovers == nil {
		inst.ReplacedApprovers = map[string][]string{}
	}
	inst.ReplacedApprovers[node.Key] = []string{to}
	inst.History = append(inst.History, Event{At: now, Node: node.Key, Actor: actor, Action: ActionTransfer, Comment: trimComment(comment, "转办给 "+to)})
	inst.Revision++
	return nil
}

// Delegate 委派：把 actor 在当前节点的一票临时交给 to 代审（钉钉/飞书口径）。
// to 审批（同意或否决）时委托人的票同步记下，委派关系随即消除；在 to 表态前，
// actor 对该节点失去直接表决权，也不能再叠加委派。已表态的人不能委派。
func Delegate(def Definition, inst *Instance, actor, to, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	to = strings.TrimSpace(to)
	if to == "" {
		return eErr(nil, "flowlite.engine.delegate_required")
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	if !canAct(effectiveApprovers(node, inst), actor) {
		return eErr(ErrNotApprover, "flowlite.engine.not_approver", actor, nodeName(node))
	}
	if to == actor {
		return eErr(nil, "flowlite.engine.delegate_self")
	}
	if inst.Votes[node.Key] != nil && inst.Votes[node.Key][actor] != "" {
		return eErr(nil, "flowlite.engine.already_voted_delegate")
	}
	if pending := delegatingTo(inst, node.Key, actor); pending != "" {
		return eErr(nil, "flowlite.engine.delegated_pending", pending)
	}
	if inst.Delegated == nil {
		inst.Delegated = map[string]map[string]string{}
	}
	if inst.Delegated[node.Key] == nil {
		inst.Delegated[node.Key] = map[string]string{}
	}
	inst.Delegated[node.Key][to] = actor
	inst.History = append(inst.History, Event{At: now, Node: node.Key, Actor: actor, Action: ActionDelegate, Comment: trimComment(comment, "委派给 "+to)})
	inst.Revision++
	return nil
}

// ReduceSign 减签：把还没表态的审批人移出当前节点（加签的逆操作）。
// 加签进来的人直接从加签名单摘除；节点定义自带的人记入减签名单，取有效审批人时排除。
// 已表态的人不能减（票已落定，减掉会改变已完成投票的语义），也不能减掉唯一审批人。
func ReduceSign(def Definition, inst *Instance, actor, target, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	target = strings.TrimSpace(target)
	if target == "" {
		return eErr(nil, "flowlite.engine.reduce_required")
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	approvers := effectiveApprovers(node, inst)
	if len(approvers) == 0 {
		return eErr(nil, "flowlite.engine.reduce_no_approver")
	}
	if !canAct(approvers, actor) {
		return eErr(ErrNotApprover, "flowlite.engine.not_approver", actor, nodeName(node))
	}
	if !contains(approvers, target) {
		return eErr(nil, "flowlite.engine.reduce_not_in", target)
	}
	if inst.Votes[node.Key] != nil && inst.Votes[node.Key][target] != "" {
		return eErr(nil, "flowlite.engine.reduce_already_voted", target)
	}
	if len(approvers) == 1 {
		return eErr(nil, "flowlite.engine.reduce_only_one")
	}
	removed := false
	for i, a := range inst.ExtraApprovers[node.Key] {
		if a == target {
			inst.ExtraApprovers[node.Key] = append(inst.ExtraApprovers[node.Key][:i], inst.ExtraApprovers[node.Key][i+1:]...)
			removed = true
			break
		}
	}
	if !removed {
		if inst.RemovedApprovers == nil {
			inst.RemovedApprovers = map[string][]string{}
		}
		if !contains(inst.RemovedApprovers[node.Key], target) {
			inst.RemovedApprovers[node.Key] = append(inst.RemovedApprovers[node.Key], target)
		}
	}
	// 被减掉的恰好是某个委派的被委派人时，委派一并消除
	if inst.Delegated != nil && inst.Delegated[node.Key] != nil {
		delete(inst.Delegated[node.Key], target)
	}
	inst.History = append(inst.History, Event{At: now, Node: node.Key, Actor: actor, Action: ActionReduceSign, Comment: trimComment(comment, "减签 "+target)})
	inst.Revision++
	return nil
}

// Rollback 回退：把 token 退回某个审批节点，清除该节点及其下游的投票与完成标记，
// 使其可重新审批。只允许回退到审批节点。是否允许某个人回退由宿主鉴权决定。
func Rollback(def Definition, inst *Instance, actor, toNode, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	toNode = strings.TrimSpace(toNode)
	if toNode == "" {
		return eErr(nil, "flowlite.engine.fallback_target_required")
	}
	target, ok := nodeMap(def)[toNode]
	if !ok {
		return eErr(ErrUnknownNode, "flowlite.engine.unknown_node", toNode)
	}
	if target.Kind != KindApproval {
		return eErr(nil, "flowlite.engine.fallback_not_approval", toNode)
	}
	down := reachable(def, toNode)
	for key := range down {
		delete(inst.Votes, key)
		delete(inst.ExtraApprovers, key)
		delete(inst.ReplacedApprovers, key)
		delete(inst.RemovedApprovers, key)
		delete(inst.Delegated, key)
	}
	inst.Done = removeKeys(inst.Done, down)
	inst.Current = []string{toNode}
	inst.History = append(inst.History, Event{At: now, Node: toNode, Actor: actor, Action: ActionRollback, Comment: comment})
	inst.Revision++
	return autoAdvance(def, inst)
}

// Escalate 超时升级：把当前审批节点让给其 EscalateTo 指定的节点（通常更高级别），
// 并清除目标节点的历史投票。可由调用方定时扫描超时实例触发。
func Escalate(def Definition, inst *Instance, actor, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	node, err := activeApproval(def, inst)
	if err != nil {
		return err
	}
	target := strings.TrimSpace(node.EscalateTo)
	if target == "" {
		return eErr(ErrNoEscalateTarget, "flowlite.engine.no_escalate_target", nodeName(node))
	}
	if _, ok := nodeMap(def)[target]; !ok {
		return eErr(ErrUnknownNode, "flowlite.engine.unknown_node", target)
	}
	inst.Done = appendUnique(inst.Done, node.Key)
	inst.Done = removeKey(inst.Done, target)
	delete(inst.Votes, target)
	delete(inst.ExtraApprovers, target)
	delete(inst.ReplacedApprovers, target)
	inst.Current = []string{target}
	inst.History = append(inst.History, Event{At: now, Node: target, Actor: actor, Action: ActionEscalate, Comment: comment})
	inst.Revision++
	return autoAdvance(def, inst)
}

// Withdraw 撤回：提交人把运行中的实例置为 cancelled。
func Withdraw(inst *Instance, actor, comment string, now time.Time) error {
	if err := requireRunning(inst); err != nil {
		return err
	}
	if strings.TrimSpace(actor) == "" {
		return eErr(nil, "flowlite.engine.cancel_actor_required")
	}
	inst.Status = StatusCancelled
	inst.History = append(inst.History, Event{At: now, Node: currentLabel(inst), Actor: actor, Action: ActionWithdraw, Comment: comment})
	inst.Revision++
	return nil
}

// currentLabel 取当前活动节点标签（撤回历史用；引擎不感知定义时退化为逗号拼接）。
func currentLabel(inst *Instance) string {
	return strings.Join(dedup(inst.Current), ",")
}

// IsActiveApprover 报告 actor 是否是当前活动审批节点的审批人（空审批人 = 公开任务）。
// 供宿主在展示层判断「能不能点同意」；真正的强制校验在 Approve/Reject 内部。
func IsActiveApprover(def Definition, inst *Instance, actor string) bool {
	if inst == nil || inst.Status != StatusRunning {
		return false
	}
	idx := nodeMap(def)
	for _, key := range dedup(inst.Current) {
		n, ok := idx[key]
		if !ok || n.Kind != KindApproval {
			continue
		}
		if canAct(effectiveApprovers(n, inst), actor) {
			return true
		}
	}
	return false
}

// OverdueApprovals 返回当前待审批节点里「已超过 TimeoutMinutes 且配置了升级目标」的节点。
// since 通常是实例最后一次变更时间；由宿主定时调用，再对返回的实例执行 Escalate。
func OverdueApprovals(def Definition, inst *Instance, since, now time.Time) []Node {
	if inst == nil || inst.Status != StatusRunning {
		return nil
	}
	idx := nodeMap(def)
	var out []Node
	for _, key := range dedup(inst.Current) {
		n, ok := idx[key]
		if !ok || n.Kind != KindApproval {
			continue
		}
		if n.TimeoutMinutes <= 0 || strings.TrimSpace(n.EscalateTo) == "" {
			continue
		}
		if time.Duration(n.TimeoutMinutes)*time.Minute <= now.Sub(since) {
			out = append(out, n)
		}
	}
	return out
}
