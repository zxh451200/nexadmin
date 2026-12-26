package setup

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"gopkg.in/yaml.v3"

	"nexadmin/core/config"
)

func testRunner(t *testing.T) *Runner {
	t.Helper()
	cfg := &config.Config{}
	cfg.Server.Port = 8080
	cfg.Languages = []config.Language{
		{Code: "zh-CN", Name: "简体中文", Dir: "ltr", Short: "zh", HTMLLang: "zh-CN", OGLocale: "zh_CN", Prefix: "zh", DateFormat: "YYYY-MM-DD"},
		{Code: "en-US", Name: "English", Dir: "ltr", Short: "en", HTMLLang: "en", OGLocale: "en_US", Prefix: "en", DateFormat: "YYYY-MM-DD"},
	}
	cfg.Database.NodeID = 7
	cfg.DataDir = t.TempDir()
	cfg.UserConfigPath = filepath.Join(cfg.DataDir, "config.yaml")
	return &Runner{Cfg: cfg, Log: zap.NewNop(), Token: "setup-token"}
}

func validRequest() *executeReq {
	req := &executeReq{}
	req.DB = dbReq{Type: "postgresql", Host: "127.0.0.1", Port: 3306, Username: "root", Password: "db-secret", Database: "nexadmin"}
	req.Cache = cacheReq{Type: "memory"}
	req.Admin = adminReq{Username: "admin", Password: "S3cret!pw", SiteName: "演示站", Language: "zh-CN", Timezone: "Asia/Shanghai"}
	return req
}

// 前端表单里端口是字符串，后端配置里是数字：两种都得收。
func TestFlexIntUnmarshalJSON(t *testing.T) {
	for _, in := range []string{`{"port":3306}`, `{"port":"3306"}`} {
		var d dbReq
		if err := json.Unmarshal([]byte(in), &d); err != nil || d.Port != 3306 {
			t.Errorf("Unmarshal(%s) = %d, %v；想要 3306", in, d.Port, err)
		}
	}
	for _, in := range []string{`{"port":"abc"}`, `{"port":1.5}`, `{"port":""}`} {
		var d dbReq
		if err := json.Unmarshal([]byte(in), &d); err == nil {
			t.Errorf("Unmarshal(%s) 应报错", in)
		}
	}
}

func TestDBReqToConfig(t *testing.T) {
	for _, c := range []struct{ raw, want string }{{"mysql", "mysql"}, {"mariadb", "mariadb"}, {"postgres", "postgres"}, {"postgresql", "postgres"}} {
		d := dbReq{Type: c.raw, Host: "db.local", Port: 5432, Username: "nexadmin", Password: "pw", Database: "nex_admin"}
		got, err := d.toConfig(7)
		if err != nil {
			t.Fatalf("toConfig(%s): %v", c.raw, err)
		}
		if got.Type != c.want || got.NodeID != 7 || got.Port != 5432 || got.User != "nexadmin" || got.Password != "pw" || got.Name != "nex_admin" {
			t.Errorf("toConfig(%s) = %+v", c.raw, got)
		}
	}

	base := dbReq{Type: "mysql", Host: "db.local", Port: 3306, Username: "u", Database: "app"}
	bad := []struct {
		name string
		mut  func(*dbReq)
	}{
		{"不支持的类型", func(d *dbReq) { d.Type = "sqlite" }},
		{"缺主机", func(d *dbReq) { d.Host = "" }},
		{"缺用户名", func(d *dbReq) { d.Username = "" }},
		{"端口为 0", func(d *dbReq) { d.Port = 0 }},
		{"端口越界", func(d *dbReq) { d.Port = 65536 }},
		{"库名带连字符", func(d *dbReq) { d.Database = "my-app" }},
		{"库名带空格", func(d *dbReq) { d.Database = "my app" }},
		{"库名超过 64 字符", func(d *dbReq) { d.Database = strings.Repeat("a", 65) }},
	}
	for _, c := range bad {
		d := base
		c.mut(&d)
		if _, err := d.toConfig(1); err == nil {
			t.Errorf("%s: 应报错", c.name)
		}
	}
}

func TestCacheReqToConfig(t *testing.T) {
	for _, typ := range []string{"valkey", "redis"} {
		c := cacheReq{Type: typ, Addr: "127.0.0.1:6379", Password: "pw"}.toConfig()
		if c.Driver != "redis" || c.Addr != "127.0.0.1:6379" || c.Password != "pw" {
			t.Errorf("%s: got %+v", typ, c)
		}
	}
	for _, typ := range []string{"", "memory", "memcached"} {
		if c := (cacheReq{Type: typ}).toConfig(); c.Driver != "memory" {
			t.Errorf("%q: 应回落到 memory，得到 %q", typ, c.Driver)
		}
	}
}

func TestS3Config(t *testing.T) {
	for _, st := range []string{"", "local"} {
		if m, err := (optionalReq{Storage: st}).s3Config(); m != nil || err != nil {
			t.Errorf("storage=%q: 不应产生 storage 段，得到 %v, %v", st, m, err)
		}
	}
	if _, err := (optionalReq{Storage: "oss"}).s3Config(); err == nil {
		t.Error("未知存储类型应报错")
	}

	full := optionalReq{Storage: "s3", S3Endpoint: " https://s3.example.com ", S3Bucket: " bucket ", S3AccessKey: " AKIAEXAMPLE ", S3SecretKey: "top-secret",
		S3Region: "us-east-1", S3Prefix: "pre", S3PathStyle: true}
	m, err := full.s3Config()
	if err != nil {
		t.Fatal(err)
	}
	s3, _ := m["s3"].(map[string]any)
	if m["driver"] != "s3" || len(m) != 2 {
		t.Errorf("storage 段 = %v", m)
	}
	want := map[string]any{"endpoint": "https://s3.example.com", "bucket": "bucket", "access_key": "AKIAEXAMPLE", "secret_key": "top-secret",
		"region": "us-east-1", "prefix": "pre", "path_style": true}
	if len(s3) != len(want) {
		t.Errorf("s3 段 = %v", s3)
	}
	for k, v := range want {
		if s3[k] != v {
			t.Errorf("s3.%s = %v，想要 %v", k, s3[k], v)
		}
	}

	// 没填的可选项不写进去
	minimal, err := (optionalReq{Storage: "s3", S3Endpoint: "https://s3.example.com", S3Bucket: "b", S3AccessKey: "k", S3SecretKey: "s"}).s3Config()
	if err != nil {
		t.Fatal(err)
	}
	if ms3, _ := minimal["s3"].(map[string]any); len(ms3) != 4 {
		t.Errorf("只填必填项时 s3 段应只有 4 个键，得到 %v", ms3)
	}

	// 缺项报错，且错误信息里不能带出任何填写的值
	_, err = (optionalReq{Storage: "s3", S3Endpoint: "https://s3.example.com", S3Bucket: "b", S3AccessKey: "AKIAEXAMPLE"}).s3Config()
	if err == nil {
		t.Fatal("缺 secret key 应报错")
	}
	for _, leak := range []string{"s3.example.com", "AKIAEXAMPLE"} {
		if strings.Contains(err.Error(), leak) {
			t.Errorf("错误信息泄露了 %q: %v", leak, err)
		}
	}
}

func TestRedactAndPasswordAcceptable(t *testing.T) {
	if got := redact("login failed for user pw=hunter2 code=X", "hunter2"); strings.Contains(got, "hunter2") {
		t.Errorf("redact 没抹掉密码: %q", got)
	}
	if got := redact("plain", ""); got != "plain" {
		t.Errorf("没有密码时原样返回，得到 %q", got)
	}

	for _, c := range []struct {
		name string
		pw   string
		ok   bool
	}{
		{"空密码", "", false},
		{"72 字节", strings.Repeat("a", 72), true},
		{"73 字节", strings.Repeat("a", 73), false},
		{"24 个汉字正好 72 字节", strings.Repeat("密", 24), true},
		{"25 个汉字 75 字节", strings.Repeat("密", 25), false},
	} {
		if got := passwordAcceptable(c.pw); got != c.ok {
			t.Errorf("%s: passwordAcceptable = %v", c.name, got)
		}
	}
}

func TestDeepMerge(t *testing.T) {
	dst := map[string]any{"a": 1, "nested": map[string]any{"x": 1, "y": 2}, "list": []any{1}, "gone": true}
	deepMerge(dst, map[string]any{"a": 2, "nested": map[string]any{"y": 3, "z": 4}, "list": []any{9}, "new": true})
	if dst["a"] != 2 || dst["new"] != true || dst["gone"] != true {
		t.Errorf("标量/新增键处理不对: %v", dst)
	}
	if l, _ := dst["list"].([]any); len(l) != 1 || l[0] != 9 {
		t.Errorf("列表应整体替换，得到 %v", dst["list"])
	}
	n, _ := dst["nested"].(map[string]any)
	if n["x"] != 1 || n["y"] != 3 || n["z"] != 4 || len(n) != 3 {
		t.Errorf("嵌套应递归合并，得到 %v", n)
	}
}

func TestValidate(t *testing.T) {
	r := testRunner(t)

	req := validRequest()
	dbCfg, err := r.validate(req)
	if err != nil {
		t.Fatalf("合法请求被拒: %v", err)
	}
	if dbCfg.Type != "postgres" || dbCfg.NodeID != 7 || dbCfg.Port != 3306 {
		t.Errorf("dbCfg = %+v", dbCfg)
	}
	req = validRequest()
	req.Admin.SiteName = strings.Repeat("站", 60)
	if _, err := r.validate(req); err != nil {
		t.Errorf("60 字符的站点名应通过: %v", err)
	}

	bad := []struct {
		name string
		mut  func(*executeReq)
		want string
	}{
		{"redis 缺地址", func(q *executeReq) { q.Cache = cacheReq{Type: "redis"} }, "cache address is required"},
		{"未知存储类型", func(q *executeReq) { q.Optional.Storage = "oss" }, "unknown storage"},
		{"S3 缺项", func(q *executeReq) { q.Optional = optionalReq{Storage: "s3", S3Endpoint: "https://s3.example.com"} }, "S3 storage needs"},
		{"用户名以数字开头", func(q *executeReq) { q.Admin.Username = "1admin" }, "invalid admin username"},
		{"用户名太短", func(q *executeReq) { q.Admin.Username = "ab" }, "invalid admin username"},
		{"用户名带横线", func(q *executeReq) { q.Admin.Username = "site-admin" }, "invalid admin username"},
		{"空密码", func(q *executeReq) { q.Admin.Password = "" }, "1-72 bytes"},
		{"密码超过 72 字节", func(q *executeReq) { q.Admin.Password = strings.Repeat("p", 73) }, "1-72 bytes"},
		{"站点名为空", func(q *executeReq) { q.Admin.SiteName = "   " }, "site name is required"},
		{"站点名 61 字符", func(q *executeReq) { q.Admin.SiteName = strings.Repeat("站", 61) }, "site name is required"},
		{"时区不存在", func(q *executeReq) { q.Admin.Timezone = "Mars/Olympus" }, "invalid timezone"},
		{"语言未启用", func(q *executeReq) { q.Admin.Language = "fr-FR" }, "unknown language"},
		{"数据库缺主机", func(q *executeReq) { q.DB.Host = "" }, "host, port and username"},
	}
	for _, c := range bad {
		q := validRequest()
		c.mut(q)
		_, err := r.validate(q)
		if err == nil {
			t.Errorf("%s: 应报错", c.name)
			continue
		}
		if !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: 错误 %q 应包含 %q", c.name, err, c.want)
		}
		// validate 的错误会原样显示在向导里：数据库密码和管理员密码都不能出现
		for _, secret := range []string{"db-secret", "S3cret!pw"} {
			if strings.Contains(err.Error(), secret) {
				t.Errorf("%s: 错误信息泄露了密码 %q: %v", c.name, secret, err)
			}
		}
	}
}

// overlay 的结果直接写进 config/config.yaml：语言必须写全字段（viper 合并列表是整体替换），
// 默认语言只标一个，没选的存储 / AI 不留空段。
func TestOverlay(t *testing.T) {
	r := testRunner(t)
	req := validRequest()
	dbCfg, err := r.validate(req)
	if err != nil {
		t.Fatal(err)
	}

	out := r.overlay(req, dbCfg)
	app, _ := out["app"].(map[string]any)
	if app["name"] != "演示站" || app["timezone"] != "Asia/Shanghai" {
		t.Errorf("app 段 = %v", app)
	}
	db, _ := out["database"].(map[string]any)
	if db["type"] != "postgres" || db["host"] != "127.0.0.1" || db["port"] != 3306 || db["user"] != "root" || db["password"] != "db-secret" || db["name"] != "nexadmin" {
		t.Errorf("database 段 = %v", db)
	}
	if cache, _ := out["cache"].(map[string]any); cache["driver"] != "memory" {
		t.Errorf("cache 段 = %v", out["cache"])
	}
	if _, ok := out["storage"]; ok {
		t.Error("没选 S3 不应写 storage 段")
	}
	if _, ok := out["ai"]; ok {
		t.Error("没启用 AI 不应写 ai 段")
	}

	langs, _ := out["languages"].([]map[string]any)
	if len(langs) != 2 {
		t.Fatalf("languages 应写全 %d 种，得到 %d", len(r.Cfg.Languages), len(langs))
	}
	for i, l := range langs {
		for _, k := range []string{"code", "name", "dir", "short", "htmlLang", "ogLocale", "prefix", "dateFormat"} {
			if _, ok := l[k]; !ok {
				t.Errorf("languages[%d] 缺字段 %q：viper 会把没写的字段从 default.yaml 里抹掉", i, k)
			}
		}
	}
	if langs[0]["default"] != true || langs[1]["default"] != false {
		t.Errorf("默认语言应只有 zh-CN，得到 %v", langs)
	}

	req.Admin.Language = "en-US"
	req.Admin.SiteName = "  New Site  "
	req.Optional.Storage = "s3"
	req.Optional.S3Endpoint, req.Optional.S3Bucket, req.Optional.S3AccessKey, req.Optional.S3SecretKey = "https://s3.example.com", "b", "k", "s"
	req.Optional.AIEnabled = true
	req.Optional.AIBaseURL, req.Optional.AIAPIKey, req.Optional.AIModel = "https://ai.example.com/v1", "sk-test", "gpt"
	out = r.overlay(req, dbCfg)
	if langs, _ = out["languages"].([]map[string]any); langs[0]["default"] != false || langs[1]["default"] != true {
		t.Errorf("换默认语言后应只有 en-US 为默认，得到 %v", langs)
	}
	if app, _ = out["app"].(map[string]any); app["name"] != "New Site" {
		t.Errorf("站点名应去掉两端空白，得到 %q", app["name"])
	}
	if st, _ := out["storage"].(map[string]any); st["driver"] != "s3" {
		t.Errorf("选了 S3 应写 storage 段，得到 %v", out["storage"])
	}
	if ai, _ := out["ai"].(map[string]any); ai["base_url"] != "https://ai.example.com/v1" || ai["api_key"] != "sk-test" || ai["model"] != "gpt" {
		t.Errorf("ai 段 = %v", out["ai"])
	}
}

func TestWriteConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")

	// 全新文件：合并覆盖项、权限 0600；回滚后文件消失
	rollback, err := writeConfig(path, map[string]any{"app": map[string]any{"name": "A"}, "database": map[string]any{"port": 3306}})
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(b), "# ") {
		t.Errorf("文件开头应有说明注释: %q", b)
	}
	var got map[string]any
	if err := yaml.Unmarshal(b, &got); err != nil {
		t.Fatalf("写出的不是合法 yaml: %v\n%s", err, b)
	}
	if app, _ := got["app"].(map[string]any); app["name"] != "A" {
		t.Errorf("app 段 = %v", got["app"])
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Errorf("配置文件里有数据库密码，权限应为 0600，得到 %v", info.Mode().Perm())
	}
	rollback()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("回滚后文件应消失，Stat 返回 %v", err)
	}

	// 已有文件：无关的键保留、同名的键覆盖；回滚恢复原文
	orig := []byte("app:\n  env: production\n  name: old\nextra:\n  keep: true\n")
	if err := os.WriteFile(path, orig, 0o644); err != nil {
		t.Fatal(err)
	}
	rollback, err = writeConfig(path, map[string]any{"app": map[string]any{"name": "new"}})
	if err != nil {
		t.Fatal(err)
	}
	b, _ = os.ReadFile(path)
	got = nil
	if err := yaml.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if app, _ := got["app"].(map[string]any); app["env"] != "production" || app["name"] != "new" {
		t.Errorf("应只覆盖 app.name，得到 %v", got["app"])
	}
	if extra, _ := got["extra"].(map[string]any); extra["keep"] != true {
		t.Errorf("已有的其他键应保留，得到 %v", got["extra"])
	}
	rollback()
	if b, _ = os.ReadFile(path); string(b) != string(orig) {
		t.Errorf("回滚后应恢复原文，得到 %q", b)
	}

	// 已有文件不是合法 yaml：报错，不动它
	broken := []byte("app: [unclosed\n")
	if err := os.WriteFile(path, broken, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := writeConfig(path, map[string]any{}); err == nil {
		t.Fatal("已有配置不是合法 yaml 时应报错")
	}
	if b, _ = os.ReadFile(path); string(b) != string(broken) {
		t.Errorf("报错时不应改写文件，得到 %q", b)
	}
}

func TestIsInitializedByMarker(t *testing.T) {
	r := testRunner(t)
	if IsInitialized(r.Cfg, nil, zap.NewNop()) {
		t.Fatal("没有标记文件也没有 config.yaml，应判为未初始化")
	}
	if err := os.WriteFile(MarkerPath(r.Cfg), []byte("ok"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !IsInitialized(r.Cfg, nil, zap.NewNop()) {
		t.Fatal("标记文件在就应判为已初始化")
	}
}

// 向导只许本机直连：看的是对端地址而不是可伪造的转发头；放开远程后必须带对令牌。
// 被拒的请求必须中止后续 handler（否则 403 写完，执行初始化的 handler 照样跑）。
func TestGuard(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name        string
		remote      string
		headers     map[string]string
		allowRemote bool
		wantStatus  int
		wantHit     bool
	}{
		{"本机 IPv4 直连", "127.0.0.1:5000", nil, false, http.StatusNoContent, true},
		{"本机 IPv6 回环", "[::1]:5000", nil, false, http.StatusNoContent, true},
		{"远程地址且没放开", "203.0.113.9:5000", nil, false, http.StatusForbidden, false},
		{"本机但带了转发头", "127.0.0.1:5000", map[string]string{"X-Forwarded-For": "203.0.113.9"}, false, http.StatusForbidden, false},
		{"放开远程但没带令牌", "203.0.113.9:5000", nil, true, http.StatusForbidden, false},
		{"放开远程但令牌不对", "203.0.113.9:5000", map[string]string{"X-Setup-Token": "wrong"}, true, http.StatusForbidden, false},
		{"放开远程且令牌正确", "203.0.113.9:5000", map[string]string{"X-Setup-Token": "setup-token"}, true, http.StatusNoContent, true},
		{"对端地址解析不出 IP", "localhost:5000", nil, false, http.StatusForbidden, false},
		{"对端地址没有端口", "127.0.0.1", nil, false, http.StatusForbidden, false},
	}
	for _, c := range cases {
		hit := false
		r := testRunner(t)
		r.Cfg.Setup.AllowRemote = c.allowRemote
		g := gin.New()
		g.Use(r.guard)
		g.GET("/setup/x", func(ctx *gin.Context) { hit = true; ctx.Status(http.StatusNoContent) })

		req := httptest.NewRequest(http.MethodGet, "/setup/x", nil)
		req.RemoteAddr = c.remote
		for k, v := range c.headers {
			req.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		g.ServeHTTP(w, req)

		if w.Code != c.wantStatus || hit != c.wantHit {
			t.Errorf("%s: 状态 %d、handler 执行 %v；想要 %d、%v", c.name, w.Code, hit, c.wantStatus, c.wantHit)
		}
	}
}

// 向导会用用户填的地址去探测连通性：只收 http/https、不带账号密码、不带查询串。
func TestProbeURL(t *testing.T) {
	for _, c := range []struct {
		raw       string
		defHTTPS  bool
		wantHost  string
		wantHTTPS bool
	}{
		{"https://api.example.com/v1", false, "api.example.com", true},
		{"http://127.0.0.1:9000/v1", false, "127.0.0.1", false},
		{"api.example.com/v1", true, "api.example.com", true},
		{"  https://s3.example.com  ", false, "s3.example.com", true},
	} {
		u, ok := probeURL(c.raw, c.defHTTPS)
		if !ok || u.Hostname() != c.wantHost || (u.Scheme == "https") != c.wantHTTPS {
			t.Errorf("probeURL(%q, %v) = %v, %v", c.raw, c.defHTTPS, u, ok)
		}
	}
	for _, raw := range []string{
		"", "ftp://api.example.com", "file:///etc/passwd", "javascript:alert(1)",
		"https://user:pw@api.example.com/v1", "https://api.example.com/v1?key=secret", "https://api.example.com/v1?",
		"https://api.example.com/v1#frag", "https:///v1", "://x", "api.example.com:8080/v1",
	} {
		if _, ok := probeURL(raw, false); ok {
			t.Errorf("probeURL(%q) 应拒绝", raw)
		}
	}
}

func TestPrintBanner(t *testing.T) {
	r := testRunner(t)
	var buf bytes.Buffer
	r.PrintBanner(&buf)
	for _, want := range []string{"http://localhost:8080/admin/setup", "setup-token", "仅允许本机"} {
		if !strings.Contains(buf.String(), want) {
			t.Errorf("横幅缺少 %q:\n%s", want, buf.String())
		}
	}
	r.Cfg.Setup.AllowRemote = true
	buf.Reset()
	r.PrintBanner(&buf)
	if !strings.Contains(buf.String(), "X-Setup-Token") {
		t.Errorf("放开远程时横幅应说明令牌放哪个请求头:\n%s", buf.String())
	}
}

func TestWritable(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "a", "b")
	ok, detail := writable(dir)
	if !ok || detail != "./"+dir {
		t.Fatalf("writable(%q) = %v, %q", dir, ok, detail)
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		t.Errorf("目录应已被创建: %v", err)
	}
}
