package matrix

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"go.mau.fi/gomuks/pkg/hicli"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func TestDeviceTrustFlags(t *testing.T) {
	tests := []struct {
		name     string
		trust    id.TrustState
		verified bool
		blocked  bool
	}{
		{name: "verified", trust: id.TrustStateVerified, verified: true},
		{name: "cross-signed verified", trust: id.TrustStateCrossSignedVerified, verified: true},
		{name: "unverified", trust: id.TrustStateUnset},
		{name: "blacklisted", trust: id.TrustStateBlacklisted, blocked: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			verified, blocked := deviceTrustFlags(test.trust)
			if verified != test.verified || blocked != test.blocked {
				t.Fatalf("deviceTrustFlags(%v) = (%v, %v), want (%v, %v)", test.trust, verified, blocked, test.verified, test.blocked)
			}
		})
	}
}

func TestSetBlockedDeviceTrust(t *testing.T) {
	unverified := &id.Device{Trust: id.TrustStateUnset}
	if err := setBlockedDeviceTrust(unverified, true); err != nil {
		t.Fatalf("block unverified device: %v", err)
	}
	if unverified.Trust != id.TrustStateBlacklisted {
		t.Fatalf("blocked trust = %v, want blacklisted", unverified.Trust)
	}
	if err := setBlockedDeviceTrust(unverified, false); err != nil {
		t.Fatalf("unblock device: %v", err)
	}
	if unverified.Trust != id.TrustStateUnset {
		t.Fatalf("unblocked trust = %v, want unset", unverified.Trust)
	}
	if err := setBlockedDeviceTrust(&id.Device{Trust: id.TrustStateCrossSignedVerified}, true); err == nil {
		t.Fatal("blocking verified device succeeded")
	}
}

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
	path := filepath.Join(testfs.TempDir(t), "crypto.key")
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
	path := filepath.Join(testfs.TempDir(t), "crypto.key")
	if err := os.WriteFile(path, []byte("short"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadOrCreatePickleKey(path); err == nil {
		t.Fatal("loadOrCreatePickleKey() accepted a partial key")
	}
}

func TestLoadOrCreatePickleKeyStoresPlainKeyOnDisk(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "crypto.key")
	key, err := loadOrCreatePickleKey(path)
	if err != nil || len(key) != 32 {
		t.Fatalf("loadOrCreatePickleKey() = %d bytes, %v", len(key), err)
	}
	disk, err := os.ReadFile(filepath.Clean(path))
	if err != nil || !bytes.Equal(disk, key) {
		t.Fatalf("on-disk key = %x, %v; want %x", disk, err, key)
	}
	reloaded, err := loadOrCreatePickleKey(path)
	if err != nil || !bytes.Equal(reloaded, key) {
		t.Fatalf("reloaded key = %x, %v; want %x", reloaded, err, key)
	}
}
