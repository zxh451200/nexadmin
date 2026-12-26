package pay

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"math/big"
	"strings"
	"testing"
	"time"
)

func testRSAKey(t *testing.T) *rsa.PrivateKey {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("生成测试密钥失败: %v", err)
	}
	return key
}

func TestRSASignAndVerify(t *testing.T) {
	key := testRSAKey(t)
	msg := `{"out_trade_no":"PAY1","total_amount":"12.34"}`
	sig := rsaSignSHA256(key, msg)
	if sig == "" {
		t.Fatal("签名不应为空")
	}
	if !rsaVerifySHA256(&key.PublicKey, msg, sig) {
		t.Fatal("合法签名应验证通过")
	}
	if rsaVerifySHA256(&key.PublicKey, msg+" ", sig) {
		t.Fatal("篡改消息后验签应失败")
	}
	if rsaVerifySHA256(&key.PublicKey, msg, "not-base64") {
		t.Fatal("非法 base64 签名应失败")
	}
	other := testRSAKey(t)
	if rsaVerifySHA256(&other.PublicKey, msg, sig) {
		t.Fatal("其他公钥验签应失败")
	}
}

func TestParseRSAKeysFormats(t *testing.T) {
	key := testRSAKey(t)
	pub := &key.PublicKey

	pkcs8, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	pkcs1 := x509.MarshalPKCS1PrivateKey(key)
	pkixPub, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	pkcs1Pub := x509.MarshalPKCS1PublicKey(pub)

	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "nexadmin-test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
	}
	certDER, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, pub, key)
	if err != nil {
		t.Fatal(err)
	}

	pemBlock := func(typ string, der []byte) string {
		return string(pem.EncodeToMemory(&pem.Block{Type: typ, Bytes: der}))
	}

	privCases := []struct {
		name string
		text string
	}{
		{"PKCS8 PEM", pemBlock("PRIVATE KEY", pkcs8)},
		{"PKCS1 PEM", pemBlock("RSA PRIVATE KEY", pkcs1)},
		{"PKCS8 Base64 DER", base64.StdEncoding.EncodeToString(pkcs8)},
		{"PKCS1 Base64 DER", base64.StdEncoding.EncodeToString(pkcs1)},
		{"JSON 转义换行", strings.ReplaceAll(pemBlock("PRIVATE KEY", pkcs8), "\n", `\n`)},
		{"Base64 带换行", base64.StdEncoding.EncodeToString(pkcs8)[:20] + "\n" + base64.StdEncoding.EncodeToString(pkcs8)[20:]},
	}
	for _, c := range privCases {
		t.Run(c.name, func(t *testing.T) {
			got, err := parseRSAPrivateKey(c.text)
			if err != nil {
				t.Fatalf("解析私钥失败: %v", err)
			}
			if got.N.Cmp(key.N) != 0 || got.D.Cmp(key.D) != 0 {
				t.Fatal("解析出的私钥与原始密钥不一致")
			}
		})
	}

	pubCases := []struct {
		name string
		text string
	}{
		{"PKIX PEM", pemBlock("PUBLIC KEY", pkixPub)},
		{"PKCS1 PEM", pemBlock("RSA PUBLIC KEY", pkcs1Pub)},
		{"证书 PEM", pemBlock("CERTIFICATE", certDER)},
		{"PKIX Base64 DER", base64.StdEncoding.EncodeToString(pkixPub)},
		{"PKCS1 Base64 DER", base64.StdEncoding.EncodeToString(pkcs1Pub)},
		{"JSON 转义换行", strings.ReplaceAll(pemBlock("PUBLIC KEY", pkixPub), "\n", `\n`)},
	}
	for _, c := range pubCases {
		t.Run(c.name, func(t *testing.T) {
			got, err := parseRSAPublicKey(c.text)
			if err != nil {
				t.Fatalf("解析公钥失败: %v", err)
			}
			if got.N.Cmp(pub.N) != 0 || got.E != pub.E {
				t.Fatal("解析出的公钥与原始公钥不一致")
			}
		})
	}

	for _, bad := range []string{"", "not-base64", "-----BEGIN PUBLIC KEY-----\n%%%\n-----END PUBLIC KEY-----"} {
		if _, err := parseRSAPublicKey(bad); err == nil {
			t.Fatalf("非法公钥 %q 应解析失败", bad)
		}
		if _, err := parseRSAPrivateKey(bad); err == nil {
			t.Fatalf("非法私钥 %q 应解析失败", bad)
		}
	}
}
