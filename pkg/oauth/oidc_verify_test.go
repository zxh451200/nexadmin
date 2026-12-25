package oauth

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"math/big"
	"testing"
)

func b64raw(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func stripZeros(b []byte) []byte {
	for len(b) > 1 && b[0] == 0 {
		b = b[1:]
	}
	return b
}

func TestParseJWK_ECValidAndUnpadded(t *testing.T) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	size := 32
	xb, yb := leftPadFixed(priv.X.Bytes(), size), leftPadFixed(priv.Y.Bytes(), size)
	got, ok := parseJWK("EC", "P-256", "", "", b64raw(xb), b64raw(yb)).(*ecdsa.PublicKey)
	if !ok || got == nil {
		t.Fatal("合法 P-256 公钥应解析成功")
	}
	wantBytes, err := priv.PublicKey.Bytes()
	if err != nil {
		t.Fatal(err)
	}
	gotBytes, err := got.Bytes()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(gotBytes, wantBytes) {
		t.Fatal("解析出的公钥与原密钥不符")
	}
	// JWK 某些签发方会去掉前导零字节，补齐后必须得到同一个点
	if _, ok := parseJWK("EC", "P-256", "", "", b64raw(stripZeros(xb)), b64raw(stripZeros(yb))).(*ecdsa.PublicKey); !ok {
		t.Fatal("去掉前导零的坐标补齐后应仍指向同一个点")
	}
}

func TestParseJWK_ECRejects(t *testing.T) {
	// 不在曲线上的点
	x := leftPadFixed(big.NewInt(1).Bytes(), 32)
	if got := parseJWK("EC", "P-256", "", "", b64raw(x), b64raw(x)); got != nil {
		t.Fatalf("不在曲线上的点应拒绝: %#v", got)
	}
	// 坐标超长
	long := make([]byte, 40)
	if got := parseJWK("EC", "P-256", "", "", b64raw(long), b64raw(long)); got != nil {
		t.Fatal("超长坐标应拒绝")
	}
	// 不支持的曲线
	if got := parseJWK("EC", "P-521", "", "", b64raw(x), b64raw(x)); got != nil {
		t.Fatal("不支持的曲线应拒绝")
	}
	// RSA 缺 n / e
	if got := parseJWK("RSA", "", "", "", b64raw([]byte{1, 2}), ""); got != nil {
		t.Fatal("RSA 缺 e 应拒绝")
	}
}
