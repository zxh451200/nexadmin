package media

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func stubMediaClient(status int, body string) (*http.Client, func() *http.Request, func() string) {
	var last *http.Request
	var bodySeen string
	hc := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		last = r
		if r.Body != nil {
			raw, _ := io.ReadAll(r.Body)
			bodySeen = string(raw)
		}
		return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	return hc, func() *http.Request { return last }, func() string { return bodySeen }
}

func TestMediaProviderRoutingAndURLs(t *testing.T) {
	cases := []struct {
		name     string
		provider string
		upload   bool
	}{
		{"cloudflare", ProviderCloudflare, true},
		{"bunny", ProviderBunny, true},
		{"aliyun", ProviderAliyun, false},
		{"tencent", ProviderTencent, false},
	}
	for _, c := range cases {
		p, err := providerFor(c.name)
		if err != nil {
			t.Fatalf("providerFor(%q) = %v", c.name, err)
		}
		if p.Name() != c.provider || p.SupportsUpload() != c.upload {
			t.Errorf("providerFor(%q) = name %q upload %v", c.name, p.Name(), p.SupportsUpload())
		}
	}
	if p, err := providerFor("unknown"); err == nil || p != nil {
		t.Fatalf("providerFor(unknown) = %v, %v", p, err)
	}

	cfg := VideoConfig{KeyA: "acct", KeyB: "token", KeyC: " sub "}
	cf, _ := providerFor(ProviderCloudflare)
	if got := cf.PlaybackURL(cfg, "vid"); got != "https://customer-sub.cloudflarestream.com/vid/iframe" {
		t.Errorf("cloudflare playback = %q", got)
	}
	if got := cf.DownloadURL(cfg, "vid"); got != "https://customer-sub.cloudflarestream.com/vid/downloads/default.mp4" {
		t.Errorf("cloudflare download = %q", got)
	}
	if got := cf.DownloadURL(VideoConfig{}, "vid"); got != "" {
		t.Errorf("cloudflare download without keyC = %q", got)
	}

	bunny, _ := providerFor(ProviderBunny)
	cfgBunny := VideoConfig{KeyA: "lib", KeyB: "key", KeyC: "pull"}
	if got := bunny.PlaybackURL(cfgBunny, "vid"); got != "https://pull.b-cdn.net/vid/playlist.m3u8" {
		t.Errorf("bunny playback = %q", got)
	}
	if got := bunny.DownloadURL(cfgBunny, "vid"); got != "https://pull.b-cdn.net/vid/play_720p.mp4" {
		t.Errorf("bunny download = %q", got)
	}
	if got := bunny.DownloadURL(VideoConfig{}, "vid"); got != "" {
		t.Errorf("bunny download without keyC = %q", got)
	}

	aliyun, _ := providerFor(ProviderAliyun)
	if got := aliyun.PlaybackURL(VideoConfig{KeyA: " https://cdn.example.com/ "}, "vid"); got != "https://cdn.example.com/vid/index.m3u8" {
		t.Errorf("aliyun playback = %q", got)
	}
	if got := aliyun.DownloadURL(cfg, "vid"); got != "" {
		t.Errorf("aliyun download = %q", got)
	}
	if _, _, _, err := aliyun.CreateUpload(context.Background(), cfg, "name"); err == nil || !strings.Contains(err.Error(), "不支持直传") {
		t.Errorf("aliyun upload err = %v", err)
	}
	tencent, _ := providerFor(ProviderTencent)
	if got := tencent.PlaybackURL(VideoConfig{KeyA: "https://cdn.example.com"}, "vid"); got != "https://cdn.example.com/vid.m3u8" {
		t.Errorf("tencent playback = %q", got)
	}

	for _, id := range []string{"abcd1234", "A_B-12345678", strings.Repeat("a", 64)} {
		if !videoIDPattern.MatchString(id) {
			t.Errorf("videoIDPattern rejected %q", id)
		}
	}
	for _, id := range []string{"", "short", "has space", "bad/slash", strings.Repeat("a", 65)} {
		if videoIDPattern.MatchString(id) {
			t.Errorf("videoIDPattern accepted %q", id)
		}
	}
	if boolText(true) != "true" || boolText(false) != "false" {
		t.Fatal("boolText mismatch")
	}

	if view := view(VideoConfig{Enabled: true, Provider: ProviderBunny, KeyA: "lib", KeyB: "secret", KeyC: "pull"}); !view.Enabled || !view.HasKeyB || !view.CanUpload || view.Provider != ProviderBunny {
		t.Fatalf("view(bunny) = %+v", view)
	}
	if view := view(VideoConfig{Enabled: true, Provider: ProviderAliyun, KeyA: "cdn"}); view.CanUpload || view.HasKeyB {
		t.Fatalf("view(aliyun) = %+v", view)
	}
	if view := view(VideoConfig{Provider: "unknown"}); view.CanUpload {
		t.Fatalf("view(unknown) = %+v", view)
	}

	enc, err := secretEncrypt("bunny-key")
	if err != nil {
		t.Fatalf("secretEncrypt: %v", err)
	}
	if plain, err := secretDecrypt(enc); err != nil || plain != "bunny-key" {
		t.Fatalf("secretDecrypt = %q, %v", plain, err)
	}
	if plain, err := secretDecrypt("plain"); err != nil || plain != "plain" {
		t.Fatalf("secretDecrypt(plain) = %q, %v", plain, err)
	}
	if plain, err := secretDecrypt(""); err != nil || plain != "" {
		t.Fatalf("secretDecrypt(empty) = %q, %v", plain, err)
	}
}

func TestMediaCreateUploadClients(t *testing.T) {
	ctx := context.Background()

	hc, last, body := stubMediaClient(http.StatusOK, `{"success":true,"result":{"uploadURL":"https://upload.example.com/x","uid":"vid123"}}`)
	cf := &cloudflareStream{hc: hc, baseURL: "https://cf.test/client/v4"}
	cfg := VideoConfig{KeyA: "account", KeyB: "token", KeyC: "sub"}
	uploadURL, headers, uid, err := cf.CreateUpload(ctx, cfg, "demo")
	if err != nil || uploadURL != "https://upload.example.com/x" || uid != "vid123" || headers != nil {
		t.Fatalf("cloudflare CreateUpload = %q, %v, %q, %v", uploadURL, headers, uid, err)
	}
	if last().Method != http.MethodPost || last().URL.String() != "https://cf.test/client/v4/accounts/account/stream/direct_upload" {
		t.Fatalf("cloudflare request = %s %s", last().Method, last().URL)
	}
	if got := last().Header.Get("Authorization"); got != "Bearer token" {
		t.Fatalf("cloudflare auth = %q", got)
	}
	var cfBody map[string]any
	if err := json.Unmarshal([]byte(body()), &cfBody); err != nil || cfBody["meta"].(map[string]any)["name"] != "demo" {
		t.Fatalf("cloudflare body = %q, %v", body(), err)
	}
	if _, _, _, err := cf.CreateUpload(ctx, VideoConfig{KeyA: "a"}, "demo"); err == nil {
		t.Fatal("cloudflare missing config should fail")
	}
	hc, _, _ = stubMediaClient(http.StatusOK, `{"success":false,"errors":[{"message":"quota exceeded"}]}`)
	cf = &cloudflareStream{hc: hc, baseURL: "https://cf.test"}
	if _, _, _, err := cf.CreateUpload(ctx, cfg, "demo"); err == nil || !strings.Contains(err.Error(), "quota exceeded") {
		t.Fatalf("cloudflare API error = %v", err)
	}
	hc, _, _ = stubMediaClient(http.StatusBadGateway, `not-json`)
	cf = &cloudflareStream{hc: hc, baseURL: "https://cf.test"}
	if _, _, _, err := cf.CreateUpload(ctx, cfg, "demo"); err == nil || !strings.Contains(err.Error(), "HTTP 502") {
		t.Fatalf("cloudflare bad json = %v", err)
	}

	now := time.Unix(1700000000, 0)
	hc, last, body = stubMediaClient(http.StatusOK, `{"guid":"bunny-guid","success":true}`)
	bunny := &bunnyStream{hc: hc, baseURL: "https://bunny.test/", now: func() time.Time { return now }}
	uploadURL, headers, uid, err = bunny.CreateUpload(ctx, VideoConfig{KeyA: "lib", KeyB: "api-key", KeyC: "pull"}, "demo")
	if err != nil || uploadURL != "https://bunny.test/tusupload" || uid != "bunny-guid" {
		t.Fatalf("bunny CreateUpload = %q, %v, %q, %v", uploadURL, headers, uid, err)
	}
	if last().URL.String() != "https://bunny.test/library/lib/videos" || last().Header.Get("AccessKey") != "api-key" {
		t.Fatalf("bunny request = %s auth=%q", last().URL, last().Header.Get("AccessKey"))
	}
	var bunnyBody map[string]string
	if err := json.Unmarshal([]byte(body()), &bunnyBody); err != nil || bunnyBody["title"] != "demo" {
		t.Fatalf("bunny body = %q, %v", body(), err)
	}
	expire := now.Add(2 * time.Hour).Unix()
	sum := sha256.Sum256([]byte("lib" + "api-key" + strconv.FormatInt(expire, 10) + "bunny-guid"))
	wantSig := hex.EncodeToString(sum[:])
	if headers["AuthorizationSignature"] != wantSig || headers["AuthorizationExpire"] != strconv.FormatInt(expire, 10) ||
		headers["VideoId"] != "bunny-guid" || headers["LibraryId"] != "lib" {
		t.Fatalf("bunny headers = %+v, want sig %s", headers, wantSig)
	}
	if _, _, _, err := bunny.CreateUpload(ctx, VideoConfig{KeyA: "lib", KeyB: "api-key"}, "demo"); err == nil {
		t.Fatal("bunny missing keyC should fail")
	}
	hc, _, _ = stubMediaClient(http.StatusUnauthorized, `{"message":"bad key"}`)
	bunny = &bunnyStream{hc: hc, baseURL: "https://bunny.test", now: func() time.Time { return now }}
	if _, _, _, err := bunny.CreateUpload(ctx, VideoConfig{KeyA: "lib", KeyB: "api-key", KeyC: "pull"}, "demo"); err == nil || !strings.Contains(err.Error(), "bad key") {
		t.Fatalf("bunny API error = %v", err)
	}
	hc, _, _ = stubMediaClient(http.StatusOK, `not-json`)
	bunny = &bunnyStream{hc: hc, baseURL: "https://bunny.test", now: func() time.Time { return now }}
	if _, _, _, err := bunny.CreateUpload(ctx, VideoConfig{KeyA: "lib", KeyB: "api-key", KeyC: "pull"}, "demo"); err == nil || !strings.Contains(err.Error(), "HTTP 200") {
		t.Fatalf("bunny bad json = %v", err)
	}

	v := Video{
		Name: "demo", Size: 12, Provider: ProviderBunny, VideoID: "vid", Playback: "play",
		Status: "ready", UploadedBy: "alice",
	}
	v.CreatedAt = now
	item := toVideoItem(v, "download")
	if item.Name != "demo" || item.Size != 12 || item.Provider != ProviderBunny || item.VideoID != "vid" ||
		item.Playback != "play" || item.Download != "download" || item.Status != "ready" ||
		item.Uploader != "alice" || !item.CreatedAt.Equal(now) || item.ID != "0" {
		t.Fatalf("toVideoItem = %+v", item)
	}
	var _ = errors.New
}
