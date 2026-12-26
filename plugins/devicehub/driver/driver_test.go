package driver

import (
	"errors"
	"strings"
	"testing"
)

func TestRegistryUnknownProtocol(t *testing.T) {
	_, err := New("definitely-not-registered", "ep", nil)
	if err == nil {
		t.Fatal("unknown protocol should fail")
	}
	var unknown ErrUnknownProtocol
	if !errors.As(err, &unknown) {
		t.Fatalf("error type = %T, want ErrUnknownProtocol", err)
	}
	if unknown.Protocol != "definitely-not-registered" {
		t.Fatalf("protocol = %q", unknown.Protocol)
	}
	if msg := err.Error(); !strings.Contains(msg, "definitely-not-registered") || !strings.Contains(msg, "unknown protocol") {
		t.Fatalf("error message = %q", msg)
	}
}
