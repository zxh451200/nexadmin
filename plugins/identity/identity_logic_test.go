package identity

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	"nexadmin/core/auth"
	"nexadmin/core/response"
)

func requireIdentityKey(t *testing.T, err error, key string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error key %q, got nil", key)
	}
	var re *response.Error
	if !errors.As(err, &re) {
		t.Fatalf("expected *response.Error, got %T: %v", err, err)
	}
	if re.Key != key {
		t.Fatalf("error key = %q, want %q", re.Key, key)
	}
}

func TestIdentityBERCodec(t *testing.T) {
	for _, n := range []int{0, 1, 127, 128, 255, 256, 65535, 1 << 20} {
		encoded := encLen(n)
		got, used, err := decodeLen(encoded)
		if err != nil || got != n || used != len(encoded) {
			t.Errorf("decodeLen(encLen(%d)) = %d, %d, %v", n, got, used, err)
		}
	}
	for _, b := range [][]byte{{}, {0x80}, {0x85, 1, 2, 3, 4, 5}, {0x82, 1}, {0x81}} {
		if _, _, err := decodeLen(b); !errors.Is(err, errBER) {
			t.Errorf("decodeLen(%v) err = %v, want errBER", b, err)
		}
	}

	for _, v := range []int{0, 1, 127, 128, 65535, -1, -128} {
		raw := encInt(tagInt, v)
		tag, val, rest, err := parseTLV(raw)
		if err != nil || tag != tagInt || len(rest) != 0 {
			t.Fatalf("parseTLV(encInt(%d)) = %x, %x, %v", v, tag, val, err)
		}
		got, err := decodeInt(val)
		if err != nil || got != v {
			t.Errorf("decodeInt(encInt(%d)) = %d, %v", v, got, err)
		}
	}
	if _, err := decodeInt(nil); err == nil {
		t.Fatal("decodeInt(empty) should fail")
	}
	if _, err := decodeInt([]byte{1, 2, 3, 4, 5}); err == nil {
		t.Fatal("decodeInt(5 bytes) should fail")
	}

	msg := enc(tagSeq, encInt(tagInt, 7), encStr(tagOctet, "abc"), encBool(true))
	tag, seq, rest, err := parseTLV(msg)
	if err != nil || tag != tagSeq || len(rest) != 0 {
		t.Fatalf("parseTLV(seq) = %x, %x, %v", tag, seq, err)
	}
	if _, _, _, err := parseTLV([]byte{0x1f, 0}); err == nil {
		t.Fatal("high-tag-number form should be rejected")
	}
	if _, _, _, err := parseTLV([]byte{0x04, 0x05, 'a'}); !errors.Is(err, errBER) {
		t.Fatalf("truncated TLV err = %v", err)
	}

	raw, err := readTLV(bytes.NewReader(msg), 1024)
	if err != nil || !bytes.Equal(raw, msg) {
		t.Fatalf("readTLV = %x, %v", raw, err)
	}
	if _, err := readTLV(bytes.NewReader(msg), len(msg)-1-offsetOfValue(t, msg)); err == nil {
		t.Fatal("readTLV should enforce max length")
	}
	if _, err := readTLV(bytes.NewReader([]byte{0x30, 0x80}), 1024); !errors.Is(err, errBER) {
		t.Fatalf("readTLV indefinite length err = %v", err)
	}
	if _, err := readTLV(bytes.NewReader([]byte{0x30}), 1024); err == nil {
		t.Fatal("readTLV truncated header should fail")
	}

	// Long-form length in readTLV.
	long := enc(tagOctet, bytes.Repeat([]byte{'x'}, 200))
	got, err := readTLV(bytes.NewReader(long), 1024)
	if err != nil || !bytes.Equal(got, long) {
		t.Fatalf("readTLV long = %d bytes, %v", len(got), err)
	}
}

func offsetOfValue(t *testing.T, msg []byte) int {
	t.Helper()
	_, used, err := decodeLen(msg[1:])
	if err != nil {
		t.Fatalf("decodeLen: %v", err)
	}
	return 1 + used
}

func TestIdentityLDAPFilter(t *testing.T) {
	if got, want := escapeFilterValue("a*b(c)\\d\x00\x1f\x7f"), `a\2ab\28c\29\5cd\00\1f\7f`; got != want {
		t.Errorf("escapeFilterValue = %q, want %q", got, want)
	}
	got := buildUserFilter("(&(uid={username})(mail={username}))", "a*)(uid=*")
	if want := `(&(uid=a\2a\29\28uid=\2a)(mail=a\2a\29\28uid=\2a))`; got != want {
		t.Errorf("buildUserFilter = %q, want %q", got, want)
	}
	if got := buildUserFilter("(uid={username})", "{username}"); got != "(uid={username})" {
		t.Errorf("placeholder inserted by username should not be expanded: %q", got)
	}

	valid := []string{
		"(uid=alice)",
		"(&(uid=alice)(objectClass=person))",
		"(|(uid=alice)(mail=a@example.com))",
		"(!(uid=alice))",
		"(uid=*)",
		"(uid=ali*e)",
		"(uid=*li*)",
		`(cn=Smith\2c John)`,
		"(uid>=100)",
		"(uid<=200)",
		"(cn~=Alice)",
	}
	for _, s := range valid {
		raw, err := compileFilter(s)
		if err != nil {
			t.Errorf("compileFilter(%q) = %v", s, err)
			continue
		}
		if _, _, rest, err := parseTLV(raw); err != nil || len(rest) != 0 {
			t.Errorf("compileFilter(%q) produced malformed BER: %x, %v", s, raw, err)
		}
	}

	present, err := compileFilter("(uid=*)")
	if err != nil || !bytes.Equal(present, enc(0x87, []byte("uid"))) {
		t.Fatalf("present filter encoding = %x, %v", present, err)
	}
	eq, err := compileFilter("(uid=alice)")
	if err != nil || !bytes.Equal(eq, enc(0xa3, encStr(tagOctet, "uid"), encStr(tagOctet, "alice"))) {
		t.Errorf("equality filter bytes = %x, %v", eq, err)
	}
	sub, err := compileFilter("(uid=ali*e)")
	if err != nil || !bytes.Equal(sub, enc(0xa4, encStr(tagOctet, "uid"), enc(0x30, encStr(0x80, "ali"), encStr(0x82, "e")))) {
		t.Errorf("substring filter bytes = %x, %v", sub, err)
	}

	bad := []string{
		"", "uid=alice", "()", "(&)", "(|)", "(&(uid=alice)", "(uid=alice))",
		"(uid=alice)(cn=bob)", "(uid=alice*bob*carol)(bad)", "(uid=ali(bob))",
		`(uid=bad\zz)`, `(uid=bad\2)`, "(uid=**)", "(uid:=alice)", "(((uid=a)))x",
		"(uid=alice))",
	}
	for _, s := range bad {
		if raw, err := compileFilter(s); err == nil {
			t.Errorf("compileFilter(%q) unexpectedly succeeded: %x", s, raw)
		}
	}
	if _, err := compileFilter("(&(uid=a)" + strings.Repeat("(", 20) + "x" + strings.Repeat(")", 20) + ")"); err == nil {
		t.Fatal("deeply nested filter should be rejected")
	}
	if got, err := unescapeValue(`a\2ab`); err != nil || got != "a*b" {
		t.Fatalf("unescapeValue = %q, %v", got, err)
	}
}

func TestIdentityCASResponseAndIdentity(t *testing.T) {
	const responseNS = `xmlns:cas="http://www.yale.edu/tp/cas"`
	success := `<cas:serviceResponse ` + responseNS + `><cas:authenticationSuccess><cas:user>alice</cas:user>` +
		`<cas:attributes><cas:displayName>Alice A</cas:displayName><cas:email>alice@example.com</cas:email>` +
		`<cas:groups><cas:string>admins</cas:string><cas:string>ops</cas:string></cas:groups>` +
		`<cas:tags>one</cas:tags><cas:tags>two</cas:tags></cas:attributes>` +
		`</cas:authenticationSuccess></cas:serviceResponse>`
	res, err := parseCASResponse([]byte(success))
	if err != nil {
		t.Fatalf("parseCASResponse success: %v", err)
	}
	if res.User != "alice" || len(res.Attrs["groups"]) != 2 || res.Attrs["groups"][1] != "ops" ||
		len(res.Attrs["tags"]) != 2 || res.Attrs["displayname"][0] != "Alice A" {
		t.Fatalf("parsed CAS result = %+v", res)
	}

	cfg := CASConfig{
		AttrUsername: "username", AttrNickname: "displayName", AttrEmail: "email", AttrGroups: "groups",
		GroupRoleMappings: []GroupRoleMapping{
			{ExternalGroup: "admins", RoleCodes: []string{"admin"}},
			{ExternalGroup: "ops", RoleCodes: []string{"admin", "viewer"}},
		},
		MatchExisting: true, AutoCreate: true, DefaultRole: "viewer",
	}
	id, err := res.identity(cfg)
	if err != nil {
		t.Fatalf("identity: %v", err)
	}
	if id.Username != "alice" || id.Subject != "alice" || id.Nickname != "Alice A" || id.Email != "alice@example.com" ||
		!id.MatchExisting || !id.AutoCreate || id.DefaultRole != "viewer" ||
		strings.Join(id.MappedRoleCodes, ",") != "admin,viewer" {
		t.Fatalf("mapped identity = %+v", id)
	}
	id, err = res.identityFor(cfg, 42)
	if err != nil {
		t.Fatalf("identityFor: %v", err)
	}
	if id.ProviderKey != "cas-42" {
		t.Fatalf("ProviderKey = %q", id.ProviderKey)
	}

	res.Attrs["username"] = []string{"bad name"}
	if _, err := res.identity(cfg); err == nil {
		t.Fatal("invalid username should be rejected")
	}
	cfg.RequireMappedGroup = true
	cfg.GroupRoleMappings = []GroupRoleMapping{{ExternalGroup: "none", RoleCodes: []string{"viewer"}}}
	res.Attrs["username"] = []string{"alice"}
	if _, err := res.identity(cfg); !errors.Is(err, auth.ErrExternalRejected) {
		t.Fatalf("unmapped required group err = %v", err)
	}

	failure := `<cas:serviceResponse ` + responseNS + `><cas:authenticationFailure code="INVALID_TICKET">` +
		`ticket PT-1 not recognized</cas:authenticationFailure></cas:serviceResponse>`
	_, err = parseCASResponse([]byte(failure))
	var fail *casFailure
	if !errors.As(err, &fail) || fail.Code != "INVALID_TICKET" {
		t.Fatalf("failure parse = %v", err)
	}

	noFailureCode := `<cas:serviceResponse ` + responseNS + `><cas:authenticationFailure>x</cas:authenticationFailure></cas:serviceResponse>`
	if _, err := parseCASResponse([]byte(noFailureCode)); err == nil {
		t.Fatal("failure without code is accepted")
	}
	badXML := []string{
		`<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><cas:serviceResponse ` + responseNS + `><cas:authenticationSuccess><cas:user>alice</cas:user></cas:authenticationSuccess></cas:serviceResponse>`,
		`<cas:serviceResponse xmlns:cas="urn:wrong"><cas:authenticationSuccess><cas:user>alice</cas:user></cas:authenticationSuccess></cas:serviceResponse>`,
		`<cas:serviceResponse ` + responseNS + `></cas:serviceResponse>`,
		`<cas:serviceResponse ` + responseNS + `><cas:authenticationSuccess><cas:user>bad&#10;name</cas:user></cas:authenticationSuccess></cas:serviceResponse>`,
		`<cas:serviceResponse ` + responseNS + `><cas:authenticationSuccess><cas:user>alice</cas:user><cas:attributes><cas:groups>text<cas:string>ops</cas:string></cas:groups></cas:attributes></cas:authenticationSuccess></cas:serviceResponse>`,
		`<cas:serviceResponse ` + responseNS + `><cas:authenticationSuccess><cas:user>alice</cas:user><cas:authenticationFailure code="X"/></cas:serviceResponse>`,
	}
	for i, body := range badXML {
		if _, err := parseCASResponse([]byte(body)); err == nil {
			t.Errorf("bad CAS response %d unexpectedly succeeded", i)
		}
	}

	attrList := casAttr{XMLName: xmlNameForTest("groups"), Children: []casAttr{
		{XMLName: xmlNameForTest("string"), Value: "admins"},
		{XMLName: xmlNameForTest("string"), Value: "ops"},
	}}
	if vals, err := attrList.values(); err != nil || strings.Join(vals, ",") != "admins,ops" {
		t.Fatalf("casAttr.values = %v, %v", vals, err)
	}
	badList := casAttr{XMLName: xmlNameForTest("groups"), Value: "mixed", Children: attrList.Children}
	if _, err := badList.values(); err == nil {
		t.Fatal("mixed attribute content should be rejected")
	}
	badChild := casAttr{XMLName: xmlNameForTest("groups"), Children: []casAttr{{XMLName: xmlNameForTest("int"), Value: "1"}}}
	if _, err := badChild.values(); err == nil {
		t.Fatal("unsupported child tag should be rejected")
	}
}

func xmlNameForTest(local string) xml.Name { return xml.Name{Local: local} }

func sloDocument(index string) string {
	return `<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">` +
		`<saml:Issuer>https://cas.example.com</saml:Issuer><saml:NameID>alice</saml:NameID>` +
		`<samlp:SessionIndex>` + index + `</samlp:SessionIndex></samlp:LogoutRequest>`
}

func TestIdentityCASSLO(t *testing.T) {
	goodIndex := "ST-ABCDEFGHABCDEFGHABCDEFGHABCDEFGH"
	if !validSLOIndex(goodIndex) {
		t.Fatal("valid ticket index rejected")
	}
	for _, index := range []string{
		"", "PT-" + goodIndex[3:], "ST-short", "ST-" + strings.Repeat("a", 33),
		"ST-" + strings.Repeat("abcdefgh", 4) + "/bad",
		"ST-ABCDEFGHABCDEFGHABCDEFGHABCDEFGH" + strings.Repeat("z", 230),
	} {
		if validSLOIndex(index) {
			t.Errorf("validSLOIndex(%q) = true", index)
		}
	}

	got, err := parseSLOIndex([]byte(sloDocument(goodIndex)))
	if err != nil || got != goodIndex {
		t.Fatalf("parseSLOIndex = %q, %v", got, err)
	}

	badDocs := []string{
		``,
		`<LogoutRequest/>`,
		sloDocument("short"),
		sloDocument(goodIndex) + `<LogoutRequest/>`,
		strings.Replace(sloDocument(goodIndex), "urn:oasis:names:tc:SAML:2.0:protocol", "urn:wrong", 1),
		strings.Replace(sloDocument(goodIndex), "<saml:NameID>alice</saml:NameID>", "<saml:NameID><x/></saml:NameID>", 1),
		strings.Replace(sloDocument(goodIndex), "<samlp:SessionIndex>"+goodIndex+"</samlp:SessionIndex>",
			"<samlp:SessionIndex>"+goodIndex+"</samlp:SessionIndex><samlp:SessionIndex>"+goodIndex+"</samlp:SessionIndex>", 1),
		`<!DOCTYPE LogoutRequest><` + strings.TrimPrefix(sloDocument(goodIndex), "<"),
		strings.Replace(sloDocument(goodIndex), "</samlp:LogoutRequest>", "", 1),
		strings.Replace(sloDocument(goodIndex), "<saml:NameID>alice</saml:NameID>", "<saml:NameID>alice</saml:NameID><other/>", 1),
	}
	for i, body := range badDocs {
		if got, err := parseSLOIndex([]byte(body)); err == nil {
			t.Errorf("bad SLO doc %d unexpectedly succeeded: %q", i, got)
		}
	}
	// 可选的空白与 XML 声明在根元素之前是允许的。
	if got, err := parseSLOIndex([]byte("  \n" + sloDocument(goodIndex) + "\n ")); err != nil || got != goodIndex {
		t.Fatalf("SLO doc with surrounding whitespace = %q, %v", got, err)
	}
	if got, err := parseSLOIndex([]byte(`<?xml version="1.0"?>` + sloDocument(goodIndex))); err != nil || got != goodIndex {
		t.Fatalf("SLO doc with XML declaration = %q, %v", got, err)
	}
}

func TestIdentityConfigHelpers(t *testing.T) {
	if !validRole("admin") || !validRole("角色") || !validRole("") {
		t.Fatal("valid roles rejected")
	}
	for _, role := range []string{"super", "SUPER", "a\x00b", strings.Repeat("a", 65), string([]byte{0xff})} {
		if validRole(role) {
			t.Errorf("validRole(%q) = true", role)
		}
	}

	validMappings := []GroupRoleMapping{
		{ExternalGroup: "admins", RoleCodes: []string{"admin", "viewer"}},
		{ExternalGroup: "ops", RoleCodes: []string{"operator"}},
	}
	if err := validateGroupMappings(validMappings, true); err != nil {
		t.Fatalf("valid mappings: %v", err)
	}
	if err := validateGroupMappings(nil, false); err != nil {
		t.Fatalf("empty optional mappings: %v", err)
	}
	badMappings := []struct {
		ms       []GroupRoleMapping
		required bool
	}{
		{nil, true},
		{[]GroupRoleMapping{{ExternalGroup: "", RoleCodes: []string{"admin"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "   ", RoleCodes: []string{"admin"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: strings.Repeat("g", 2049), RoleCodes: []string{"admin"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: []string{"admin"}}, {ExternalGroup: "admins", RoleCodes: []string{"viewer"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: nil}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: []string{""}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: []string{" admin"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: []string{"super"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: []string{"admin", "admin"}}}, false},
		{[]GroupRoleMapping{{ExternalGroup: "admins", RoleCodes: []string{"admin", strings.Repeat("a", 65)}}}, false},
	}
	for i, c := range badMappings {
		if err := validateGroupMappings(c.ms, c.required); err == nil {
			t.Errorf("bad mapping case %d unexpectedly succeeded", i)
		}
	}
	tooManyGroups := make([]GroupRoleMapping, 101)
	for i := range tooManyGroups {
		tooManyGroups[i] = GroupRoleMapping{ExternalGroup: "g" + string(rune('a'+i%26)) + string(rune('a'+i/26)), RoleCodes: []string{"admin"}}
	}
	if err := validateGroupMappings(tooManyGroups, false); err == nil {
		t.Fatal("too many group mappings accepted")
	}
	tooManyRoles := make([]GroupRoleMapping, 11)
	for i := range tooManyRoles {
		codes := make([]string, 100)
		for j := range codes {
			codes[j] = "role_" + string(rune('a'+i%26)) + "_" + string(rune('a'+j%26)) + "_" + string(rune('a'+j/26))
		}
		tooManyRoles[i] = GroupRoleMapping{ExternalGroup: "group_" + string(rune('a'+i)), RoleCodes: codes}
	}
	if err := validateGroupMappings(tooManyRoles, false); err == nil {
		t.Fatal("too many total role codes accepted")
	}

	roles, err := mappedGroupRoles([]string{"ops", "admins", "other"}, validMappings, true)
	if err != nil || strings.Join(roles, ",") != "admin,viewer,operator" {
		t.Fatalf("mappedGroupRoles = %v, %v", roles, err)
	}
	roles, err = mappedGroupRoles([]string{"admins"}, validMappings, true)
	if err != nil || strings.Join(roles, ",") != "admin,viewer" {
		t.Fatalf("mappedGroupRoles ordering = %v, %v", roles, err)
	}
	if _, err := mappedGroupRoles([]string{"none"}, validMappings, true); !errors.Is(err, auth.ErrExternalRejected) {
		t.Fatalf("required unmatched group err = %v", err)
	}
	if roles, err := mappedGroupRoles(nil, validMappings, false); err != nil || len(roles) != 0 {
		t.Fatalf("optional unmatched groups = %v, %v", roles, err)
	}

	timeout := 0
	caCert, role, attr := "", "  ", "  uid "
	if err := normalizeCommon(&timeout, &caCert, &role, &attr); err != nil || timeout != defaultTimeout || role != "" || attr != "uid" {
		t.Fatalf("normalizeCommon defaults = %d, %q, %q, %v", timeout, role, attr, err)
	}
	timeout = 5
	if err := normalizeCommon(&timeout, &caCert, &role); err != nil || timeout != 5 {
		t.Fatalf("normalizeCommon timeout = %d, %v", timeout, err)
	}
	badTimeout := maxTimeout + 1
	badCA := "not a cert"
	badRole := "super"
	badAttr := "bad attr"
	if normalizeCommon(&badTimeout, &caCert, &role) == nil {
		t.Fatal("timeout over max accepted")
	}
	if normalizeCommon(&timeout, &badCA, &role) == nil {
		t.Fatal("invalid CA accepted")
	}
	if normalizeCommon(&timeout, &caCert, &badRole) == nil {
		t.Fatal("invalid default role accepted")
	}
	if normalizeCommon(&timeout, &caCert, &role, &badAttr) == nil {
		t.Fatal("invalid attribute name accepted")
	}

	if got, err := parseHTTPBase(" https://cas.example.com/cas/ ", "serverUrl"); err != nil || got.String() != "https://cas.example.com/cas" {
		t.Fatalf("parseHTTPBase valid = %v, %v", got, err)
	}
	badBases := []string{
		"", "ftp://cas.example.com", "https://", "https://user:pass@cas.example.com",
		"https://cas.example.com?x=1", "https://cas.example.com#frag", "https://cas.example.com:99999",
	}
	for _, raw := range badBases {
		if u, err := parseHTTPBase(raw, "serverUrl"); err == nil {
			t.Errorf("parseHTTPBase(%q) unexpectedly succeeded: %v", raw, u)
		}
	}
	if !isLoopbackHost("LOCALHOST") || !isLoopbackHost("127.0.0.1") || !isLoopbackHost("::1") || isLoopbackHost("example.com") {
		t.Fatal("isLoopbackHost mismatch")
	}
}

func TestIdentityLDAPConfigNormalize(t *testing.T) {
	baseCfg := func() LDAPConfig {
		return LDAPConfig{
			URL: "ldaps://ldap.example.com", BaseDN: "dc=example,dc=com",
			UserFilter: "(&(objectClass=person)(uid={username}))",
		}
	}
	cfg := baseCfg()
	if err := cfg.normalize(); err != nil {
		t.Fatalf("LDAP normalize: %v", err)
	}
	if cfg.URL != "ldaps://ldap.example.com:636" || cfg.TimeoutSec != defaultTimeout ||
		cfg.AttrUsername != "uid" || cfg.AttrGroups != "memberOf" || cfg.HasBindPassword {
		t.Fatalf("normalized LDAP config = %+v", cfg)
	}
	if cfg.cleartext() {
		t.Fatal("ldaps should not be cleartext")
	}
	if got := strings.Join(cfg.attrs(), ","); got != "uid" {
		t.Fatalf("attrs = %q", got)
	}

	plain := baseCfg()
	plain.URL, plain.AllowPlaintext = "ldap://ldap.example.com", true
	if err := plain.normalize(); err != nil || plain.URL != "ldap://ldap.example.com:389" {
		t.Fatalf("plaintext LDAP = %+v, %v", plain, err)
	}
	if !plain.cleartext() || plain.timeout() != 10*time.Second {
		t.Fatalf("plaintext LDAP flags = %+v", plain)
	}
	plain.TimeoutSec = 100
	if plain.timeout() != maxTimeout*time.Second {
		t.Fatalf("timeout clamp = %s", plain.timeout())
	}

	cleartextForbidden := baseCfg()
	cleartextForbidden.URL = "ldap://ldap.example.com"
	requireIdentityKey(t, cleartextForbidden.normalize(), "identity.plaintext_forbidden")

	startTLS := baseCfg()
	startTLS.URL, startTLS.StartTLS = "ldap://ldap.example.com", true
	if err := startTLS.normalize(); err != nil || startTLS.cleartext() {
		t.Fatalf("startTLS LDAP = %+v, %v", startTLS, err)
	}

	syncCfg := baseCfg()
	syncCfg.DirectorySync = &DirectorySyncConfig{Enabled: true, SubjectAttr: "entryUUID", Filter: "(objectClass=person)"}
	if err := syncCfg.normalize(); err != nil {
		t.Fatalf("directory sync normalize: %v", err)
	}
	if !syncCfg.scopedDirectory() || strings.Join(syncCfg.attrs(), ",") != "entryUUID,uid" {
		t.Fatalf("directory sync attrs = %v", syncCfg.attrs())
	}
	syncCfg.AttrUsername = "entryUUID"
	if got := strings.Join(syncCfg.attrs(), ","); got != "entryUUID" {
		t.Fatalf("deduped attrs = %q", got)
	}

	badCfg := []func() LDAPConfig{
		func() LDAPConfig { c := baseCfg(); c.URL = "http://ldap.example.com"; return c },
		func() LDAPConfig { c := baseCfg(); c.URL = "ldaps://user:pass@ldap.example.com"; return c },
		func() LDAPConfig { c := baseCfg(); c.BaseDN = ""; return c },
		func() LDAPConfig { c := baseCfg(); c.UserFilter = "(&(uid=alice))"; return c },
		func() LDAPConfig { c := baseCfg(); c.UserFilter = "(uid={username}"; return c },
		func() LDAPConfig { c := baseCfg(); c.TimeoutSec = maxTimeout + 1; return c },
		func() LDAPConfig { c := baseCfg(); c.CACert = "bad"; return c },
		func() LDAPConfig { c := baseCfg(); c.DefaultRole = "super"; return c },
		func() LDAPConfig { c := baseCfg(); c.AttrUsername = "bad attr"; return c },
	}
	for i, makeCfg := range badCfg {
		c := makeCfg()
		if err := c.normalize(); err == nil {
			t.Errorf("bad LDAP config %d unexpectedly normalized: %+v", i, c)
		}
	}

	required := baseCfg()
	required.RequireMappedGroup = true
	requireIdentityKey(t, required.normalize(), "identity.group_mappings_too_many")

	directories := []func() LDAPConfig{
		func() LDAPConfig {
			c := baseCfg()
			c.DirectorySync = &DirectorySyncConfig{Enabled: true, SubjectAttr: "uid", Filter: "(objectClass=person)"}
			return c
		},
		func() LDAPConfig {
			c := baseCfg()
			c.DirectorySync = &DirectorySyncConfig{Enabled: true, SubjectAttr: "entryUUID", Filter: ""}
			return c
		},
		func() LDAPConfig {
			c := baseCfg()
			c.DirectorySync = &DirectorySyncConfig{Enabled: true, SubjectAttr: "entryUUID", Filter: "(uid={username})"}
			return c
		},
		func() LDAPConfig {
			c := baseCfg()
			c.DirectorySync = &DirectorySyncConfig{Enabled: true, SubjectAttr: "entryUUID", Filter: "(broken"}
			return c
		},
	}
	for i, makeCfg := range directories {
		if err := makeCfg().validateDirectory(); err == nil {
			t.Errorf("bad directory config %d unexpectedly succeeded", i)
		}
	}
}

func TestIdentityCASConfigAndRedirects(t *testing.T) {
	base := func() CASConfig {
		return CASConfig{ServerURL: " https://cas.example.com/cas/ ", ServiceBaseURL: " https://admin.example.com/ "}
	}
	cfg := base()
	if err := cfg.normalize(); err != nil {
		t.Fatalf("CAS normalize: %v", err)
	}
	if cfg.ServerURL != "https://cas.example.com/cas" || cfg.ServiceBaseURL != "https://admin.example.com" ||
		cfg.Version != "3" || cfg.AttrGroups != "groups" || cfg.TimeoutSec != defaultTimeout {
		t.Fatalf("normalized CAS = %+v", cfg)
	}
	v2 := base()
	v2.Version = "2"
	if err := v2.normalize(); err != nil || v2.Version != "2" {
		t.Fatalf("CAS v2 = %+v, %v", v2, err)
	}

	bad := []func() CASConfig{
		func() CASConfig { c := base(); c.ServerURL = "http://cas.example.com/cas"; return c },
		func() CASConfig { c := base(); c.ServerURL = "ftp://cas.example.com"; return c },
		func() CASConfig { c := base(); c.ServiceBaseURL = "https://admin.example.com/app"; return c },
		func() CASConfig { c := base(); c.Version = "1"; return c },
		func() CASConfig { c := base(); c.TimeoutSec = maxTimeout + 1; return c },
		func() CASConfig { c := base(); c.AttrEmail = "bad attr"; return c },
		func() CASConfig {
			c := base()
			c.RequireMappedGroup = true
			return c
		},
	}
	for i, makeCfg := range bad {
		c := makeCfg()
		if err := c.normalize(); err == nil {
			t.Errorf("bad CAS config %d unexpectedly normalized: %+v", i, c)
		}
	}

	oldAllow := allowPrivateHosts.Load()
	defer setAllowPrivateHosts(oldAllow)
	setAllowPrivateHosts(true)
	loopback := base()
	loopback.ServerURL = "http://127.0.0.1:8080/cas"
	if err := loopback.normalize(); err != nil || loopback.ServerURL != "http://127.0.0.1:8080/cas" {
		t.Fatalf("loopback CAS normalize = %+v, %v", loopback, err)
	}
	setAllowPrivateHosts(false)

	service := casServiceURL(cfg, 42, "abc123")
	if service != "https://admin.example.com/api/v1/plugins/identity/cas/callback?source=42&state=abc123" {
		t.Fatalf("casServiceURL = %q", service)
	}
	if got := casLoginRedirect(cfg, service); got != "https://cas.example.com/cas/login?service=https%3A%2F%2Fadmin.example.com%2Fapi%2Fv1%2Fplugins%2Fidentity%2Fcas%2Fcallback%3Fsource%3D42%26state%3Dabc123" {
		t.Fatalf("casLoginRedirect = %q", got)
	}
	if got := casLogoutRedirect(cfg); got != "https://cas.example.com/cas/logout?service=https%3A%2F%2Fadmin.example.com%2F" {
		t.Fatalf("casLogoutRedirect = %q", got)
	}
	if casSessionScope(9) != "identity:cas:9" || userProvider(7, TypeCAS) != "cas-7" || userProvider(7, TypeLDAP) != "ldapu-7" ||
		directoryProvider(8) != "ldap-8" || testRateKey(1, 2) != "t:1|u:2" {
		t.Fatal("identity key helpers mismatch")
	}
	stateA, stateB := stateKey("a"), stateKey("b")
	if stateA == stateB || len(stateA) == 0 || len(casSessionScope(9)) == 0 {
		t.Fatalf("state keys = %q / %q", stateA, stateB)
	}
	if got := casMFAKey("code"); got == "" || casMFAKey("code") != got {
		t.Fatalf("casMFAKey = %q", got)
	}
	if got := quoteJS("a'\"</script>"); got != `"a'\"\u003c/script\u003e"` {
		t.Fatalf("quoteJS = %q", got)
	}
}

func TestIdentityInputSanitizingAndSSRF(t *testing.T) {
	for _, next := range []string{"/dashboard", "/dashboard?tab=1", "/a/b"} {
		if got := safeNext(next); got != next {
			t.Errorf("safeNext(%q) = %q", next, got)
		}
	}
	for _, next := range []string{"", "dashboard", "//evil.com/x", "https://evil.com", "/login", "/login?x=1", "/a\\b", "/a\nb", strings.Repeat("/a", 300)} {
		if got := safeNext(next); got != "/" {
			t.Errorf("safeNext(%q) = %q, want /", next, got)
		}
	}

	if !validLoginInput("alice", "secret") {
		t.Fatal("valid login input rejected")
	}
	for _, c := range []struct{ user, pass string }{
		{"", "x"}, {"  ", "x"}, {"a", ""}, {"a", "  "}, {"a\nb", "x"}, {"a", strings.Repeat("x", maxLoginPass+1)},
		{strings.Repeat("a", maxLoginName+1), "x"},
	} {
		if validLoginInput(c.user, c.pass) {
			t.Errorf("validLoginInput(%q, %q) = true", c.user, c.pass)
		}
	}

	if got := clip("  hello  ", 10); got != "hello" {
		t.Errorf("clip trim = %q", got)
	}
	if got := clip("你好世界", 4); got != "你" {
		t.Errorf("clip utf8 = %q", got)
	}
	if got := clip("abc", 2); got != "ab" {
		t.Errorf("clip short = %q", got)
	}

	if name, err := validDisplayName("  我的目录  "); err != nil || name != "我的目录" {
		t.Fatalf("validDisplayName = %q, %v", name, err)
	}
	if _, err := validDisplayName("   "); err == nil {
		t.Fatal("blank display name accepted")
	}
	if _, err := validDisplayName(strings.Repeat("a", 101)); err == nil {
		t.Fatal("too long display name accepted")
	}

	if _, err := plainBindPassword("plain-text"); err == nil {
		t.Fatal("plaintext stored bind password accepted")
	}
	if pw, err := plainBindPassword(""); err != nil || pw != "" {
		t.Fatalf("empty stored bind password = %q, %v", pw, err)
	}

	blocked := []string{"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "2002::1"}
	for _, raw := range blocked {
		ip := net.ParseIP(raw)
		if ip == nil {
			t.Fatalf("bad test IP %q", raw)
		}
		if !blockedIP(ip) {
			t.Errorf("blockedIP(%s) = false, want true", raw)
		}
	}
	for _, raw := range []string{"8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"} {
		if blockedIP(net.ParseIP(raw)) {
			t.Errorf("blockedIP(%s) = true, want false", raw)
		}
	}

	requireIdentityKey(t, checkConfiguredHost("localhost"), "identity.host_blocked")
	requireIdentityKey(t, checkConfiguredHost("foo.localhost"), "identity.host_blocked")
	requireIdentityKey(t, checkConfiguredHost("127.0.0.1"), "identity.host_blocked")
	requireIdentityKey(t, checkConfiguredHost("[::1]"), "identity.host_blocked")
	if err := checkConfiguredHost("ldap.example.com"); err != nil {
		t.Fatalf("public hostname rejected: %v", err)
	}
	if err := checkDialHost(context.Background(), "127.0.0.1"); !errors.Is(err, errBlockedHost) {
		t.Fatalf("checkDialHost private err = %v", err)
	}
	if err := checkDialHost(context.Background(), "8.8.8.8"); err != nil {
		t.Fatalf("checkDialHost public err = %v", err)
	}
	if err := ssrfControl("tcp", "127.0.0.1:389", nil); !errors.Is(err, errBlockedHost) {
		t.Fatalf("ssrfControl private err = %v", err)
	}
	if err := ssrfControl("tcp", "8.8.8.8:389", nil); err != nil {
		t.Fatalf("ssrfControl public err = %v", err)
	}
	if err := ssrfControl("tcp", "bad-address", nil); !errors.Is(err, errBlockedHost) {
		t.Fatalf("ssrfControl malformed err = %v", err)
	}

	oldAllow := allowPrivateHosts.Load()
	defer setAllowPrivateHosts(oldAllow)
	setAllowPrivateHosts(true)
	if err := checkConfiguredHost("127.0.0.1"); err != nil {
		t.Fatalf("private override configure: %v", err)
	}
	if err := checkDialHost(context.Background(), "127.0.0.1"); err != nil {
		t.Fatalf("private override dial: %v", err)
	}
	if err := ssrfControl("tcp", "127.0.0.1:389", nil); err != nil {
		t.Fatalf("private override control: %v", err)
	}
}

func TestIdentityLimiterAndMisc(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	l := newLocalLimiter(2, time.Minute)
	l.now = func() time.Time { return now }
	for i := 0; i < 2; i++ {
		if !l.allow("a") {
			t.Fatalf("limiter attempt %d rejected", i+1)
		}
	}
	if l.allow("a") {
		t.Fatal("limiter per-key max not enforced")
	}
	if !l.allow("b") {
		t.Fatal("limiter should count keys independently")
	}
	now = now.Add(time.Minute)
	for i := 0; i < 2; i++ {
		if !l.allow("a") {
			t.Fatalf("limiter reset attempt %d rejected", i+1)
		}
	}
	if l.allow("a") {
		t.Fatal("limiter window reset failed")
	}

	capped := newLocalLimiter(5, time.Minute)
	capped.now = func() time.Time { return now }
	capped.cap = 2
	if !capped.allow("k1") || !capped.allow("k2") || capped.allow("k3") {
		t.Fatal("limiter cap should reject new keys")
	}
	now = now.Add(2 * time.Minute)
	if !capped.allow("k3") {
		t.Fatal("limiter should clean expired keys at cap")
	}

	if token, err := randHex(16); err != nil || len(token) != 32 || strings.Trim(token, "0123456789abcdef") != "" {
		t.Fatalf("randHex = %q, %v", token, err)
	}
	if token, err := randHex(0); err != nil || token != "" {
		t.Fatalf("randHex(0) = %q, %v", token, err)
	}
	if nonce := newNonce(); len(nonce) == 0 {
		t.Fatal("newNonce returned empty")
	}

	uuidEntry := ldapEntry{Attrs: map[string][]string{"entryuuid": {"00112233-4455-6677-8899-AABBCCDDEEFF"}}}
	if got, err := directorySubject(uuidEntry, "entryUUID"); err != nil || got != "uuid:00112233-4455-6677-8899-aabbccddeeff" {
		t.Fatalf("directorySubject uuid = %q, %v", got, err)
	}
	guidEntry := ldapEntry{Attrs: map[string][]string{"objectguid": {"0123456789abcdef"}}}
	if got, err := directorySubject(guidEntry, "objectGUID"); err != nil || got != "guid:"+hex.EncodeToString([]byte("0123456789abcdef")) {
		t.Fatalf("directorySubject guid = %q, %v", got, err)
	}
	for _, e := range []ldapEntry{
		{Attrs: map[string][]string{"entryuuid": {"bad"}}},
		{Attrs: map[string][]string{"entryuuid": {"00112233-4455-6677-8899-aabbccddeeff", "x"}}},
		{Attrs: map[string][]string{"objectguid": {"short"}}},
	} {
		if _, err := directorySubject(e, "entryUUID"); err == nil {
			if _, err2 := directorySubject(e, "objectGUID"); err2 == nil {
				t.Errorf("bad directory subject accepted: %+v", e)
			}
		}
	}
}
