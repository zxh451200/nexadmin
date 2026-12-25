package engine

import (
	"context"
	"strings"

	"github.com/nexadmin/flowlite/i18n"
)

// Validate 校验流程定义的完整性，返回全部问题（默认语言文案，空切片表示合法）。
// 需要按请求语言返回校验列表时用 ValidateContext；调用方若要返回错误对象，
// 优先用 ErrInvalidDefinitionFor，它保留多语言与哨兵错误语义。
//
// 校验覆盖：节点/连线引用、唯一开始事件、结束事件无出边、非结束节点有出边、
// 审批模式与审批人、升级目标、排他网关默认分支、从开始节点可达。
func Validate(def Definition) []string {
	issues := validateIssues(def)
	out := make([]string, len(issues))
	for i, e := range issues {
		out[i] = e.Error()
	}
	return out
}

// ValidateContext 按 ctx 中的语言（i18n.WithLang）渲染问题列表。
func ValidateContext(ctx context.Context, def Definition) []string {
	issues := validateIssues(def)
	out := make([]string, len(issues))
	for i, e := range issues {
		out[i] = i18n.T(ctx, e.Key, e.Args...)
	}
	return out
}

// ErrInvalidDefinitionFor 返回「定义不合法」的 i18n 错误：errors.Is(err, ErrInvalidDefinition)
// 为 true，Error() 用默认语言渲染，i18n.Render(ctx, err) 用 ctx 语言渲染。
func ErrInvalidDefinitionFor(def Definition) error {
	return invalidDefErr(validateIssues(def))
}

func invalidDefErr(issues []*i18n.Error) error {
	items := make([]error, len(issues))
	for i, e := range issues {
		items[i] = e
	}
	return (&i18n.Error{Key: "flowlite.engine.invalid_definition", Args: []any{i18n.List{Items: items, Sep: "; "}}}).WithCause(ErrInvalidDefinition)
}

func issue(key string, args ...any) *i18n.Error { return i18n.New(key, args...) }

func validateIssues(def Definition) []*i18n.Error {
	var errs []*i18n.Error
	if strings.TrimSpace(def.Key) == "" {
		errs = append(errs, issue("flowlite.validate.key_required"))
	}
	if len(def.Nodes) == 0 {
		return append(errs, issue("flowlite.validate.need_node"))
	}
	idx := make(map[string]Node, len(def.Nodes))
	for _, n := range def.Nodes {
		key := strings.TrimSpace(n.Key)
		if key == "" {
			errs = append(errs, issue("flowlite.validate.node_key_required"))
			continue
		}
		if _, dup := idx[key]; dup {
			errs = append(errs, issue("flowlite.validate.node_key_duplicate", key))
			continue
		}
		idx[key] = n
	}
	startCount := 0
	for _, n := range def.Nodes {
		if strings.TrimSpace(n.Key) == "" {
			continue
		}
		switch n.Kind {
		case KindStart:
			startCount++
		case KindApproval, KindExclusive, KindEnd:
		default:
			errs = append(errs, issue("flowlite.validate.node_kind_invalid", n.Key, n.Kind))
		}
		if n.Kind == KindApproval {
			if m := modeOf(n); m != ModeAny && m != ModeAll {
				errs = append(errs, issue("flowlite.validate.node_mode_invalid", n.Key, n.Mode))
			}
			if t := strings.TrimSpace(n.EscalateTo); t != "" {
				if _, ok := idx[t]; !ok {
					errs = append(errs, issue("flowlite.validate.escalate_target_missing", n.Key, t))
				} else if idx[t].Kind != KindApproval {
					errs = append(errs, issue("flowlite.validate.escalate_target_not_approval", n.Key, t))
				}
			}
			if n.TimeoutMinutes < 0 {
				errs = append(errs, issue("flowlite.validate.timeout_negative", n.Key))
			}
			for _, a := range n.Approvers {
				if strings.TrimSpace(a) == "" {
					errs = append(errs, issue("flowlite.validate.approver_empty", n.Key))
					break
				}
			}
		}
	}
	if startCount != 1 {
		errs = append(errs, issue("flowlite.validate.start_count", startCount))
	}
	if strings.TrimSpace(def.Start) == "" {
		errs = append(errs, issue("flowlite.validate.start_unspecified"))
	} else if n, ok := idx[def.Start]; !ok {
		errs = append(errs, issue("flowlite.validate.start_not_found", def.Start))
	} else if n.Kind != KindStart {
		errs = append(errs, issue("flowlite.validate.start_not_start_kind", def.Start))
	}

	endCount := 0
	for _, n := range def.Nodes {
		if n.Kind == KindEnd {
			endCount++
		}
	}
	if endCount == 0 {
		errs = append(errs, issue("flowlite.validate.end_required"))
	}

	seenEdge := make(map[string]bool, len(def.Edges))
	for _, e := range def.Edges {
		from, okFrom := idx[e.From]
		if !okFrom {
			errs = append(errs, issue("flowlite.validate.edge_from_missing", e.From))
		}
		to, okTo := idx[e.To]
		if !okTo {
			errs = append(errs, issue("flowlite.validate.edge_to_missing", e.To))
		}
		sig := e.From + "\x00" + e.To + "\x00" + e.When
		if seenEdge[sig] {
			errs = append(errs, issue("flowlite.validate.edge_duplicate", e.From, e.To))
		}
		seenEdge[sig] = true
		if okFrom && from.Kind == KindEnd {
			errs = append(errs, issue("flowlite.validate.end_has_outgoing", e.From))
		}
		if okTo && to.Kind == KindStart {
			errs = append(errs, issue("flowlite.validate.start_has_incoming", e.To))
		}
	}
	for _, n := range def.Nodes {
		if strings.TrimSpace(n.Key) == "" {
			continue
		}
		edges := outEdges(def, n.Key)
		if n.Kind != KindEnd && len(edges) == 0 {
			errs = append(errs, issue("flowlite.validate.node_no_outgoing", n.Key))
		}
		if n.Kind != KindExclusive {
			continue
		}
		if len(edges) == 0 {
			continue
		}
		hasDefault := false
		for _, e := range edges {
			if strings.TrimSpace(e.When) == "" {
				hasDefault = true
			}
		}
		if !hasDefault {
			errs = append(errs, issue("flowlite.validate.gateway_no_default", n.Key))
		}
	}

	if def.Start != "" {
		if _, ok := idx[def.Start]; ok {
			reach := reachable(def, def.Start)
			for _, n := range def.Nodes {
				if strings.TrimSpace(n.Key) == "" {
					continue
				}
				if !reach[n.Key] {
					errs = append(errs, issue("flowlite.validate.node_unreachable", n.Key))
				}
			}
		}
	}
	return errs
}
