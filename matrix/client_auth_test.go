package matrix

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"github.com/zalando/go-keyring"
	"go.mau.fi/gomuks/pkg/hicli"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"maunium.net/go/mautrix/id"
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

type memoryPickleKeyring struct {
	entries map[string]string
	failSet bool
}

func (m *memoryPickleKeyring) Get(service, account string) (string, error) {
	value, ok := m.entries[service+"\x00"+account]
	if !ok {
		return "", keyring.ErrNotFound
	}
	return value, nil
}

func (m *memoryPickleKeyring) Set(service, account, password string) error {
	if m.failSet {
		return os.ErrPermission
	}
	m.entries[service+"\x00"+account] = password
	return nil
}

func (m *memoryPickleKeyring) Delete(service, account string) error {
	delete(m.entries, service+"\x00"+account)
	return nil
}

func withTestPickleKeyring(t *testing.T, store pickleKeyringStore) {
	t.Helper()
	pickleKeyringMu.Lock()
	previous := activePickleKeyring
	activePickleKeyring = store
	pickleKeyringMu.Unlock()
	t.Cleanup(func() {
		pickleKeyringMu.Lock()
		activePickleKeyring = previous
		pickleKeyringMu.Unlock()
	})
}

func TestPickleKeyUsesKeyringMigratesDiskAndSupportsBackupRead(t *testing.T) {
	ring := &memoryPickleKeyring{entries: make(map[string]string)}
	withTestPickleKeyring(t, ring)

	dir := t.TempDir()
	path := filepath.Join(dir, "crypto.key")

	// Fresh creation stores secret in keychain and leaves no plaintext crypto.key on disk.
	created, err := loadOrCreatePickleKey(path)
	if err != nil {
		t.Fatalf("create pickle key: %v", err)
	}
	if _, statErr := os.Stat(path); !os.IsNotExist(statErr) {
		t.Fatalf("expected plaintext crypto.key not to exist on disk, stat err = %v", statErr)
	}
	if _, statErr := os.Stat(filepath.Join(dir, pickleKeyRefFileName)); statErr != nil {
		t.Fatalf("expected crypto.key.ref on disk: %v", statErr)
	}
	reloaded, err := loadOrCreatePickleKey(path)
	if err != nil || !bytes.Equal(created, reloaded) {
		t.Fatalf("reloaded key = %x, %v; want %x", reloaded, err, created)
	}
	backupKey, err := ReadPickleKey(dir)
	if err != nil || !bytes.Equal(created, backupKey) {
		t.Fatalf("ReadPickleKey() = %x, %v; want %x", backupKey, err, created)
	}

	// A plaintext crypto.key that differs from the keychain item must never replace it: the keychain key
	// is the one the database was encrypted with. Both copies stay in place so the user can decide.
	stray := bytes.Repeat([]byte{0x42}, 32)
	if err := os.WriteFile(path, stray, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadOrCreatePickleKey(path); err == nil {
		t.Fatal("loadOrCreatePickleKey() accepted a crypto.key that conflicts with the keychain item")
	}
	if onDisk, readErr := os.ReadFile(filepath.Clean(path)); readErr != nil || !bytes.Equal(onDisk, stray) {
		t.Fatalf("conflicting crypto.key was modified or removed: %x, %v", onDisk, readErr)
	}
	afterConflict, found, err := loadPickleKeyFromKeyring(path)
	if err != nil || !found || !bytes.Equal(afterConflict, created) {
		t.Fatalf("keychain key changed after conflict: %x, found=%v, %v; want %x", afterConflict, found, err, created)
	}

	// A plaintext copy identical to the keychain item is a leftover and is removed.
	if err := os.WriteFile(path, created, 0o600); err != nil {
		t.Fatal(err)
	}
	same, err := loadOrCreatePickleKey(path)
	if err != nil || !bytes.Equal(same, created) {
		t.Fatalf("duplicate key = %x, %v; want %x", same, err, created)
	}
	if _, statErr := os.Stat(path); !os.IsNotExist(statErr) {
		t.Fatalf("expected duplicate plaintext crypto.key to be deleted, stat err = %v", statErr)
	}
	afterMigration, err := ReadPickleKey(dir)
	if err != nil || !bytes.Equal(afterMigration, created) {
		t.Fatalf("ReadPickleKey() after duplicate = %x, %v; want %x", afterMigration, err, created)
	}

	// Deleting clears both keychain entry and ref file.
	deletePickleKeyFromKeyring(path)
	if len(ring.entries) != 0 {
		t.Fatalf("expected keychain entries to be empty after delete, got %d", len(ring.entries))
	}
	if _, err := ReadPickleKey(dir); !os.IsNotExist(err) {
		t.Fatalf("ReadPickleKey() after delete err = %v, want os.ErrNotExist", err)
	}
}

func TestDeletePickleKeyRemovesKeychainItemAndRef(t *testing.T) {
	ring := &memoryPickleKeyring{entries: make(map[string]string)}
	withTestPickleKeyring(t, ring)

	dir := t.TempDir()
	if _, err := loadOrCreatePickleKey(filepath.Join(dir, "crypto.key")); err != nil {
		t.Fatalf("create pickle key: %v", err)
	}
	if len(ring.entries) != 1 {
		t.Fatalf("keychain entries = %d, want 1 before delete", len(ring.entries))
	}

	DeletePickleKey(dir)

	if len(ring.entries) != 0 {
		t.Fatalf("keychain entries = %d after DeletePickleKey, want 0", len(ring.entries))
	}
	if _, err := os.Stat(filepath.Join(dir, pickleKeyRefFileName)); !os.IsNotExist(err) {
		t.Fatalf("crypto.key.ref stat err = %v after DeletePickleKey, want not exist", err)
	}
}

func TestPickleKeyFallsBackToDiskWhenKeyringFails(t *testing.T) {
	ring := &memoryPickleKeyring{entries: make(map[string]string), failSet: true}
	withTestPickleKeyring(t, ring)

	dir := t.TempDir()
	path := filepath.Join(dir, "crypto.key")
	key, err := loadOrCreatePickleKey(path)
	if err != nil || len(key) != 32 {
		t.Fatalf("loadOrCreatePickleKey() = %d bytes, %v", len(key), err)
	}
	disk, err := os.ReadFile(filepath.Clean(path))
	if err != nil || !bytes.Equal(disk, key) {
		t.Fatalf("fallback disk key = %x, %v; want %x", disk, err, key)
	}
}
