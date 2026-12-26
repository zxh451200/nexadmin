package assistant

import (
	"context"
	"strings"
	"testing"

	coreai "nexadmin/core/ai"
	"nexadmin/core/mcp"
)

func TestAssistantConversationHelpers(t *testing.T) {
	good := strings.Repeat("a", 32)
	if !validConversationID(good) {
		t.Fatal("valid 32-char lowercase hex id rejected")
	}
	for _, id := range []string{"", "short", strings.Repeat("a", 31), strings.Repeat("a", 33), strings.Repeat("A", 32), strings.Repeat("g", 32)} {
		if validConversationID(id) {
			t.Errorf("validConversationID(%q) = true", id)
		}
	}
	if got := conversationKeyID("assistant:tenant:user:conversation:abc"); got != "abc" {
		t.Errorf("conversationKeyID = %q", got)
	}
	if got := conversationKeyID("assistant:tenant:user"); got != "" {
		t.Errorf("conversationKeyID without marker = %q", got)
	}

	if !plainHistory(nil) {
		t.Fatal("empty history should be valid")
	}
	if !plainHistory([]coreai.Message{
		{Role: "user", Content: "hi"},
		{Role: "assistant", Content: "hello"},
	}) {
		t.Fatal("plain user/assistant history should be valid")
	}
	badHistory := [][]coreai.Message{
		{{Role: "user", Content: "hi"}},
		{{Role: "assistant", Content: "hi"}, {Role: "user", Content: "ok"}},
		{{Role: "user", Content: "hi"}, {Role: "user", Content: "ok"}},
		{{Role: "user", Content: "hi"}, {Role: "assistant", Content: "ok", ToolCalls: []coreai.ToolCall{{ID: "1"}}}},
		{{Role: "user", Content: "hi"}, {Role: "assistant", Content: "ok", ToolCallID: "call"}},
		{{Role: "user", Content: string([]byte{0xff})}, {Role: "assistant", Content: "ok"}},
		{{Role: "user", Content: strings.Repeat("x", maxHistory)}, {Role: "assistant", Content: "ok"}},
	}
	for i, msgs := range badHistory {
		if plainHistory(msgs) {
			t.Errorf("bad history %d unexpectedly valid", i)
		}
	}

	pairs := make([]coreai.Message, 16)
	for i := range pairs {
		role := "user"
		if i%2 == 1 {
			role = "assistant"
		}
		pairs[i] = coreai.Message{Role: role, Content: "x"}
	}
	trimmed := trimHistory(pairs)
	if len(trimmed) != 12 || trimmed[0].Role != "user" {
		t.Fatalf("trimHistory len=%d first=%q", len(trimmed), trimmed[0].Role)
	}
	if trimmed := trimHistory(nil); len(trimmed) != 0 {
		t.Fatalf("trimHistory(nil) = %v", trimmed)
	}
	if got := historyBytes([]coreai.Message{{Role: "user", Content: "x"}}); got != len(`[{"role":"user","content":"x"}]`) {
		t.Fatalf("historyBytes = %d", got)
	}

	if _, err := newID(); err != nil {
		t.Fatalf("newID: %v", err)
	}
	id, err := newID()
	if err != nil || len(id) != 32 || !validConversationID(id) {
		t.Fatalf("newID = %q, %v", id, err)
	}
}

func TestAssistantResumeState(t *testing.T) {
	valid := resumeState{
		Binding: "bot:binding",
		Count:   1,
		Messages: []coreai.Message{
			{Role: "assistant", ToolCalls: []coreai.ToolCall{{ID: "call-1", Function: coreai.FunctionCall{Name: "message_mark_read"}}}},
		},
		User:         coreai.Message{Role: "user", Content: "continue"},
		Confirmation: mcp.WriteConfirmation{ID: "confirm-1"},
	}
	if !valid.valid() {
		t.Fatal("valid resume state rejected")
	}
	cases := []struct {
		name   string
		mutate func(*resumeState)
	}{
		{"empty binding", func(p *resumeState) { p.Binding = "" }},
		{"zero count", func(p *resumeState) { p.Count = 0 }},
		{"too many attempts", func(p *resumeState) { p.Count = 4 }},
		{"no messages", func(p *resumeState) { p.Messages = nil }},
		{"user role not user", func(p *resumeState) { p.User.Role = "assistant" }},
		{"missing confirmation", func(p *resumeState) { p.Confirmation = mcp.WriteConfirmation{} }},
		{"last not assistant", func(p *resumeState) { p.Messages[0].Role = "user" }},
		{"no tool call", func(p *resumeState) { p.Messages[0].ToolCalls = nil }},
		{"two tool calls", func(p *resumeState) {
			p.Messages[0].ToolCalls = append(p.Messages[0].ToolCalls, p.Messages[0].ToolCalls[0])
		}},
		{"empty tool call id", func(p *resumeState) { p.Messages[0].ToolCalls[0].ID = "" }},
		{"wrong tool", func(p *resumeState) { p.Messages[0].ToolCalls[0].Function.Name = "other" }},
	}
	for _, c := range cases {
		p := valid
		p.Messages = append([]coreai.Message(nil), valid.Messages...)
		p.Messages[0].ToolCalls = append([]coreai.ToolCall(nil), valid.Messages[0].ToolCalls...)
		c.mutate(&p)
		if p.valid() {
			t.Errorf("%s unexpectedly valid", c.name)
		}
	}

	// Identity helpers fail closed without context claims/tenant.
	if who, key, err := identity(context.Background()); err == nil || who.UserID != "" || key != "" {
		t.Fatalf("identity(empty) = %+v, %q, %v", who, key, err)
	}
}
