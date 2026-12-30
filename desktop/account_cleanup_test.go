package desktop

import (
	"os"
	"path/filepath"
	"testing"

	"mychat/internal/testfs"
)

const (
	testSurvivorAccountID = "0123456789abcdef0123456789abcdef"
	testOtherAccountID    = "fedcba9876543210fedcba9876543210"
)

func writeCleanupText(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func readCleanupText(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Clean(path))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func writeLegacyRegistry(t *testing.T, dataDir, activeID string) {
	t.Helper()
	writeCleanupText(t, filepath.Join(dataDir, "accounts.json"), `{"accounts":[],"activeAccountId":"`+activeID+`"}`)
}

func newLegacyCleanupService(t *testing.T, dataDir, mediaRoot string) *AppService {
	t.Helper()
	shared, _, _, err := openSharedPreferences(dataDir, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = shared.Close() })
	return &AppService{dataDir: dataDir, mediaCacheRoot: mediaRoot, sharedPreferences: shared}
}

func assertCleanupPathExists(t *testing.T, path string, want bool) {
	t.Helper()
	_, err := os.Stat(path)
	if got := err == nil; got != want {
		t.Errorf("%s exists = %t, want %t", path, got, want)
	}
}

func TestLegacyPrimaryCleanupRemovesOtherAccounts(t *testing.T) {
	dataDir := testfs.TempDir(t)
	mediaRoot := testfs.TempDir(t)
	writeCleanupText(t, filepath.Join(dataDir, "matrix.db"), "primary")
	writeCleanupText(t, filepath.Join(dataDir, "crypto.key"), "primary-key")
	writeCleanupText(t, filepath.Join(dataDir, "accounts", testOtherAccountID, "matrix.db"), "other")
	writeCleanupText(t, filepath.Join(mediaRoot, "avatar-0123456789abcdef"), "primary-avatar")
	writeCleanupText(t, filepath.Join(mediaRoot, testOtherAccountID, "file"), "other")
	// The active secondary account has no database, so the migration must fall back to the primary account.
	writeLegacyRegistry(t, dataDir, testSurvivorAccountID)
	service := newLegacyCleanupService(t, dataDir, mediaRoot)

	if err := service.migrateLegacyAccounts(dataDir, mediaRoot); err != nil {
		t.Fatal(err)
	}
	if service.AccountCleanupPending() {
		t.Fatal("cleanup is pending after a complete run")
	}
	if got := readCleanupText(t, filepath.Join(dataDir, "matrix.db")); got != "primary" {
		t.Fatalf("primary database = %q, want primary", got)
	}
	assertCleanupPathExists(t, filepath.Join(dataDir, "accounts"), false)
	assertCleanupPathExists(t, filepath.Join(dataDir, "accounts.json"), false)
	assertCleanupPathExists(t, filepath.Join(mediaRoot, "avatar-0123456789abcdef"), true)
	assertCleanupPathExists(t, filepath.Join(mediaRoot, testOtherAccountID), false)
}

func TestLegacySecondaryPromotionKeepsSurvivorData(t *testing.T) {
	dataDir := testfs.TempDir(t)
	mediaRoot := testfs.TempDir(t)
	writeLegacyRegistry(t, dataDir, testSurvivorAccountID)
	writeCleanupText(t, filepath.Join(dataDir, "matrix.db"), "primary")
	writeCleanupText(t, filepath.Join(dataDir, "crypto.key"), "primary-key")
	writeCleanupText(t, filepath.Join(dataDir, "accounts", testSurvivorAccountID, "matrix.db"), "survivor")
	writeCleanupText(t, filepath.Join(dataDir, "accounts", testSurvivorAccountID, "crypto.key"), "survivor-key")
	writeCleanupText(t, filepath.Join(dataDir, "accounts", testOtherAccountID, "matrix.db"), "other")
	writeCleanupText(t, filepath.Join(mediaRoot, "avatar-0123456789abcdef"), "primary-avatar")
	writeCleanupText(t, filepath.Join(mediaRoot, testSurvivorAccountID, "file"), "survivor")
	service := newLegacyCleanupService(t, dataDir, mediaRoot)

	if err := service.migrateLegacyAccounts(dataDir, mediaRoot); err != nil {
		t.Fatal(err)
	}
	if service.AccountCleanupPending() {
		t.Fatal("cleanup is pending after a complete promotion")
	}
	if got := readCleanupText(t, filepath.Join(dataDir, "matrix.db")); got != "survivor" {
		t.Fatalf("root database = %q, want the survivor's database", got)
	}
	if got := readCleanupText(t, filepath.Join(dataDir, "crypto.key")); got != "survivor-key" {
		t.Fatalf("root key = %q, want the survivor's key", got)
	}
	for _, name := range []string{"accounts.json", "accounts", "migrated-" + testSurvivorAccountID} {
		assertCleanupPathExists(t, filepath.Join(dataDir, name), false)
	}
	assertCleanupPathExists(t, filepath.Join(mediaRoot, "avatar-0123456789abcdef"), false)
	assertCleanupPathExists(t, filepath.Join(mediaRoot, testSurvivorAccountID), false)
}

func TestLegacySecondaryPromotionResumesAfterInterruption(t *testing.T) {
	tests := []struct {
		name  string
		setup func(t *testing.T, dataDir string)
	}{
		{
			name: "before the promotion marker",
			setup: func(t *testing.T, dataDir string) {
				writeCleanupText(t, filepath.Join(dataDir, "matrix.db"), "primary")
				writeCleanupText(t, filepath.Join(dataDir, "migrated-"+testSurvivorAccountID, "matrix.db"), "survivor")
			},
		},
		{
			name: "after the promotion marker",
			setup: func(t *testing.T, dataDir string) {
				writeCleanupText(t, filepath.Join(dataDir, "matrix.db"), "survivor")
				writeCleanupText(t, filepath.Join(dataDir, "migrated-"+testSurvivorAccountID, promotionMarkerName), "")
				writeCleanupText(t, filepath.Join(dataDir, "migrated-"+testSurvivorAccountID, "crypto.key"), "survivor-key")
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dataDir := testfs.TempDir(t)
			mediaRoot := testfs.TempDir(t)
			writeLegacyRegistry(t, dataDir, testSurvivorAccountID)
			tt.setup(t, dataDir)
			service := newLegacyCleanupService(t, dataDir, mediaRoot)

			if err := service.migrateLegacyAccounts(dataDir, mediaRoot); err != nil {
				t.Fatal(err)
			}
			if got := readCleanupText(t, filepath.Join(dataDir, "matrix.db")); got != "survivor" {
				t.Fatalf("root database = %q, want the survivor's database", got)
			}
			for _, name := range []string{"accounts.json", "migrated-" + testSurvivorAccountID} {
				assertCleanupPathExists(t, filepath.Join(dataDir, name), false)
			}
		})
	}
}

func TestLegacyCleanupRetryStaysPendingUntilMediaRootIsFixed(t *testing.T) {
	dataDir := testfs.TempDir(t)
	mediaRoot := filepath.Join(dataDir, "media")
	writeCleanupText(t, filepath.Join(dataDir, "matrix.db"), "primary")
	writeCleanupText(t, filepath.Join(dataDir, "accounts", testOtherAccountID, "matrix.db"), "other")
	writeLegacyRegistry(t, dataDir, primaryAccountID)
	// A regular file where the media directory should be makes the media cleanup fail.
	writeCleanupText(t, mediaRoot, "not a directory")
	service := newLegacyCleanupService(t, dataDir, mediaRoot)

	if err := service.migrateLegacyAccounts(dataDir, mediaRoot); err != nil {
		t.Fatal(err)
	}
	if !service.AccountCleanupPending() {
		t.Fatal("cleanup is not pending while the media root is unreadable")
	}
	assertCleanupPathExists(t, filepath.Join(dataDir, "accounts.json"), true)
	if !service.RetryAccountCleanup() {
		t.Fatal("retry reported cleanup complete while the media root is unreadable")
	}

	if err := os.Remove(mediaRoot); err != nil {
		t.Fatal(err)
	}
	writeCleanupText(t, filepath.Join(mediaRoot, testOtherAccountID, "file"), "other")
	writeCleanupText(t, filepath.Join(mediaRoot, "active-media"), "primary")
	if service.RetryAccountCleanup() || service.AccountCleanupPending() {
		t.Fatal("cleanup is still pending after the media root was fixed")
	}
	assertCleanupPathExists(t, filepath.Join(mediaRoot, testOtherAccountID), false)
	assertCleanupPathExists(t, filepath.Join(mediaRoot, "active-media"), true)
	assertCleanupPathExists(t, filepath.Join(dataDir, "accounts.json"), false)
	if got := readCleanupText(t, filepath.Join(dataDir, "matrix.db")); got != "primary" {
		t.Fatalf("primary database = %q, want primary", got)
	}
}

func TestLegacyCorruptAccountsRegistryIsFatal(t *testing.T) {
	dataDir := testfs.TempDir(t)
	writeCleanupText(t, filepath.Join(dataDir, "accounts.json"), "{not json")
	writeCleanupText(t, filepath.Join(dataDir, "accounts", testOtherAccountID, "matrix.db"), "other")
	service := newLegacyCleanupService(t, dataDir, "")

	if err := service.migrateLegacyAccounts(dataDir, ""); err == nil {
		t.Fatal("corrupt legacy registry did not fail the migration")
	}
	assertCleanupPathExists(t, filepath.Join(dataDir, "accounts", testOtherAccountID, "matrix.db"), true)
}
