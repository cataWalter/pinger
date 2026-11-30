package matrix

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"go.mau.fi/gomuks/pkg/hicli"
	"go.mau.fi/gomuks/pkg/hicli/database"
)

func TestNeedsVerificationWaitsForDeviceCheck(t *testing.T) {
	engine := &hicli.HiClient{Account: &database.Account{}}
	client := &Client{engine: engine}

	if client.NeedsVerification() || client.Profile().Verified {
		t.Fatal("an unchecked saved session should neither prompt for recovery nor be marked verified")
	}

	engine.VerificationState.StateChecked = true
	if !client.NeedsVerification() || client.Profile().Verified {
		t.Fatal("a confirmed unverified session should prompt for recovery")
	}

	engine.VerificationState.IsVerified = true
	if client.NeedsVerification() || !client.Profile().Verified {
		t.Fatal("a confirmed verified session should not prompt for recovery")
	}
}

func TestLoadOrCreatePickleKeyRecoversFromEmptyKeyFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "crypto.key")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	key, err := loadOrCreatePickleKey(path)
	if err != nil {
		t.Fatalf("loadOrCreatePickleKey() error = %v", err)
	}
	if len(key) != 32 {
		t.Fatalf("key length = %d, want 32", len(key))
	}
	again, err := loadOrCreatePickleKey(path)
	if err != nil || !bytes.Equal(key, again) {
		t.Fatalf("second load = %x, %v; want the stored key %x", again, err, key)
	}
}

func TestLoadOrCreatePickleKeyRejectsPartialKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "crypto.key")
	if err := os.WriteFile(path, []byte("short"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadOrCreatePickleKey(path); err == nil {
		t.Fatal("loadOrCreatePickleKey() accepted a partial key")
	}
}
