package desktop

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/zalando/go-keyring"

	"mychat/internal/testfs"
)

func TestRemoveRetiredFeatureFilesRemovesRelationshipDatabases(t *testing.T) {
	dataDir := testfs.TempDir(t)
	retired := []string{
		filepath.Join(dataDir, "relationship-health.db"),
		filepath.Join(dataDir, "relationship-health.db-wal"),
		filepath.Join(dataDir, "accounts", "0123456789abcdef0123456789abcdef", "relationship-health.db"),
	}
	kept := []string{
		filepath.Join(dataDir, "matrix.db"),
		filepath.Join(dataDir, "accounts", "0123456789abcdef0123456789abcdef", "matrix.db"),
	}
	for _, path := range append(append([]string{}, retired...), kept...) {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("data"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := removeRetiredFeatureFiles(dataDir); err != nil {
		t.Fatalf("removeRetiredFeatureFiles() error = %v", err)
	}
	for _, path := range retired {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Errorf("%s still exists after cleanup (err = %v)", path, err)
		}
	}
	for _, path := range kept {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("%s was removed: %v", path, err)
		}
	}
	if err := removeRetiredFeatureFiles(dataDir); err != nil {
		t.Fatalf("second removeRetiredFeatureFiles() error = %v", err)
	}
}

func TestRemoveOnlineAIKeysDeletesKeysForConfiguredAndDefaultHosts(t *testing.T) {
	keyring.MockInit()
	account := func(host string) string { return aiOnlineKeychainAccount + host }
	for _, host := range []string{"custom.example", "fallback.example", "openrouter.ai", "matrix.example"} {
		if err := keyring.Set(aiOnlineKeychainService, account(host), "key"); err != nil {
			t.Fatalf("keyring.Set(%s) error = %v", host, err)
		}
	}
	preferences := map[string]any{
		aiOnlineEndpointPreference:         "https://custom.example/v1",
		aiOnlineFallbackServicesPreference: `[{"endpoint":"https://fallback.example/v1","model":"m","consent":true}]`,
	}
	if err := removeOnlineAIKeys(preferences); err != nil {
		t.Fatalf("removeOnlineAIKeys() error = %v", err)
	}
	for _, host := range []string{"custom.example", "fallback.example", "openrouter.ai"} {
		if _, err := keyring.Get(aiOnlineKeychainService, account(host)); !errors.Is(err, keyring.ErrNotFound) {
			t.Errorf("key for %s still exists (err = %v)", host, err)
		}
	}
	if _, err := keyring.Get(aiOnlineKeychainService, account("matrix.example")); err != nil {
		t.Errorf("unrelated key was removed: %v", err)
	}
	if err := removeOnlineAIKeys(preferences); err != nil {
		t.Fatalf("second removeOnlineAIKeys() error = %v, want missing entries to be ignored", err)
	}
}
