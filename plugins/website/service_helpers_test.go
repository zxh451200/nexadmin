package website

import (
	"errors"
	"strings"
	"testing"

	"nexadmin/core/response"
)

func errKey(err error) string {
	var re *response.Error
	if errors.As(err, &re) {
		return re.Key
	}
	if err != nil {
		return err.Error()
	}
	return ""
}

func TestValidateSlug(t *testing.T) {
	cases := []struct {
		name    string
		slug    string
		wantErr string
	}{
		{"普通 slug", "about", ""},
		{"带连字符", "team-2026", ""},
		{"单字符", "a", ""},
		{"64 字符上限内", strings.Repeat("a", 64), ""},
		{"超过 64 字符", strings.Repeat("a", 65), "website.slug_invalid"},
		{"空值", "", "website.slug_invalid"},
		{"大写拒绝", "About", "website.slug_invalid"},
		{"下划线拒绝", "a_b", "website.slug_invalid"},
		{"前导连字符拒绝", "-abc", "website.slug_invalid"},
		{"尾部连字符拒绝", "abc-", "website.slug_reserved"},
		{"保留 slug news", "news", "website.slug_reserved"},
		{"保留 slug p", "p", "website.slug_reserved"},
		{"保留 slug products", "products", "website.slug_reserved"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := ValidateSlug(c.slug)
			if c.wantErr == "" {
				if err != nil {
					t.Fatalf("ValidateSlug(%q) = %v, want nil", c.slug, err)
				}
				return
			}
			if got := errKey(err); got != c.wantErr {
				t.Fatalf("ValidateSlug(%q) key = %q, want %q", c.slug, got, c.wantErr)
			}
		})
	}
}

func TestFooterURLValid(t *testing.T) {
	cases := []struct {
		name        string
		raw         string
		allowMailto bool
		want        bool
	}{
		{"站内路径", "/about", false, true},
		{"站内锚点", "#top", false, true},
		{"https", "https://example.com/a", false, true},
		{"http", "http://example.com", false, true},
		{"前后空格", "  https://example.com  ", false, true},
		{"mailto 社交允许", "mailto:a@example.com", true, true},
		{"mailto 友链不允许", "mailto:a@example.com", false, false},
		{"javascript 拒绝", "javascript:alert(1)", false, false},
		{"ftp 拒绝", "ftp://example.com", false, false},
		{"缺主机名拒绝", "https://", false, false},
		{"裸相对路径拒绝", "about", false, false},
		{"协议相对地址拒绝", "//evil.com", false, false},
		{"空值拒绝", "", false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := footerURLValid(c.raw, c.allowMailto); got != c.want {
				t.Fatalf("footerURLValid(%q, %v) = %v, want %v", c.raw, c.allowMailto, got, c.want)
			}
		})
	}
}

func TestNavHrefValid(t *testing.T) {
	cases := []struct {
		href string
		want bool
	}{
		{"#top", true},
		{"https://example.com/x", true},
		{"mailto:a@example.com", true},
		{"tel:10086", true},
		{"/", true},
		{"/news", true},
		{"/news/hello", true},
		{"/p/about", true},
		{"/products/item?x=1#y", true},
		{"/docs/guide", true},
		{"/contact", true},
		{"", false},
		{"about", false},
		{"/users", false},
		{"/p/", false},
		{"/p", false},
		{"ftp://example.com", false},
	}
	for _, c := range cases {
		if got := navHrefValid(c.href); got != c.want {
			t.Fatalf("navHrefValid(%q) = %v, want %v", c.href, got, c.want)
		}
	}
}

func TestNavPageSlug(t *testing.T) {
	cases := []struct {
		href string
		slug string
		ok   bool
	}{
		{"/p/about", "about", true},
		{"/p/about?x=1#top", "about", true},
		{"/news/hello", "", false},
		{"/p/", "", false},
		{"/p", "", false},
	}
	for _, c := range cases {
		slug, ok := navPageSlug(c.href)
		if slug != c.slug || ok != c.ok {
			t.Fatalf("navPageSlug(%q) = (%q, %v), want (%q, %v)", c.href, slug, ok, c.slug, c.ok)
		}
	}
}

func TestTrimRunesAndPlainFromHTML(t *testing.T) {
	if got := trimRunes("  中文测试  ", 2); got != "中文" {
		t.Fatalf("trimRunes 按字符截断不符: %q", got)
	}
	if got := trimRunes("中文", 4); got != "中文" {
		t.Fatalf("trimRunes 短串应原样返回: %q", got)
	}
	if got := plainFromHTML("<p>Hello <b>world</b></p>"); got != "Hello world" {
		t.Fatalf("plainFromHTML 去标签不符: %q", got)
	}
	if got := plainFromHTML("A &amp; B &lt;x&gt;"); got != "A & B <x>" {
		t.Fatalf("plainFromHTML 实体解码不符: %q", got)
	}
	if got := summaryFromHTML("<p>你好世界</p>", 2); got != "你好…" {
		t.Fatalf("summaryFromHTML 超长截断不符: %q", got)
	}
	if got := summaryFromHTML("<p>你好</p>", 2); got != "你好" {
		t.Fatalf("summaryFromHTML 短摘要不应加省略号: %q", got)
	}
}

func TestNormalizeSocialsAndFriendLinks(t *testing.T) {
	if out, err := normalizeSocials(nil); err != nil || out != "[]" {
		t.Fatalf("空社交列表应为 []: out=%q err=%v", out, err)
	}
	out, err := normalizeSocials([]SocialLink{
		{Platform: "", URL: " "},
		{Platform: " github ", URL: " https://github.com/nexadmin "},
		{Platform: "mail", URL: "mailto:hi@example.com"},
	})
	if err != nil {
		t.Fatalf("合法社交列表不应报错: %v", err)
	}
	want := `[{"platform":"github","url":"https://github.com/nexadmin"},{"platform":"mail","url":"mailto:hi@example.com"}]`
	if out != want {
		t.Fatalf("normalizeSocials = %q, want %q", out, want)
	}
	if _, err := normalizeSocials([]SocialLink{{Platform: "unknown", URL: "https://x.com"}}); errKey(err) != "website.social_invalid" {
		t.Fatalf("未知社交平台应报 website.social_invalid，实得 %v", err)
	}
	if _, err := normalizeSocials([]SocialLink{{Platform: "github", URL: "javascript:alert(1)"}}); errKey(err) != "website.social_invalid" {
		t.Fatalf("非法社交链接应报 website.social_invalid，实得 %v", err)
	}
	tooMany := make([]SocialLink, maxSocialLinks+1)
	for i := range tooMany {
		tooMany[i] = SocialLink{Platform: "github", URL: "https://github.com/x"}
	}
	if _, err := normalizeSocials(tooMany); errKey(err) != "website.social_too_many" {
		t.Fatalf("超过社交上限应报 website.social_too_many，实得 %v", err)
	}

	if out, err := normalizeFriendLinks(nil); err != nil || out != "[]" {
		t.Fatalf("空友链列表应为 []: out=%q err=%v", out, err)
	}
	out, err = normalizeFriendLinks([]FriendLink{
		{Name: " ", URL: " "},
		{Name: "  NexAdmin  ", URL: " /about "},
	})
	if err != nil {
		t.Fatalf("合法友链不应报错: %v", err)
	}
	if out != `[{"name":"NexAdmin","url":"/about"}]` {
		t.Fatalf("normalizeFriendLinks = %q", out)
	}
	if _, err := normalizeFriendLinks([]FriendLink{{Name: "", URL: "/about"}}); errKey(err) != "website.friend_link_invalid" {
		t.Fatalf("缺名称友链应报 website.friend_link_invalid，实得 %v", err)
	}
	if _, err := normalizeFriendLinks([]FriendLink{{Name: "X", URL: "mailto:a@b.com"}}); errKey(err) != "website.friend_link_invalid" {
		t.Fatalf("友链不允许 mailto，实得 %v", err)
	}
}

func TestNormalizeOffices(t *testing.T) {
	out, err := normalizeOffices([]Office{
		{Name: " ", Address: " "},
		{Name: " 上海 ", Address: " 浦东 ", Lat: 31.2, Lng: 121.5},
		{Name: "北京", Address: " 朝阳 ", Lat: 0, Lng: 0},
	})
	if err != nil {
		t.Fatalf("合法办公地点不应报错: %v", err)
	}
	if len(out) != 2 || out[0].Name != "上海" || out[0].Address != "浦东" {
		t.Fatalf("办公地点归一不符: %+v", out)
	}
	if out[1].Lat != 0 || out[1].Lng != 0 {
		t.Fatalf("无坐标地点应清零坐标: %+v", out[1])
	}
	if _, err := normalizeOffices([]Office{{Address: "只有地址"}}); errKey(err) != "website.office_name_required" {
		t.Fatalf("缺名称应报 office_name_required，实得 %v", err)
	}
	if _, err := normalizeOffices([]Office{{Name: "X", Lat: 91}}); errKey(err) != "website.office_coords_invalid" {
		t.Fatalf("越界坐标应报 office_coords_invalid，实得 %v", err)
	}
	tooMany := make([]Office, 11)
	for i := range tooMany {
		tooMany[i] = Office{Name: "办公室"}
	}
	if _, err := normalizeOffices(tooMany); errKey(err) != "website.office_too_many" {
		t.Fatalf("超过办公地点上限应报 office_too_many，实得 %v", err)
	}
}

func TestSitemapEntryVisibleLocales(t *testing.T) {
	all := []Language{{Code: "zh-CN"}, {Code: "en-US"}, {Code: "ja-JP"}}
	e := SitemapEntry{Loc: "/news/a"}
	if got := e.visibleLocales(all); len(got) != len(all) {
		t.Fatalf("Locales 为 nil 应返回全部语言，实得 %+v", got)
	}
	e.Locales = []string{"en-US", "zh-CN", "fr-FR"}
	got := e.visibleLocales(all)
	if len(got) != 2 || got[0].Code != "zh-CN" || got[1].Code != "en-US" {
		t.Fatalf("visibleLocales 过滤/排序不符: %+v", got)
	}
}
