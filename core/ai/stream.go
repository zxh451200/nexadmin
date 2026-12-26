package ai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// streamChunk 是上游 SSE 单个 data 行的增量载荷（OpenAI 兼容 chat.completion.chunk）。
type streamChunk struct {
	Choices []struct {
		Delta struct {
			Role      string `json:"role"`
			Content   string `json:"content"`
			ToolCalls []struct {
				Index    int    `json:"index"`
				ID       string `json:"id"`
				Type     string `json:"type"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"delta"`
		Finish *string `json:"finish_reason"`
	} `json:"choices"`
	Usage *struct {
		Prompt     int `json:"prompt_tokens"`
		Completion int `json:"completion_tokens"`
		Total      int `json:"total_tokens"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// finishCompletion 对一轮补全的最终消息做与 conversation 一致的收尾校验：
// finish_reason 只认 stop / tool_calls；tool_calls 与 finish 互相印证；
// 空回复按坏输出拒绝。上游没给用量时保持零值——Run 的「信封字节 + 消息字节」
// 计费兜底仍会把消耗算进预算。
func finishCompletion(msg Message, finish string, prompt, completion, total int) (Message, *Result, error) {
	if prompt < 0 || completion < 0 || total < 0 {
		return Message{}, nil, ErrBadOutput
	}
	usage := &Result{Content: msg.Content, FinishReason: finish,
		PromptTokens: prompt, CompletionTokens: completion, TotalTokens: total}
	if usage.TotalTokens < usage.PromptTokens+usage.CompletionTokens {
		usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	}
	if finish != "stop" && finish != "tool_calls" {
		return Message{}, usage, ErrBadOutput
	}
	if (finish == "tool_calls") != (len(msg.ToolCalls) != 0) {
		return Message{}, usage, ErrBadOutput
	}
	if len(msg.ToolCalls) == 0 && strings.TrimSpace(msg.Content) == "" {
		return Message{}, usage, ErrBadOutput
	}
	return msg, usage, nil
}

// conversationStream 与 conversation 同载荷同校验，但请求上游 SSE：内容增量实时回调
// onDelta（在读流的那条 goroutine 上执行，回调里可直接写下游响应）；结束后返回与
// conversation 相同形状的完整消息与用量（stream_options.include_usage）。上游忽略
// stream 参数返回整段 JSON 时退化为一次性回调完整内容，行为与 conversation 对齐。
func (c *Client) conversationStream(ctx context.Context, cfg Config, payload any, onDelta func(string)) (Message, *Result, error) {
	body, err := json.Marshal(payload)
	if err != nil || len(body) > 512<<10 {
		return Message{}, nil, ErrInputTooLong
	}
	ctx, cancel := context.WithTimeout(ctx, cfg.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.endpoint("chat/completions"), bytes.NewReader(body))
	if err != nil {
		return Message{}, nil, ErrUpstream
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	if cfg.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIKey)
	}
	client := *c.httpClient(cfg)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return Message{}, nil, classify(ctx, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return Message{}, nil, fmt.Errorf("%w: status %d", ErrUpstream, resp.StatusCode) // 不带响应体
	}
	if ct := resp.Header.Get("Content-Type"); !strings.Contains(ct, "text/event-stream") {
		// 兼容不支持 SSE 的网关：按整段 JSON 读，等价 conversation。
		raw, err := io.ReadAll(io.LimitReader(resp.Body, maxRespBytes+1))
		if err != nil {
			return Message{}, nil, classify(ctx, err)
		}
		if len(raw) > maxRespBytes {
			return Message{}, nil, ErrBadOutput
		}
		var data struct {
			Choices []struct {
				Message Message `json:"message"`
				Finish  string  `json:"finish_reason"`
			} `json:"choices"`
			Usage struct {
				Prompt     int `json:"prompt_tokens"`
				Completion int `json:"completion_tokens"`
				Total      int `json:"total_tokens"`
			} `json:"usage"`
		}
		if json.Unmarshal(raw, &data) != nil || len(data.Choices) != 1 {
			return Message{}, nil, ErrBadOutput
		}
		ch := data.Choices[0]
		if onDelta != nil && ch.Message.Content != "" {
			onDelta(ch.Message.Content)
		}
		return finishCompletion(ch.Message, ch.Finish, data.Usage.Prompt, data.Usage.Completion, data.Usage.Total)
	}
	var content strings.Builder
	merged := map[int]*ToolCall{}
	var order []int
	finish := ""
	var usage struct{ prompt, completion, total int }
	sc := bufio.NewScanner(io.LimitReader(resp.Body, maxRespBytes+1))
	sc.Buffer(make([]byte, 0, 64<<10), 512<<10)
	counted := 0
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		counted += len(line)
		if counted > maxRespBytes {
			return Message{}, nil, ErrBadOutput
		}
		if line == "" || strings.HasPrefix(line, ":") {
			continue
		}
		data, ok := strings.CutPrefix(line, "data:")
		if !ok {
			continue // event: id: retry: 等与载荷无关的行
		}
		data = strings.TrimSpace(data)
		if data == "[DONE]" {
			break
		}
		var chunk streamChunk
		if json.Unmarshal([]byte(data), &chunk) != nil {
			return Message{}, nil, ErrBadOutput
		}
		if chunk.Error != nil {
			return Message{}, nil, fmt.Errorf("%w: stream error", ErrUpstream) // 不透传上游报文
		}
		for _, ch := range chunk.Choices {
			if ch.Delta.Content != "" {
				counted += len(ch.Delta.Content)
				if counted > maxRespBytes {
					return Message{}, nil, ErrBadOutput
				}
				content.WriteString(ch.Delta.Content)
				if onDelta != nil {
					onDelta(ch.Delta.Content)
				}
			}
			for _, tc := range ch.Delta.ToolCalls {
				slot, ok := merged[tc.Index]
				if !ok {
					slot = &ToolCall{Type: "function"}
					merged[tc.Index] = slot
					order = append(order, tc.Index)
				}
				if tc.ID != "" {
					slot.ID = tc.ID
				}
				if tc.Type != "" {
					slot.Type = tc.Type
				}
				slot.Function.Name += tc.Function.Name
				slot.Function.Arguments += tc.Function.Arguments
			}
			if ch.Finish != nil && *ch.Finish != "" {
				finish = *ch.Finish
			}
		}
		if chunk.Usage != nil {
			usage.prompt, usage.completion, usage.total = chunk.Usage.Prompt, chunk.Usage.Completion, chunk.Usage.Total
		}
	}
	if err := sc.Err(); err != nil {
		return Message{}, nil, classify(ctx, err)
	}
	msg := Message{Role: "assistant", Content: content.String()}
	for _, idx := range order {
		call := merged[idx]
		if call.ID != "" && call.Function.Name != "" {
			msg.ToolCalls = append(msg.ToolCalls, *call)
		}
	}
	return finishCompletion(msg, finish, usage.prompt, usage.completion, usage.total)
}
