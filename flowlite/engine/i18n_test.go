package engine

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/nexadmin/flowlite/i18n"
)

func TestEngineErrorsLocalizeByContext(t *testing.T) {
	en := i18n.WithLang(context.Background(), "en-US")

	// 定义不合法：渲染成英文，errors.Is 仍命中哨兵
	bad := Definition{Key: "bad", Start: "start", Nodes: []Node{{Key: "start", Kind: KindStart}}}
	_, err := Start(bad, nil, "u1", time.Now())
	if !errors.Is(err, ErrInvalidDefinition) {
		t.Fatalf("应满足 ErrInvalidDefinition: %v", err)
	}
	got := i18n.Render(en, err)
	if !strings.Contains(got, "Invalid flow definition:") || strings.Contains(got, "不合法") {
		t.Fatalf("英文渲染不符: %q", got)
	}
	// 默认 Error() 仍是中文，方便中文环境日志阅读
	if !strings.Contains(err.Error(), "流程定义不合法") {
		t.Fatalf("默认语言应保留中文: %q", err.Error())
	}

	// 非审批人操作
	inst, err := Start(approvalFlow(), nil, "alice", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	err = Approve(approvalFlow(), inst, "mallory", "ok", time.Now())
	if !errors.Is(err, ErrNotApprover) {
		t.Fatalf("应满足 ErrNotApprover: %v", err)
	}
	if got := i18n.Render(en, err); got != "User mallory is not an approver of node 主管审批" {
		t.Fatalf("英文审批人错误: %q", got)
	}

	// XML 导入错误
	_, err = ImportXML(`<definitions><process id="p"><taskService id="s"/></process></definitions>`)
	if err == nil || !errors.Is(err, ErrInvalidDefinition) {
		t.Fatalf("期望 ErrInvalidDefinition，实得 %v", err)
	}
	if got := i18n.Render(en, err); !strings.Contains(got, "Unsupported BPMN element") {
		t.Fatalf("英文 XML 错误: %q", got)
	}
}

func TestValidateContextLanguage(t *testing.T) {
	def := Definition{Key: "", Nodes: []Node{{Key: "a", Kind: KindStart}}}
	zh := Validate(def)
	en := ValidateContext(i18n.WithLang(context.Background(), "en-US"), def)
	if len(zh) == 0 || len(en) != len(zh) {
		t.Fatalf("两种语言条数应一致: %v vs %v", zh, en)
	}
	for i := range en {
		if strings.Contains(en[i], "流程") || strings.Contains(en[i], "节点") {
			t.Errorf("第 %d 条英文校验仍含中文: %q", i, en[i])
		}
	}
}
