package secret

import (
	"bytes"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestNewRejectsNon32ByteKey(t *testing.T) {
	for _, n := range []int{0, 16, 31, 64} {
		if _, err := New(make([]byte, n)); err == nil {
			t.Fatalf("expected key length %d to be rejected", n)
		}
	}
}

func TestAESCipherRoundTripAndTamper(t *testing.T) {
	key := bytes.Repeat([]byte{0x11}, 32)
	c, err := New(key)
	if err != nil {
		t.Fatal(err)
	}
	enc1, err := c.Encrypt("hello 密钥")
	if err != nil {
		t.Fatal(err)
	}
	enc2, _ := c.Encrypt("hello 密钥")
	if enc1 == enc2 {
		t.Fatal("random nonce must produce different ciphertexts for the same plaintext")
	}
	if !IsEncrypted(enc1) {
		t.Fatalf("expected encrypted prefix on %q", enc1)
	}
	got, err := c.Decrypt(enc1)
	if err != nil || got != "hello 密钥" {
		t.Fatalf("Decrypt = %q, %v", got, err)
	}

	// 无前缀的值视为存量明文，原样返回，所以上层可以无条件调用 Decrypt。
	if got, err := c.Decrypt("plain-value"); err != nil || got != "plain-value" {
		t.Fatalf("plaintext passthrough = %q, %v", got, err)
	}

	// 改最后一位密文（GCM 认证标签）必须失败。
	tampered := enc1[:len(enc1)-1] + flipChar(enc1[len(enc1)-1])
	if _, err := c.Decrypt(tampered); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("tampered ciphertext should fail with ErrDecrypt, got %v", err)
	}
	// 错误主密钥同样返回 ErrDecrypt，不区分原因。
	other, _ := New(bytes.Repeat([]byte{0x22}, 32))
	if _, err := other.Decrypt(enc1); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("wrong key should return ErrDecrypt, got %v", err)
	}
}

func flipChar(b byte) string {
	if b == 'A' {
		return "B"
	}
	return "A"
}

func TestSM4CipherInteroperatesWithV1(t *testing.T) {
	key := bytes.Repeat([]byte{0x33}, 32)
	aesCipher, _ := New(key)
	sm4Cipher, err := NewWithAlgorithm(key, AlgoSM4)
	if err != nil {
		t.Fatal(err)
	}
	v1, _ := aesCipher.Encrypt("token-123")
	v2, _ := sm4Cipher.Encrypt("token-123")

	if !IsEncrypted(v2) || len(v2) <= len(PrefixSM4) || v2[:len(PrefixSM4)] != PrefixSM4 {
		t.Fatalf("SM4 cipher should emit %s prefix, got %q", PrefixSM4, v2)
	}
	// v1/v2 同密钥共存：切到 SM4 后存量 v1 密文仍可解。
	if got, err := sm4Cipher.Decrypt(v1); err != nil || got != "token-123" {
		t.Fatalf("v2 cipher failed to decrypt legacy v1: %q %v", got, err)
	}
	if got, err := sm4Cipher.Decrypt(v2); err != nil || got != "token-123" {
		t.Fatalf("v2 roundtrip failed: %q %v", got, err)
	}
	// 没启用 SM4 的 Cipher 不能解 v2 密文。
	if _, err := aesCipher.Decrypt(v2); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("AES-only cipher must reject v2 ciphertext, got %v", err)
	}
	if _, err := NewWithAlgorithm(key, "des"); !errors.Is(err, ErrUnknownAlgorithm) {
		t.Fatalf("unknown algorithm should return ErrUnknownAlgorithm, got %v", err)
	}
}

func TestDeriveDomainSeparation(t *testing.T) {
	c, _ := New(bytes.Repeat([]byte{0x44}, 32))
	a1 := c.Derive("mail")
	a2 := c.Derive("mail")
	b := c.Derive("pay")
	if len(a1) == 0 || !bytes.Equal(a1, a2) {
		t.Fatal("Derive must be deterministic for the same purpose")
	}
	if bytes.Equal(a1, b) {
		t.Fatal("Derive must produce different keys for different purposes")
	}
}

func TestLoadKeyEnvAndGeneratedFile(t *testing.T) {
	raw := bytes.Repeat([]byte{0x55}, 32)
	hexKey := hex.EncodeToString(raw)
	t.Setenv(EnvKey, hexKey)
	got, err := LoadKey(t.TempDir())
	if err != nil || !bytes.Equal(got, raw) {
		t.Fatalf("env key not used: %v", err)
	}

	// 无环境变量时自动生成密钥文件，权限 0600，再次读取拿到同一把。
	t.Setenv(EnvKey, "")
	dir := t.TempDir()
	k1, err := LoadKey(dir)
	if err != nil || len(k1) != 32 {
		t.Fatalf("generate key: %v", err)
	}
	info, err := os.Stat(filepath.Join(dir, KeyFile))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("key file perm = %o, want 600", info.Mode().Perm())
	}
	k2, err := LoadKey(dir)
	if err != nil || !bytes.Equal(k1, k2) {
		t.Fatal("second LoadKey must reuse existing key file")
	}

	t.Setenv(EnvKey, "short")
	if _, err := LoadKey(t.TempDir()); err == nil {
		t.Fatal("malformed env key must be rejected")
	}
}
