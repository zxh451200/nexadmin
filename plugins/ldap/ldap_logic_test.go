package ldap

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/go-ldap/ldap/v3"
)

func testCACertPEM(t *testing.T) string {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "ldap test CA"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
		BasicConstraintsValid: true,
		IsCA:                  true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, pub, priv)
	if err != nil {
		t.Fatalf("create cert: %v", err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func TestLDAPTLSAndTimeoutHelpers(t *testing.T) {
	cfg, err := tlsConfig("", "ldap.example.com")
	if err != nil || cfg.ServerName != "ldap.example.com" || cfg.MinVersion != tls.VersionTLS12 || cfg.RootCAs != nil {
		t.Fatalf("tlsConfig(empty CA) = %+v, %v", cfg, err)
	}

	ca := testCACertPEM(t)
	if !validCACert(ca) {
		t.Fatal("valid PEM CA rejected")
	}
	for _, bad := range []string{"", "not a cert", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"} {
		if validCACert(bad) {
			t.Errorf("validCACert(%q) = true", bad)
		}
	}
	cfg, err = tlsConfig(ca, "ldap.example.com")
	if err != nil || cfg.RootCAs == nil || cfg.MinVersion != tls.VersionTLS12 || cfg.ServerName != "ldap.example.com" {
		t.Fatalf("tlsConfig(CA) = %+v, %v", cfg, err)
	}
	if _, err := tlsConfig("bad ca", "ldap.example.com"); err == nil {
		t.Fatal("tlsConfig(bad CA) unexpectedly succeeded")
	}

	if got := dialTimeout(0); got != 5*time.Second {
		t.Errorf("dialTimeout(0) = %s", got)
	}
	if got := dialTimeout(-1); got != 5*time.Second {
		t.Errorf("dialTimeout(-1) = %s", got)
	}
	if got := dialTimeout(2500); got != 2500*time.Millisecond {
		t.Errorf("dialTimeout(2500) = %s", got)
	}
}

func TestLDAPSearchRequestAndAttributes(t *testing.T) {
	cfg := &LdapConfig{
		BaseDN:       "dc=example,dc=com",
		UserFilter:   "(&(uid=%s)(mail=%s))",
		AttrUsername: "uid",
		AttrEmail:    "mail",
		AttrNickname: "cn",
		TimeoutMS:    2500,
	}
	username := "a*b(c)\\d"
	req := ldapSearch(cfg, username)
	escaped := ldap.EscapeFilter(username)
	wantFilter := "(&(uid=" + escaped + ")(mail=" + escaped + "))"
	if req.BaseDN != cfg.BaseDN || req.Scope != ldap.ScopeWholeSubtree || req.Filter != wantFilter {
		t.Fatalf("ldapSearch base/scope/filter = %q, %v, %q; want filter %q", req.BaseDN, req.Scope, req.Filter, wantFilter)
	}
	if req.SizeLimit != 2 || req.TimeLimit != 2 || req.TypesOnly {
		t.Fatalf("ldapSearch limits/types = size %d, time %d, typesOnly %v", req.SizeLimit, req.TimeLimit, req.TypesOnly)
	}
	if got := strings.Join(req.Attributes, ","); got != "uid,mail,cn" {
		t.Fatalf("ldapSearch attributes = %q", got)
	}
	if strings.Contains(req.Filter, username) {
		t.Fatalf("ldapSearch raw username leaked into filter: %q", req.Filter)
	}

	low := *cfg
	low.TimeoutMS = 1
	if req := ldapSearch(&low, "alice"); req.TimeLimit != 1 {
		t.Fatalf("ldapSearch sub-second timeout TimeLimit = %d", req.TimeLimit)
	}
	noFilter := *cfg
	noFilter.UserFilter = "uid=alice"
	if req := ldapSearch(&noFilter, "bob"); req.Filter != "uid=alice" {
		t.Fatalf("ldapSearch without placeholder = %q", req.Filter)
	}

	entry := &ldap.Entry{Attributes: []*ldap.EntryAttribute{
		{Name: "uid", Values: []string{"  alice  "}},
		{Name: "mail", Values: []string{"alice@example.com"}},
		{Name: "empty", Values: []string{"   "}},
	}}
	if got := firstAttr(entry, "uid"); got != "alice" {
		t.Errorf("firstAttr(uid) = %q", got)
	}
	if got := firstAttr(entry, "mail"); got != "alice@example.com" {
		t.Errorf("firstAttr(mail) = %q", got)
	}
	if got := firstAttr(entry, "empty"); got != "" {
		t.Errorf("firstAttr(empty) = %q", got)
	}
	if got := firstAttr(entry, "missing"); got != "" {
		t.Errorf("firstAttr(missing) = %q", got)
	}
	if got := firstAttr(entry, ""); got != "" {
		t.Errorf("firstAttr(empty name) = %q", got)
	}
}
