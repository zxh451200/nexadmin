package im

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"nexadmin/core/response"
)

func requireIMErrorKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("expected error key %q, got %q", key, re.Key)
	}
}

func TestIMNormalizeSettings(t *testing.T) {
	def := DefaultSettings()
	if def.BusinessHours || def.HoursStart != "09:00" || def.HoursEnd != "18:00" ||
		def.Timezone != "Asia/Shanghai" || strings.Join(intStrings(def.Workdays), ",") != "1,2,3,4,5" {
		t.Fatalf("DefaultSettings = %+v", def)
	}

	st := Settings{
		HoursStart: " 08:30 ", HoursEnd: " \t", Timezone: "  ",
		Workdays: []int{5, 1, 5, 0, 8, 3},
	}
	normalizeSettings(&st)
	if st.HoursStart != "08:30" || st.HoursEnd != "18:00" || st.Timezone != "Asia/Shanghai" ||
		strings.Join(intStrings(st.Workdays), ",") != "1,3,5" {
		t.Fatalf("normalized settings = %+v", st)
	}
	empty := Settings{HoursStart: " ", HoursEnd: "", Timezone: ""}
	normalizeSettings(&empty)
	if empty.HoursStart != "09:00" || empty.HoursEnd != "18:00" || empty.Timezone != "Asia/Shanghai" || len(empty.Workdays) != 0 {
		t.Fatalf("empty settings normalized = %+v", empty)
	}
}

func intStrings(in []int) []string {
	out := make([]string, len(in))
	for i, v := range in {
		out[i] = string(rune('0' + v))
	}
	return out
}

func TestIMSaveSettingsValidation(t *testing.T) {
	s := &Service{}
	bad := []Settings{
		{HoursStart: "99:99"},
		{HoursEnd: "99:99"},
		{Timezone: "Mars/Olympus_Mons"},
		{BusinessHours: true, Workdays: []int{0, 8}},
		{InviteDelay: -1},
		{InviteDelay: 601},
		{RetentionDays: -1},
		{RetentionDays: 3651},
	}
	for i, in := range bad {
		if _, err := s.SaveSettings(context.Background(), in); err != nil {
			requireIMErrorKey(t, err, "im.settings_invalid")
		} else {
			t.Errorf("bad settings %d accepted: %+v", i, in)
		}
	}
}

func TestIMWordsAndMaskBanned(t *testing.T) {
	words := normalizeWords([]string{" Secret ", "secret", "", "  ", "秘密", strings.Repeat("a", 40)})
	if len(words) != 3 || words[0] != "Secret" || words[1] != "秘密" || words[2] != strings.Repeat("a", 32) {
		t.Fatalf("normalizeWords = %#v", words)
	}
	many := make([]string, 0, 120)
	for i := 0; i < 120; i++ {
		many = append(many, "w"+string(rune('0'+i%10))+string(rune('a'+i/10)))
	}
	if got := normalizeWords(many); len(got) != 100 {
		t.Fatalf("normalizeWords cap = %d", len(got))
	}

	if got := maskBanned("Hello Secret and SECRET", []string{"secret"}); got != "Hello ****** and ******" {
		t.Fatalf("maskBanned case = %q", got)
	}
	if got := maskBanned("这是违禁词，违禁词！", []string{"违禁词"}); got != "这是***，***！" {
		t.Fatalf("maskBanned CJK = %q", got)
	}
	if got := maskBanned("unchanged", []string{"", "  ", "missing"}); got != "unchanged" {
		t.Fatalf("maskBanned no-op = %q", got)
	}
	if got := maskBanned("aaaa", []string{"aa"}); got != "****" {
		t.Fatalf("maskBanned repeated = %q", got)
	}
}

func TestIMOnlineAt(t *testing.T) {
	off := Settings{BusinessHours: false}
	if !off.OnlineAt(time.Date(2026, 1, 4, 3, 0, 0, 0, time.UTC)) {
		t.Fatal("BusinessHours=false should always be online")
	}

	hours := Settings{
		BusinessHours: true, Timezone: "UTC", Workdays: []int{1, 2, 3, 4, 5},
		HoursStart: "09:00", HoursEnd: "18:00",
	}
	cases := []struct {
		at   time.Time
		want bool
	}{
		{time.Date(2026, 1, 5, 8, 59, 59, 0, time.UTC), false}, // Monday before open
		{time.Date(2026, 1, 5, 9, 0, 0, 0, time.UTC), true},    // Monday open boundary
		{time.Date(2026, 1, 5, 17, 59, 59, 0, time.UTC), true}, // Monday before close
		{time.Date(2026, 1, 5, 18, 0, 0, 0, time.UTC), false},  // Monday close boundary
		{time.Date(2026, 1, 10, 10, 0, 0, 0, time.UTC), false}, // Saturday
		{time.Date(2026, 1, 12, 10, 0, 0, 0, time.UTC), true},  // next Monday
	}
	for _, c := range cases {
		if got := hours.OnlineAt(c.at); got != c.want {
			t.Errorf("OnlineAt(%s) = %v, want %v", c.at.Format(time.RFC3339), got, c.want)
		}
	}

	overnight := Settings{
		BusinessHours: true, Timezone: "UTC", Workdays: []int{1},
		HoursStart: "22:00", HoursEnd: "02:00",
	}
	for _, c := range []struct {
		at   time.Time
		want bool
	}{
		{time.Date(2026, 1, 5, 1, 0, 0, 0, time.UTC), true},
		{time.Date(2026, 1, 5, 12, 0, 0, 0, time.UTC), false},
		{time.Date(2026, 1, 5, 22, 0, 0, 0, time.UTC), true},
		{time.Date(2026, 1, 5, 1, 59, 0, 0, time.UTC), true},
		{time.Date(2026, 1, 5, 2, 0, 0, 0, time.UTC), false},
		{time.Date(2026, 1, 6, 1, 0, 0, 0, time.UTC), false}, // Tuesday not a workday
	} {
		if got := overnight.OnlineAt(c.at); got != c.want {
			t.Errorf("overnight OnlineAt(%s) = %v, want %v", c.at.Format(time.RFC3339), got, c.want)
		}
	}

	if _, ok := clockMinutes("09:30"); !ok {
		t.Fatal("clockMinutes valid failed")
	}
	for _, in := range []string{"25:00", "09:60", "09:30:00", "bad"} {
		if _, ok := clockMinutes(in); ok {
			t.Errorf("clockMinutes(%q) should fail", in)
		}
	}
}

func TestIMHubAndStreamTickets(t *testing.T) {
	h := newHub()
	ch, cancel := h.subscribe("conv-1")
	if cap(ch) != 8 {
		t.Fatalf("subscribe buffer = %d", cap(ch))
	}
	h.publish("conv-1", []byte("hello"))
	if got := string(<-ch); got != "hello" {
		t.Fatalf("published = %q", got)
	}

	// 取消幂等且关闭通道；取消后发布不 panic。
	cancel()
	cancel()
	if _, ok := <-ch; ok {
		t.Fatal("cancel should close subscriber channel")
	}
	h.publish("conv-1", []byte("after-cancel"))

	// 多个订阅者都会收到；缓冲满后多余消息被丢弃，发布不阻塞。
	a, cancelA := h.subscribe("conv-2")
	b, cancelB := h.subscribe("conv-2")
	for i := 0; i < 12; i++ {
		h.publish("conv-2", []byte("msg"))
	}
	for name, c := range map[string]<-chan []byte{"a": a, "b": b} {
		for i := 0; i < 8; i++ {
			if got := string(<-c); got != "msg" {
				t.Fatalf("%s subscriber msg %d = %q", name, i, got)
			}
		}
		select {
		case extra := <-c:
			t.Fatalf("%s subscriber received overflow message %q", name, extra)
		default:
		}
	}
	cancelB()
	cancelA()
	// 测试内仍可读取消后的 map，确认空会话已清理。
	h.mu.RLock()
	_, exists := h.subs["conv-2"]
	h.mu.RUnlock()
	if exists {
		t.Fatal("empty conversation should be removed from hub")
	}

	tickets := newStreamTicket(time.Hour)
	tok := tickets.issue()
	if len(tok) != 64 {
		t.Fatalf("stream ticket length = %d, want 64", len(tok))
	}
	if !tickets.take(tok) {
		t.Fatal("first take should succeed")
	}
	if tickets.take(tok) {
		t.Fatal("ticket must be single use")
	}
	if tickets.take("") || tickets.take("bogus") {
		t.Fatal("empty/unknown ticket must fail")
	}
	tok2 := tickets.issue()
	if tok2 == tok || len(tok2) != 64 {
		t.Fatalf("second ticket = %q", tok2)
	}
	if !tickets.take(tok2) {
		t.Fatal("second ticket should work")
	}

	expired := newStreamTicket(-time.Second)
	bad := expired.issue()
	if expired.take(bad) {
		t.Fatal("expired ticket should fail")
	}
	tok3 := tickets.issue()
	tickets.mu.Lock()
	tickets.tickets[tok3] = time.Now().Add(-time.Second)
	tickets.mu.Unlock()
	_ = tickets.issue() // issue 内 prune 会清掉过期项
	tickets.mu.Lock()
	_, stillThere := tickets.tickets[tok3]
	tickets.mu.Unlock()
	if stillThere {
		t.Fatal("prune should remove expired ticket")
	}
}

func TestIMAttachmentRules(t *testing.T) {
	ceil := attachmentCeilingsFor(context.Background())
	if ceil.image != attachmentImageBytes || ceil.doc != maxUploadBytes || ceil.text != attachmentTextBytes ||
		ceil.maxBody != max(attachmentTextBytes, max(ceil.image, ceil.doc)) {
		t.Fatalf("default ceilings = %+v", ceil)
	}
	if attachmentAccept() != "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,.zip,.docx,.xlsx,.pptx" {
		t.Fatalf("attachmentAccept = %q", attachmentAccept())
	}

	cases := []struct {
		mime, name string
		want       attachmentRule
		ok         bool
	}{
		{"image/png", "a.png", attachmentRule{".png", ceil.image, KindImage}, true},
		{"IMAGE/JPEG", "A.JPG", attachmentRule{".jpg", ceil.image, KindImage}, true},
		{"image/gif", "", attachmentRule{".gif", ceil.image, KindImage}, true},
		{"image/webp", "", attachmentRule{".webp", ceil.image, KindImage}, true},
		{"application/pdf", "doc.pdf", attachmentRule{".pdf", ceil.doc, KindFile}, true},
		{"text/plain", "a.txt", attachmentRule{".txt", ceil.text, KindFile}, true},
		{"application/zip", "report.DOCX", attachmentRule{".docx", ceil.doc, KindFile}, true},
		{"application/zip", "sheet.xlsx", attachmentRule{".xlsx", ceil.doc, KindFile}, true},
		{"application/zip", "slides.pptx", attachmentRule{".pptx", ceil.doc, KindFile}, true},
		{"application/zip", "archive.tar.gz", attachmentRule{".zip", ceil.doc, KindFile}, true},
		{"text/html", "a.html", attachmentRule{}, false},
		{"application/octet-stream", "a.bin", attachmentRule{}, false},
	}
	for _, c := range cases {
		got, ok := attachmentRuleFor(ceil, c.mime, c.name)
		if ok != c.ok || got != c.want {
			t.Errorf("attachmentRuleFor(%q,%q) = %+v,%v; want %+v,%v", c.mime, c.name, got, ok, c.want, c.ok)
		}
	}
	rule := attachmentRule{max: 10}
	if attachmentSizeOK(rule, 0) || attachmentSizeOK(rule, -1) || !attachmentSizeOK(rule, 10) || attachmentSizeOK(rule, 11) {
		t.Fatal("attachmentSizeOK boundary wrong")
	}

	for in, want := range map[string]string{
		`C:\foo\bar.txt`:         "bar.txt",
		"/a/b/../../evil.txt":    "evil.txt",
		"bad\x00name\n.txt":      "badname.txt",
		" \t ":                   "file",
		".":                      "file",
		"..":                     "file",
		strings.Repeat("a", 130): strings.Repeat("a", 120),
		" 普通 文件.json ":           "普通 文件.json",
	} {
		if got := safeFilename(in); got != want {
			t.Errorf("safeFilename(%q) = %q, want %q", in, got, want)
		}
	}

	meta := attachmentMeta(&Attachment{Token: "tok", Name: "a.txt", Size: 123, Mime: "text/plain"})
	var decoded struct {
		Attachment struct {
			Token string `json:"token"`
			Name  string `json:"name"`
			Size  int64  `json:"size"`
			Mime  string `json:"mime"`
		} `json:"attachment"`
	}
	if err := json.Unmarshal([]byte(meta), &decoded); err != nil {
		t.Fatalf("attachmentMeta json: %v (%s)", err, meta)
	}
	if decoded.Attachment.Token != "tok" || decoded.Attachment.Name != "a.txt" ||
		decoded.Attachment.Size != 123 || decoded.Attachment.Mime != "text/plain" {
		t.Fatalf("attachmentMeta decoded = %+v", decoded)
	}
}

func TestIMPreviewTruncateAndToken(t *testing.T) {
	if got := preview("  hello  "); got != "hello" {
		t.Fatalf("preview trim = %q", got)
	}
	long := strings.Repeat("x", 130)
	if got := preview(long); len(got) != 120 || got != long[:120] {
		t.Fatalf("preview long len = %d", len(got))
	}
	if got := truncate("你好", 4); got != "你" || utf8.ValidString(got) == false {
		t.Fatalf("truncate utf8 = %q", got)
	}
	if got := truncate("你好", 2); got != "" {
		t.Fatalf("truncate below rune width = %q", got)
	}
	if got := truncate("abc", 10); got != "abc" {
		t.Fatalf("truncate short = %q", got)
	}
	a, b := randomToken(8), randomToken(8)
	if len(a) != 16 || len(b) != 16 || a == b {
		t.Fatalf("randomToken = %q / %q", a, b)
	}
}
