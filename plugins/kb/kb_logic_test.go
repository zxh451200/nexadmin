package kb

import (
	"archive/zip"
	"bytes"
	"errors"
	"math"
	"strings"
	"testing"
	"unicode/utf8"

	"nexadmin/core/response"
)

func requireKBErrorKey(t *testing.T, err error, key string) {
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

func TestKBSettingsNormalize(t *testing.T) {
	def := DefaultSettings()
	if def.Threshold != 0.35 || def.TopK != 4 || def.Mode != ModeHybrid ||
		def.ChunkSize != defaultChunkSize || def.ChunkOverlap != defaultChunkOverlap {
		t.Fatalf("DefaultSettings = %+v", def)
	}

	bad := Settings{
		Threshold: 0, TopK: 0, SystemPrompt: "  回答问题要简洁  ",
		Mode: "bogus", ChunkSize: 50, ChunkOverlap: 999,
	}
	normalizeSettings(&bad)
	if bad.Threshold != 0.35 || bad.TopK != 4 || bad.SystemPrompt != "回答问题要简洁" ||
		bad.Mode != ModeHybrid || bad.ChunkSize != 500 || bad.ChunkOverlap != 250 {
		t.Fatalf("normalized bad = %+v", bad)
	}

	valid := Settings{
		Threshold: 0.6, TopK: 10, SystemPrompt: "  语气友好  ",
		Mode: ModeVector, ChunkSize: 200, ChunkOverlap: 0,
	}
	normalizeSettings(&valid)
	if valid.Threshold != 0.6 || valid.TopK != 10 || valid.SystemPrompt != "语气友好" ||
		valid.Mode != ModeVector || valid.ChunkSize != 200 || valid.ChunkOverlap != 0 {
		t.Fatalf("valid settings changed: %+v", valid)
	}

	long := Settings{Threshold: 1, TopK: 11, SystemPrompt: "  " + strings.Repeat("字", maxSystemPromptRunes+10) + "  ", ChunkSize: 2001, ChunkOverlap: 1001}
	normalizeSettings(&long)
	if long.Threshold != 0.35 || long.TopK != 4 || long.ChunkSize != 500 || long.ChunkOverlap != 250 ||
		utf8.RuneCountInString(long.SystemPrompt) != maxSystemPromptRunes {
		t.Fatalf("bounds normalized = %+v, prompt runes=%d", long, utf8.RuneCountInString(long.SystemPrompt))
	}
	for _, c := range []struct {
		in        Settings
		chunk, ov int
	}{
		{Settings{ChunkSize: 99, ChunkOverlap: 100}, 500, 100},
		{Settings{ChunkSize: 100, ChunkOverlap: -1}, 100, 0},
		{Settings{ChunkSize: 100, ChunkOverlap: 51}, 100, 50},
		{Settings{ChunkSize: 100, ChunkOverlap: 50}, 100, 50},
	} {
		st := c.in
		normalizeSettings(&st)
		if st.ChunkSize != c.chunk || st.ChunkOverlap != c.ov {
			t.Errorf("chunk normalize %+v => size=%d overlap=%d; want %d/%d", c.in, st.ChunkSize, st.ChunkOverlap, c.chunk, c.ov)
		}
	}
}

func TestKBNormalizeQuestionAndFingerprint(t *testing.T) {
	cases := map[string]string{
		"  Hello   WORLD!? ":       "hello world",
		"  保修三年，能延保吗？？ ":           "保修三年，能延保吗",
		"  (A  B)... ":             "a b",
		" ...？？! ":                 "",
		"第一行\n第二行\t第三列":            "第一行 第二行 第三列",
		"Keep-Middle-Punctuation?": "keep-middle-punctuation",
	}
	for in, want := range cases {
		if got := normalizeQuestion(in); got != want {
			t.Errorf("normalizeQuestion(%q) = %q, want %q", in, got, want)
		}
	}

	a := fingerprint("  hello   world\nagain ")
	b := fingerprint("hello world again")
	c := fingerprint("hello world different")
	if len(a) != 64 || a != b || a == c {
		t.Fatalf("fingerprint = %q / %q / %q", a, b, c)
	}
}

func makeTestZip(t *testing.T, files map[string]string) string {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	return buf.String()
}

func TestKBExtractPlainTextAndDocx(t *testing.T) {
	if got, err := extractPlainText("\uFEFF你好，世界"); err != nil || got != "你好，世界" {
		t.Fatalf("extractPlainText BOM = %q, %v", got, err)
	}
	if got, err := extractPlainText(""); err != nil || got != "" {
		t.Fatalf("extractPlainText empty = %q, %v", got, err)
	}
	for _, raw := range []string{"bad\xffutf8", "nul\x00byte"} {
		if _, err := extractPlainText(raw); err != nil {
			requireKBErrorKey(t, err, "kb.document_type")
		} else {
			t.Errorf("extractPlainText(%q) should be rejected", raw)
		}
	}
	if _, err := extractText(".exe", "text"); err != nil {
		requireKBErrorKey(t, err, "kb.document_type")
	}
	for _, ext := range []string{".txt", ".md", ".markdown"} {
		if got, err := extractText(ext, "  content  "); err != nil || got != "  content  " {
			t.Errorf("extractText(%q) = %q, %v", ext, got, err)
		}
	}

	xmlBody := `<?xml version="1.0" encoding="UTF-8"?>` +
		`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
		`<w:p><w:r><w:t>Hello </w:t></w:r><w:r><w:t>World</w:t></w:r></w:p>` +
		`<w:p><w:r><w:t>Second</w:t><w:tab/><w:t>Tab</w:t><w:br/><w:t>After</w:t></w:r></w:p>` +
		`</w:body></w:document>`
	docx := makeTestZip(t, map[string]string{"word/document.xml": xmlBody})
	got, err := extractText(".docx", docx)
	if err != nil || got != "Hello World\n\nSecond Tab\nAfter" {
		t.Fatalf("extract docx = %q, %v", got, err)
	}

	if _, err := extractDocx("not a zip"); err != nil {
		requireKBErrorKey(t, err, "kb.document_type")
	}
	missing := makeTestZip(t, map[string]string{"word/styles.xml": xmlBody})
	if _, err := extractDocx(missing); err != nil {
		requireKBErrorKey(t, err, "kb.document_type")
	}
	empty := makeTestZip(t, map[string]string{"word/document.xml": `<w:document xmlns:w="x"></w:document>`})
	if _, err := extractDocx(empty); err != nil {
		requireKBErrorKey(t, err, "kb.document_empty")
	}
}

func TestKBLimitTextUTF8Boundary(t *testing.T) {
	short := "短文本"
	if got := limitText(short); got != short {
		t.Fatalf("limitText short = %q", got)
	}
	// 4MB 不是 3 的倍数：直接按字节截会把最后一个汉字切半，必须退回到合法 UTF-8 边界。
	long := strings.Repeat("你", maxTextBytes/3+2)
	got := limitText(long)
	if len(got) != maxTextBytes-1 || !utf8.ValidString(got) || len([]rune(got)) != (maxTextBytes-1)/3 {
		t.Fatalf("limitText CJK len=%d valid=%v", len(got), utf8.ValidString(got))
	}
	ascii := limitText(strings.Repeat("a", maxTextBytes+10))
	if len(ascii) != maxTextBytes {
		t.Fatalf("limitText ASCII len = %d", len(ascii))
	}
}

func TestKBSystemPrompt(t *testing.T) {
	hits := []Hit{
		{Title: "文档A", Excerpt: "片段1"},
		{Title: "文档B", Excerpt: "片段2"},
	}
	prompt := buildSystemPrompt(Settings{}, hits)
	for _, want := range []string{
		"只依据下面的知识资料", "资料里没有的信息一律不要猜测", "知识资料：",
		"[1] 文档A\n片段1\n\n[2] 文档B\n片段2\n\n",
	} {
		if !strings.Contains(prompt, want) {
			t.Errorf("system prompt missing %q: %q", want, prompt)
		}
	}
	if strings.Contains(prompt, "回答风格要求：") {
		t.Fatalf("empty SystemPrompt should not add style section: %q", prompt)
	}
	withStyle := buildSystemPrompt(Settings{SystemPrompt: "语气友好"}, hits)
	if !strings.HasSuffix(withStyle, "回答风格要求：\n语气友好") {
		t.Fatalf("style prompt tail = %q", withStyle)
	}
	if idx := strings.Index(withStyle, "[2] 文档B"); idx < 0 || idx > strings.Index(withStyle, "回答风格要求：") {
		t.Fatalf("style section must come after knowledge hits: %q", withStyle)
	}
}

func TestKBSplitJoinBlocks(t *testing.T) {
	if blocks := splitBlocks(" \n\n ", 500, 50); len(blocks) != 0 {
		t.Fatalf("blank split = %#v", blocks)
	}
	blocks := splitBlocks("  first paragraph  \r\n\r\n\r\n second paragraph ", 500, 50)
	if len(blocks) != 2 || blocks[0] != "first paragraph" || blocks[1] != "second paragraph" {
		t.Fatalf("paragraph split = %#v", blocks)
	}

	shortTail := splitBlocks("这是一个足够长的段落内容。\n\n太短", 500, 50)
	if len(shortTail) != 1 || shortTail[0] != "这是一个足够长的段落内容。\n太短" {
		t.Fatalf("short tail merge = %#v", shortTail)
	}
	shortHead := splitBlocks("太短\n\n这是第二个足够长的段落内容", 500, 50)
	if len(shortHead) != 2 || shortHead[0] != "太短" {
		t.Fatalf("short head should stay its own block: %#v", shortHead)
	}

	longPara := strings.Repeat("a", 79) + "。" + strings.Repeat("b", 30)
	blocks = splitBlocks(longPara, 100, 0)
	wantFirst := strings.Repeat("a", 79) + "。"
	if len(blocks) != 2 || blocks[0] != wantFirst || blocks[1] != strings.Repeat("b", 30) {
		t.Fatalf("punctuation hard split = %#v", blocks)
	}

	// 非法 size 回落到默认 500，120 字不切。
	if got := splitBlocks(strings.Repeat("x", 120), 50, 10); len(got) != 1 || len([]rune(got[0])) != 120 {
		t.Fatalf("invalid size fallback = %#v", got)
	}
	// 无标点长段 + overlap：首块 100 字，次块从第 90 字起（含 10 字重叠）。
	overlapBlocks := splitBlocks(strings.Repeat("x", 120), 100, 10)
	if len(overlapBlocks) != 2 || len([]rune(overlapBlocks[0])) != 100 || len([]rune(overlapBlocks[1])) != 30 {
		t.Fatalf("overlap split = %#v", overlapBlocks)
	}

	if got := stripOverlap("abcdef", "cdefgh", 4); got != "gh" {
		t.Fatalf("stripOverlap exact = %q", got)
	}
	if got := stripOverlap("abcdef", "cdefgh", 3); got != "cdefgh" {
		t.Fatalf("stripOverlap mismatch = %q", got)
	}
	if got := stripOverlap("abcdef", "cdefgh", 0); got != "cdefgh" {
		t.Fatalf("stripOverlap zero = %q", got)
	}
	if got := stripOverlap("ab", "abcdef", 4); got != "abcdef" {
		t.Fatalf("stripOverlap long = %q", got)
	}
	if got := stripOverlap("你好世界", "世界和平", 2); got != "和平" {
		t.Fatalf("stripOverlap CJK = %q", got)
	}
	if got := joinChunks([]string{"abcdef", "cdefgh"}, 4); got != "abcdef\n\ngh" {
		t.Fatalf("joinChunks overlap = %q", got)
	}
	if got := joinChunks([]string{"a", "b"}, 0); got != "a\n\nb" {
		t.Fatalf("joinChunks no overlap = %q", got)
	}
	if got := joinChunks(nil, 50); got != "" {
		t.Fatalf("joinChunks nil = %q", got)
	}
}

func TestKBTokenizeCosineAndRounding(t *testing.T) {
	for _, r := range []rune{'中', 'あ', 'ア', '한', '㐀', '豈'} {
		if !isCJK(r) {
			t.Errorf("isCJK(%q) = false", r)
		}
	}
	for _, r := range []rune{'A', '1', 'é', '。', '😀'} {
		if isCJK(r) {
			t.Errorf("isCJK(%q) = true", r)
		}
	}

	terms := tokenize("Hello 世界123")
	if len(terms) != 3 || terms["hello"] != 1 || terms["世界"] != 1 || terms["123"] != 1 {
		t.Fatalf("tokenize mixed = %#v", terms)
	}
	terms = tokenize("你好你好")
	if terms["你好"] != 2 || terms["好你"] != 1 || len(terms) != 2 {
		t.Fatalf("tokenize bigrams = %#v", terms)
	}
	terms = tokenize("猫")
	if len(terms) != 1 || terms["猫"] != 1 {
		t.Fatalf("tokenize single CJK = %#v", terms)
	}
	terms = tokenize("AB12-AB12")
	if len(terms) != 1 || terms["ab12"] != 2 {
		t.Fatalf("tokenize ASCII repeated = %#v", terms)
	}

	approx := func(a, b float64) bool { return math.Abs(a-b) < 1e-9 }
	if got := cosine([]float64{1, 0}, []float64{1, 0}); !approx(got, 1) {
		t.Fatalf("cosine same = %v", got)
	}
	if got := cosine([]float64{1, 0}, []float64{0, 1}); !approx(got, 0) {
		t.Fatalf("cosine orthogonal = %v", got)
	}
	if got := cosine([]float64{-1, 0}, []float64{1, 0}); !approx(got, -1) {
		t.Fatalf("cosine opposite = %v", got)
	}
	for _, c := range [][2][]float64{
		{{1}, {1, 2}},
		{{}, {}},
		{{0, 0}, {1, 0}},
	} {
		if got := cosine(c[0], c[1]); got != 0 {
			t.Errorf("cosine(%v,%v) = %v, want 0", c[0], c[1], got)
		}
	}
	if roundScore(1.23456) != 1.235 || roundScore(0.1234) != 0.123 || roundScore(-0.1234) != -0.123 {
		t.Fatalf("roundScore wrong: %v %v %v", roundScore(1.23456), roundScore(0.1234), roundScore(-0.1234))
	}
	if truncateRunes("你好世界", 2) != "你好…" || truncateRunes("你好", 2) != "你好" {
		t.Fatalf("truncateRunes = %q / %q", truncateRunes("你好世界", 2), truncateRunes("你好", 2))
	}
}

func makeIndexedChunk(docID, title, content string, vec []float64) indexedChunk {
	terms := tokenize(content)
	length := 0
	for _, n := range terms {
		length += n
	}
	return indexedChunk{docID: docID, title: title, content: content, vector: vec, terms: terms, length: length}
}

func makeSnapshot(chunks ...indexedChunk) *indexSnapshot {
	df := make(map[string]int, 32)
	totalLen := 0
	snap := &indexSnapshot{chunks: chunks, df: df}
	for i := range chunks {
		for term := range chunks[i].terms {
			df[term]++
		}
		totalLen += chunks[i].length
	}
	if len(chunks) > 0 {
		snap.avgLen = float64(totalLen) / float64(len(chunks))
	}
	return snap
}

func TestKBSelectTopVectorAndHybrid(t *testing.T) {
	empty := makeSnapshot()
	if got := selectTop([]float64{1, 0}, empty, "q", 0.3, 4, false); got == nil || len(got) != 0 {
		t.Fatalf("empty snapshot selectTop = %#v", got)
	}

	longContent := strings.Repeat("字", 170)
	snap := makeSnapshot(
		makeIndexedChunk("doc-a", "标题A", "alpha", []float64{1, 0}),
		makeIndexedChunk("doc-b", "标题B", "beta", []float64{0.8, 0.6}),
		makeIndexedChunk("doc-c", "标题C", longContent, []float64{0.6, 0.8}),
		makeIndexedChunk("doc-d", "标题D", "delta", []float64{0, 1}),
	)
	hits := selectTop([]float64{1, 0}, snap, "query", 0.5, 3, false)
	if len(hits) != 3 {
		t.Fatalf("vector hits = %#v", hits)
	}
	if hits[0].DocumentID != "doc-a" || hits[0].Score != 1 || hits[0].Match != "" ||
		hits[1].DocumentID != "doc-b" || hits[1].Score != 0.8 ||
		hits[2].DocumentID != "doc-c" || hits[2].Score != 0.6 {
		t.Fatalf("vector ordering = %#v", hits)
	}
	if len([]rune(hits[2].Excerpt)) != 161 || !strings.HasSuffix(hits[2].Excerpt, "…") {
		t.Fatalf("excerpt truncation runes=%d: %q", len([]rune(hits[2].Excerpt)), hits[2].Excerpt)
	}
	if top1 := selectTop([]float64{1, 0}, snap, "query", 0.5, 1, false); len(top1) != 1 || top1[0].DocumentID != "doc-a" {
		t.Fatalf("topK truncation = %#v", top1)
	}
	if high := selectTop([]float64{1, 0}, snap, "query", 0.7, 4, false); len(high) != 2 || high[1].DocumentID != "doc-b" {
		t.Fatalf("threshold filtering = %#v", high)
	}

	hybridSnap := makeSnapshot(
		makeIndexedChunk("vec-top", "向量文档", "unrelated text", []float64{1, 0}),
		makeIndexedChunk("keyword-ok", "关键词文档", "order xyz help", []float64{0.4, 0.9165}),
		makeIndexedChunk("keyword-below", "低于兜底下限", "xyz only", []float64{0.29, 0.957}),
		makeIndexedChunk("vector-weak", "弱相关", "no keyword", []float64{0.4, 0.9165}),
	)
	hits = selectTop([]float64{1, 0}, hybridSnap, "xyz", 0.5, 4, true)
	if len(hits) != 2 {
		t.Fatalf("hybrid hits = %#v", hits)
	}
	if hits[0].DocumentID != "vec-top" || hits[0].Match != "" {
		t.Fatalf("hybrid top = %#v", hits[0])
	}
	var keyword *Hit
	for i := range hits {
		if hits[i].DocumentID == "keyword-ok" {
			keyword = &hits[i]
		}
	}
	if keyword == nil || keyword.Match != "keyword" || keyword.Score != 0.4 {
		t.Fatalf("keyword fallback = %#v", hits)
	}
	for _, h := range hits {
		if h.DocumentID == "keyword-below" || h.DocumentID == "vector-weak" {
			t.Fatalf("unexpected hit below gate: %#v", h)
		}
	}

	// 纯符号查询没有可分词项，hybrid 退化为纯向量排序。
	if hits := selectTop([]float64{1, 0}, snap, "！？", 0.5, 2, true); len(hits) != 2 || hits[0].DocumentID != "doc-a" || hits[1].DocumentID != "doc-b" {
		t.Fatalf("hybrid no-term fallback = %#v", hits)
	}
}
