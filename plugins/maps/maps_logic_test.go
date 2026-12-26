package maps

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"nexadmin/core/response"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func stubJSONClient(body string) (*http.Client, func() *http.Request) {
	var last *http.Request
	hc := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		last = r
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(body)),
		}, nil
	})}
	return hc, func() *http.Request { return last }
}

func requireMapsKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected maps error %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("error key = %q, want %q", re.Key, key)
	}
}

func TestMapsParsersAndHelpers(t *testing.T) {
	lng, lat, err := parseLngLat(" 116.40, 39.90 ")
	if err != nil || lng != 116.4 || lat != 39.9 {
		t.Fatalf("parseLngLat = %v, %v, %v", lng, lat, err)
	}
	for _, s := range []string{"", "116.4", "a,39.9", "116.4,b", "1,2,3"} {
		if _, _, err := parseLngLat(s); err == nil {
			t.Errorf("parseLngLat(%q) unexpectedly succeeded", s)
		}
	}

	cases := []struct {
		vendor, status, detail, fallback, want string
	}{
		{"高德地图", "1", "bad key", "", "高德地图: bad key"},
		{"高德地图", "1", "", "", "高德地图: 1"},
		{"百度地图", "", "", "未找到", "百度地图: 未找到"},
		{"谷歌地图", "", "", "", "谷歌地图: 服务返回异常"},
	}
	for _, c := range cases {
		if got := upstreamErr(c.vendor, c.status, c.detail, c.fallback).Error(); got != c.want {
			t.Errorf("upstreamErr = %q, want %q", got, c.want)
		}
	}

	if boolText(true) != "true" || boolText(false) != "false" {
		t.Fatal("boolText mismatch")
	}
	for _, p := range []Provider{ProviderAMap, ProviderBaidu, ProviderGoogle, ProviderTianditu} {
		if serverKeyName(p) == "" {
			t.Errorf("serverKeyName(%s) is empty", p)
		}
	}
	if serverKeyName(ProviderOSM) != "" || serverKeyName("unknown") != "" {
		t.Fatal("OSM/unknown serverKeyName should be empty")
	}

	cfg := Config{
		ProviderAMap:     {Enabled: true, PublicKey: "pub", ServerKey: "secret"},
		ProviderGoogle:   {Enabled: true, PublicKey: "g-pub"},
		ProviderOSM:      {Enabled: true},
		ProviderTianditu: {Enabled: false, PublicKey: "t-pub", ServerKey: "t-sec"},
	}
	v := view(cfg)
	if !v.AMap.Enabled || v.AMap.PublicKey != "pub" || !v.AMap.HasServerKey ||
		!v.Google.Enabled || v.Google.HasServerKey || !v.OSM.Enabled || v.OSM.PublicKey != "" ||
		v.Baidu.Enabled || !v.Tianditu.HasServerKey || v.Tianditu.PublicKey != "t-pub" {
		t.Fatalf("view = %+v", v)
	}

	var f flexFloat
	for _, input := range []string{`"12.5"`, `12.5`, `"0"`} {
		if err := json.Unmarshal([]byte(input), &f); err != nil {
			t.Fatalf("flexFloat(%s) = %v", input, err)
		}
	}
	if float64(f) != 0 {
		t.Fatalf("flexFloat last value = %v", f)
	}
	for _, input := range []string{`"null"`, `null`, `""`} {
		f = 99
		if err := json.Unmarshal([]byte(input), &f); err != nil || f != 0 {
			t.Errorf("flexFloat(%s) = %v, %v", input, f, err)
		}
	}
	if err := json.Unmarshal([]byte(`"bad"`), &f); err == nil {
		t.Fatal("flexFloat(bad) unexpectedly succeeded")
	}

	if p, err := (osmPlace{Name: "Stadium", DisplayName: "Road 1", Lat: "39.9", Lon: "116.4"}).toPlace(); err != nil ||
		p.Name != "Stadium" || p.Address != "Road 1" || p.Lng != 116.4 || p.Lat != 39.9 {
		t.Fatalf("osmPlace toPlace named = %+v, %v", p, err)
	}
	if p, err := (osmPlace{DisplayName: "Road 1", Lat: "39.9", Lon: "116.4"}).toPlace(); err != nil ||
		p.Name != "Road 1" || p.Address != "" {
		t.Fatalf("osmPlace toPlace fallback = %+v, %v", p, err)
	}
	if _, err := (osmPlace{Lat: "bad", Lon: "116.4"}).toPlace(); err == nil {
		t.Fatal("osmPlace invalid coord unexpectedly succeeded")
	}

	enc, err := secretEncrypt("service-key")
	if err != nil {
		t.Fatalf("secretEncrypt: %v", err)
	}
	if plain, err := secretDecrypt(enc); err != nil || plain != "service-key" {
		t.Fatalf("secretDecrypt roundtrip = %q, %v", plain, err)
	}
	if plain, err := secretDecrypt("plain-key"); err != nil || plain != "plain-key" {
		t.Fatalf("secretDecrypt plaintext = %q, %v", plain, err)
	}
}

func TestMapsServiceValidationBeforeConfig(t *testing.T) {
	svc := newService(nil)
	ctx := context.Background()
	for _, c := range []struct {
		provider Provider
		lng, lat float64
	}{
		{ProviderAMap, math.NaN(), 0},
		{ProviderAMap, 0, math.NaN()},
		{ProviderAMap, 181, 0},
		{ProviderAMap, 0, 91},
	} {
		_, err := svc.Regeo(ctx, c.provider, c.lng, c.lat)
		requireMapsKey(t, err, "maps.coords_invalid")
	}
	if _, _, err := svc.Geocode(ctx, ProviderAMap, "   "); err == nil {
		t.Fatal("empty address accepted")
	} else {
		requireMapsKey(t, err, "maps.address_required")
	}
	if _, err := svc.PlaceSearch(ctx, ProviderAMap, "  ", ""); err == nil {
		t.Fatal("empty keywords accepted")
	} else {
		requireMapsKey(t, err, "maps.keywords_required")
	}

	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/?provider=bad", nil)
	if got := validProvider(c); got != "" || w.Code != http.StatusBadRequest {
		t.Fatalf("validProvider bad = %q, status %d", got, w.Code)
	}
	w = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/?provider=osm", nil)
	if got := validProvider(c); got != ProviderOSM {
		t.Fatalf("validProvider osm = %q, status %d", got, w.Code)
	}
}

func TestMapsVendorClients(t *testing.T) {
	ctx := context.Background()

	hc, last := stubJSONClient(`{"status":"1","geocodes":[{"location":"116.40,39.90"}]}`)
	amap := &amapClient{hc: hc, baseURL: "https://amap.test/"}
	lng, lat, err := amap.Geocode(ctx, "amap key", "建国路 1号&2")
	if err != nil || lng != 116.4 || lat != 39.9 {
		t.Fatalf("amap Geocode = %v, %v, %v", lng, lat, err)
	}
	if got := last().URL.Query().Get("address"); got != "建国路 1号&2" {
		t.Fatalf("amap Geocode address query = %q, url=%s", got, last().URL.String())
	}
	if last().Header.Get("Authorization") != "" {
		t.Fatal("unexpected auth header")
	}

	hc, _ = stubJSONClient(`{"status":"0","info":"INVALID_USER_KEY"}`)
	amap = &amapClient{hc: hc, baseURL: "https://amap.test"}
	if _, _, err := amap.Geocode(ctx, "k", "addr"); err == nil || !strings.Contains(err.Error(), "INVALID_USER_KEY") {
		t.Fatalf("amap Geocode failure err = %v", err)
	}
	hc, _ = stubJSONClient(`{"status":"0","info":"BAD"}`)
	amap = &amapClient{hc: hc, baseURL: "https://amap.test"}
	if _, err := amap.Search(ctx, "k", "kw", "北京"); err == nil || !strings.Contains(err.Error(), "BAD") {
		t.Fatalf("amap Search failure err = %v", err)
	}
	hc, _ = stubJSONClient(`{"status":"1","pois":[{"name":"A","address":"Addr","location":"bad"},{"name":"B","address":"Addr2","location":"116.4,39.9"}]}`)
	amap = &amapClient{hc: hc, baseURL: "https://amap.test/"}
	places, err := amap.Search(ctx, "k", "kw", "北京")
	if err != nil || len(places) != 1 || places[0].Name != "B" || places[0].Lng != 116.4 {
		t.Fatalf("amap Search = %+v, %v", places, err)
	}

	hc, last = stubJSONClient(`{"status":0,"result":{"location":{"lng":116.4,"lat":39.9}}}`)
	baidu := &baiduClient{hc: hc, baseURL: "https://baidu.test"}
	lng, lat, err = baidu.Geocode(ctx, "bk", "addr")
	if err != nil || lng != 116.4 || lat != 39.9 {
		t.Fatalf("baidu Geocode = %v, %v, %v", lng, lat, err)
	}
	if got := last().URL.Query().Get("ak"); got != "bk" {
		t.Fatalf("baidu key query = %q", got)
	}
	hc, _ = stubJSONClient(`{"status":1,"message":"quota"}`)
	baidu = &baiduClient{hc: hc, baseURL: "https://baidu.test"}
	if _, _, err := baidu.Geocode(ctx, "bk", "addr"); err == nil || !strings.Contains(err.Error(), "quota") {
		t.Fatalf("baidu Geocode failure err = %v", err)
	}
	hc, last = stubJSONClient(`{"status":0,"results":[{"name":"P","address":"A","location":{"lng":116.4,"lat":39.9}}]}`)
	baidu = &baiduClient{hc: hc, baseURL: "https://baidu.test"}
	places, err = baidu.Search(ctx, "bk", "kw", "  ")
	if err != nil || len(places) != 1 || places[0].Address != "A" {
		t.Fatalf("baidu Search = %+v, %v", places, err)
	}
	if got := last().URL.Query().Get("region"); got != "全国" {
		t.Fatalf("baidu blank city region = %q", got)
	}

	hc, last = stubJSONClient(`{"status":"OK","results":[{"geometry":{"location":{"lng":116.4,"lat":39.9}}}]}`)
	google := &googleClient{hc: hc, baseURL: "https://google.test"}
	lng, lat, err = google.Geocode(ctx, "gk", "addr")
	if err != nil || lng != 116.4 || lat != 39.9 {
		t.Fatalf("google Geocode = %v, %v, %v", lng, lat, err)
	}
	if got := last().URL.Query().Get("key"); got != "gk" {
		t.Fatalf("google key query = %q", got)
	}
	hc, _ = stubJSONClient(`{"status":"OK","results":[]}`)
	google = &googleClient{hc: hc, baseURL: "https://google.test"}
	if _, _, err := google.Geocode(ctx, "gk", "addr"); err == nil || !strings.Contains(err.Error(), "谷歌地图") {
		t.Fatalf("google Geocode empty err = %v", err)
	}
	hc, _ = stubJSONClient(`{"status":"REQUEST_DENIED","error_message":"denied"}`)
	google = &googleClient{hc: hc, baseURL: "https://google.test"}
	if _, err := google.Search(ctx, "gk", "kw"); err == nil || !strings.Contains(err.Error(), "denied") {
		t.Fatalf("google Search failure err = %v", err)
	}
	hc, _ = stubJSONClient(`{"status":"OK","results":[{"name":"G","formatted_address":"GA","geometry":{"location":{"lng":116.4,"lat":39.9}}}]}`)
	google = &googleClient{hc: hc, baseURL: "https://google.test"}
	places, err = google.Search(ctx, "gk", "kw")
	if err != nil || len(places) != 1 || places[0].Name != "G" || places[0].Address != "GA" {
		t.Fatalf("google Search = %+v, %v", places, err)
	}

	hc, last = stubJSONClient(`{"display_name":"Road 1","lat":"39.9","lon":"116.4"}`)
	osm := &osmClient{hc: hc, baseURL: "https://osm.test/"}
	addr, err := osm.Regeo(ctx, 116.4, 39.9)
	if err != nil || addr != "Road 1" {
		t.Fatalf("osm Regeo = %q, %v", addr, err)
	}
	if got := last().Header.Get("User-Agent"); got != nominatimUA {
		t.Fatalf("OSM User-Agent = %q", got)
	}
	hc, _ = stubJSONClient(`{"error":"rate limited"}`)
	osm = &osmClient{hc: hc, baseURL: "https://osm.test"}
	if _, err := osm.Regeo(ctx, 116.4, 39.9); err == nil || !strings.Contains(err.Error(), "rate limited") {
		t.Fatalf("osm Regeo error = %v", err)
	}
	hc, _ = stubJSONClient(`[{"name":"","display_name":"Only Address","lat":"39.9","lon":"116.4"},{"name":"Bad","lat":"x","lon":"1"}]`)
	osm = &osmClient{hc: hc, baseURL: "https://osm.test/"}
	places, err = osm.Search(ctx, "road")
	if err != nil || len(places) != 1 || places[0].Name != "Only Address" || places[0].Address != "" {
		t.Fatalf("osm Search = %+v, %v", places, err)
	}
	hc, _ = stubJSONClient(`[]`)
	osm = &osmClient{hc: hc, baseURL: "https://osm.test"}
	if _, _, err := osm.Geocode(ctx, "missing"); err == nil || !strings.Contains(err.Error(), "未找到该地址") {
		t.Fatalf("osm Geocode empty err = %v", err)
	}

	hc, last = stubJSONClient(`{"status":"0","formatted_address":"Tianditu Addr"}`)
	tianditu := &tiandituClient{hc: hc, baseURL: "https://tdt.test/"}
	addr, err = tianditu.Regeo(ctx, "tk", 116.4, 39.9)
	if err != nil || addr != "Tianditu Addr" {
		t.Fatalf("tianditu Regeo = %q, %v", addr, err)
	}
	if !strings.Contains(last().URL.Query().Get("postStr"), `"lon":116.400000`) {
		t.Fatalf("tianditu Regeo postStr = %q", last().URL.Query().Get("postStr"))
	}
	hc, _ = stubJSONClient(`{"status":"1","msg":"bad tk"}`)
	tianditu = &tiandituClient{hc: hc, baseURL: "https://tdt.test"}
	if _, err := tianditu.Regeo(ctx, "tk", 116.4, 39.9); err == nil || !strings.Contains(err.Error(), "bad tk") {
		t.Fatalf("tianditu Regeo failure err = %v", err)
	}
	hc, last = stubJSONClient(`{"status":"0","location":{"lon":"116.4","lat":39.9}}`)
	tianditu = &tiandituClient{hc: hc, baseURL: "https://tdt.test"}
	lng, lat, err = tianditu.Geocode(ctx, "tk", "addr")
	if err != nil || lng != 116.4 || lat != 39.9 {
		t.Fatalf("tianditu Geocode = %v, %v, %v", lng, lat, err)
	}
	var ds map[string]string
	if err := json.Unmarshal([]byte(last().URL.Query().Get("ds")), &ds); err != nil || ds["keyWord"] != "addr" {
		t.Fatalf("tianditu Geocode ds = %q, %v", last().URL.Query().Get("ds"), err)
	}
	hc, _ = stubJSONClient(`{"msg":"bad request"}`)
	tianditu = &tiandituClient{hc: hc, baseURL: "https://tdt.test"}
	if _, err := tianditu.Search(ctx, "tk", "kw"); err == nil || !strings.Contains(err.Error(), "bad request") {
		t.Fatalf("tianditu Search failure err = %v", err)
	}
	hc, _ = stubJSONClient(`{"searchResult":{"pois":[]}}`)
	tianditu = &tiandituClient{hc: hc, baseURL: "https://tdt.test"}
	if places, err := tianditu.Search(ctx, "tk", "kw"); err != nil || places == nil || len(places) != 0 {
		t.Fatalf("tianditu Search empty = %#v, %v", places, err)
	}
	hc, _ = stubJSONClient(`{"searchResult":{"pois":[{"name":"T","address":"TA","lon":"116.4","lat":"39.9"}]}}`)
	tianditu = &tiandituClient{hc: hc, baseURL: "https://tdt.test"}
	places, err = tianditu.Search(ctx, "tk", "kw")
	if err != nil || len(places) != 1 || places[0].Name != "T" || places[0].Lng != 116.4 {
		t.Fatalf("tianditu Search = %+v, %v", places, err)
	}

	hc = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 500, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("not json"))}, nil
	})}
	if err := getJSON(ctx, hc, "https://example.test", &struct{}{}); err == nil || !strings.Contains(err.Error(), "HTTP 500") {
		t.Fatalf("getJSON bad response err = %v", err)
	}
}
