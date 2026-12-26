package totp

import (
	"strings"
	"testing"
	"time"

	"nexadmin/core/secret"
	"nexadmin/pkg/idgen"
)

const rfcSecret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" // base32("12345678901234567890")

func TestTOTPCodeAtAndVerify(t *testing.T) {
	if got, err := CodeAt(rfcSecret, time.Unix(59, 0)); err != nil || got != "287082" {
		t.Fatalf("CodeAt(59) = %q, %v; want 287082", got, err)
	}
	// 密钥大小写与空格不敏感。
	if got, err := CodeAt(" "+strings.ToLower(rfcSecret)+" ", time.Unix(59, 0)); err != nil || got != "287082" {
		t.Fatalf("CodeAt spaced lowercase = %q, %v", got, err)
	}
	if _, err := CodeAt("not-base32!", time.Unix(59, 0)); err == nil {
		t.Fatal("bad secret should fail")
	}

	now := time.Unix(59, 0) // 当前步长 1，允许 ±1
	for step, want := range map[int64]bool{0: true, 1: true, 2: true, 3: false} {
		code, err := CodeAt(rfcSecret, time.Unix(step*StepSeconds, 0))
		if err != nil {
			t.Fatalf("CodeAt step %d: %v", step, err)
		}
		gotStep, err := Verify(rfcSecret, code, now)
		if want {
			if err != nil || gotStep != step {
				t.Errorf("Verify(step %d) = %d, %v; want %d", step, gotStep, err, step)
			}
		} else if err == nil {
			t.Errorf("Verify(step %d) unexpectedly matched step %d", step, gotStep)
		}
	}
	if got, err := Verify(rfcSecret, " 287082 ", now); err != nil || got != 1 {
		t.Fatalf("Verify with spaces = %d, %v", got, err)
	}
	for _, code := range []string{"", "12345", "1234567", "12a456", "abcdef"} {
		if _, err := Verify(rfcSecret, code, now); err == nil {
			t.Errorf("Verify(%q) should reject malformed code", code)
		}
	}
	if _, err := Verify("bad!", "123456", now); err == nil {
		t.Fatal("Verify with bad secret should fail")
	}
	if got := hotp([]byte("12345678901234567890"), 1); got != "287082" {
		t.Fatalf("hotp step 1 = %q", got)
	}
}

func TestTOTPSecretAndURI(t *testing.T) {
	s1, err := GenerateSecret()
	if err != nil || len(s1) != 32 {
		t.Fatalf("GenerateSecret = %q, %v", s1, err)
	}
	if raw, err := b32.DecodeString(s1); err != nil || len(raw) != SecretBytes {
		t.Fatalf("decoded secret = %d bytes, %v", len(raw), err)
	}
	if s2, _ := GenerateSecret(); s2 == s1 {
		t.Fatal("two generated secrets should differ")
	}

	if got := urlEscape("Nex Admin/a?b:c"); got != "Nex%20Admin%2Fa%3Fb%3Ac" {
		t.Fatalf("urlEscape = %q", got)
	}
	uri := OTPAuthURI("Nex Admin", "alice@example.com", "ABC123")
	want := "otpauth://totp/Nex%20Admin:alice@example.com?secret=ABC123&issuer=Nex%20Admin&algorithm=SHA1&digits=6&period=30"
	if uri != want {
		t.Fatalf("OTPAuthURI = %q\nwant %q", uri, want)
	}

	if got := normRecovery(" AB-CD ef "); got != "abcdef" {
		t.Fatalf("normRecovery = %q", got)
	}
	if !looksLikeRecovery("abcde-fghjk") {
		t.Fatal("valid recovery shape rejected")
	}
	for _, code := range []string{
		"ABCDE-FGHJK",      // 大写不在字母表
		"abcde_fghjk",      // 分隔符必须是 -
		"abcde-fghj",       // 长度不对
		"abcde-fghjkx",     // 长度不对
		"abcde-fghil",      // i/l 不在字母表
		"00000-00000",      // 0 不在字母表
		"abcde-fghjk-more", // 长度不对
	} {
		if looksLikeRecovery(code) {
			t.Errorf("looksLikeRecovery(%q) = true, want false", code)
		}
	}

	codes, err := newRecoveryCodes()
	if err != nil || len(codes) != recoveryCount {
		t.Fatalf("newRecoveryCodes = %d, %v", len(codes), err)
	}
	seen := map[string]bool{}
	for _, c := range codes {
		if !looksLikeRecovery(c) {
			t.Fatalf("generated recovery code has unexpected shape: %q", c)
		}
		if seen[c] {
			t.Fatalf("duplicate recovery code %q", c)
		}
		seen[c] = true
	}
}

func TestTOTPSecretFallbackAndBeforeCreate(t *testing.T) {
	if err := idgen.Init(1); err != nil {
		t.Fatalf("idgen.Init: %v", err)
	}
	old := secret.Default()
	secret.SetDefault(nil)
	defer secret.SetDefault(old)

	if got, err := secretEncrypt("plain-secret"); err != nil || got != "plain-secret" {
		t.Fatalf("secretEncrypt without cipher = %q, %v", got, err)
	}
	if got, err := secretDecrypt("plain-secret"); err != nil || got != "plain-secret" {
		t.Fatalf("secretDecrypt plaintext = %q, %v", got, err)
	}

	var sec TOTPSecret
	if err := sec.BeforeCreate(nil); err != nil || sec.ID == 0 {
		t.Fatalf("TOTPSecret.BeforeCreate = id %d, %v", sec.ID, err)
	}
	existing := TOTPSecret{ID: 42}
	if err := existing.BeforeCreate(nil); err != nil || existing.ID != 42 {
		t.Fatalf("TOTPSecret.BeforeCreate should keep existing id: %d, %v", existing.ID, err)
	}
	var rec RecoveryRow
	if err := rec.BeforeCreate(nil); err != nil || rec.ID == 0 {
		t.Fatalf("RecoveryRow.BeforeCreate = id %d, %v", rec.ID, err)
	}
}

func TestTOTPRecoveryHash(t *testing.T) {
	old := secret.Default()
	cipher, err := secret.New(make([]byte, 32))
	if err != nil {
		t.Fatalf("secret.New: %v", err)
	}
	secret.SetDefault(cipher)
	defer secret.SetDefault(old)

	s := &Service{}
	h1, err := s.hashRecovery(1, 2, "abcde-fghjk")
	if err != nil || len(h1) != 64 {
		t.Fatalf("hashRecovery = %q, %v", h1, err)
	}
	// 大小写、连字符与空格归一化后得到同一个哈希。
	h2, err := s.hashRecovery(1, 2, " ABCDE FGHJK ")
	if err != nil || h2 != h1 {
		t.Fatalf("normalized hash = %q, %v; want %q", h2, err, h1)
	}
	if h, _ := s.hashRecovery(1, 3, "abcde-fghjk"); h == h1 {
		t.Fatal("different user should not share recovery hash")
	}
	if h, _ := s.hashRecovery(2, 2, "abcde-fghjk"); h == h1 {
		t.Fatal("different tenant should not share recovery hash")
	}
	if h, _ := s.hashRecovery(1, 2, "abcde-fghjm"); h == h1 {
		t.Fatal("different code should not share recovery hash")
	}

	if enc, err := secretEncrypt("hello"); err != nil || enc == "hello" || !secret.IsEncrypted(enc) {
		t.Fatalf("secretEncrypt with cipher = %q, %v", enc, err)
	} else if plain, err := secretDecrypt(enc); err != nil || plain != "hello" {
		t.Fatalf("secretDecrypt roundtrip = %q, %v", plain, err)
	}
}
