package desktop

import (
	"archive/zip"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

func TestProfileBackupSnapshotsDatabasesMediaAndBrowserStorage(t *testing.T) {
	root := t.TempDir()
	dataDir := filepath.Join(root, "profile")
	mediaDir := filepath.Join(root, "media")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(mediaDir, 0o700); err != nil {
		t.Fatal(err)
	}
	createProfileTestDatabase(t, filepath.Join(dataDir, "matrix.db"))
	createProfileTestDatabase(t, filepath.Join(dataDir, "preferences.db"))
	for path, contents := range map[string]string{
		filepath.Join(dataDir, "crypto.key"):         "pickle key",
		filepath.Join(dataDir, "accounts.json"):      `{"active":"primary"}`,
		filepath.Join(dataDir, "data-location.json"): `{"dataDir":"do not restore"}`,
		filepath.Join(mediaDir, "image.png"):         "cached media",
	} {
		if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dataDir, "matrix.db-wal"), []byte("stale WAL"), 0o600); err != nil {
		t.Fatal(err)
	}
	archivePath := filepath.Join(root, "profile.zip")
	webStorage := map[string]string{"pinger.room-drafts.v1": `{"drafts":[]}`}

	if err := createProfileBackup(archivePath, dataDir, mediaDir, webStorage, ""); err != nil {
		t.Fatalf("createProfileBackup() error = %v", err)
	}
	archive, err := zip.OpenReader(archivePath)
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	entries := make(map[string]*zip.File)
	for _, entry := range archive.File {
		entries[entry.Name] = entry
	}
	for _, name := range []string{
		"manifest.json",
		"webstorage.json",
		"profile/matrix.db",
		"profile/preferences.db",
		"profile/crypto.key",
		"profile/accounts.json",
		"media/image.png",
	} {
		if entries[name] == nil {
			t.Errorf("backup is missing %q", name)
		}
	}
	for _, name := range []string{"profile/data-location.json", "profile/matrix.db-wal"} {
		if entries[name] != nil {
			t.Errorf("backup unexpectedly contains %q", name)
		}
	}
	if mode := entries["profile/crypto.key"].Mode().Perm(); mode != 0o600 {
		t.Errorf("crypto.key archive permissions = %04o, want 0600", mode)
	}
	var manifest profileBackupManifest
	manifestBytes, err := readProfileArchiveEntry(entries[profileBackupManifestName], 1<<20)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(manifestBytes, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Encryption != "none" || !manifest.IncludesMedia || !manifest.IncludesWebStorage {
		t.Fatalf("backup manifest = %+v, want complete unencrypted profile", manifest)
	}

	stage, err := stageProfileRestoreArchive(archivePath, filepath.Join(root, "restored-profile"), filepath.Join(root, "restored-media"), "")
	if err != nil {
		t.Fatalf("stageProfileRestoreArchive() error = %v", err)
	}
	t.Cleanup(func() {
		_ = os.RemoveAll(stage.dataStageRoot)
		_ = os.RemoveAll(stage.mediaStageRoot)
	})
	for stagedPath, want := range map[string]string{
		filepath.Join(stage.dataStageRoot, "new", "crypto.key"):                 "pickle key",
		filepath.Join(stage.mediaStageRoot, "new", "image.png"):                 "cached media",
		filepath.Join(stage.dataStageRoot, "new", profileWebStoragePendingName): `{"pinger.room-drafts.v1":"{\"drafts\":[]}"}`,
	} {
		got, readErr := os.ReadFile(stagedPath)
		if readErr != nil {
			t.Fatalf("read staged %q: %v", stagedPath, readErr)
		}
		if string(got) != want {
			t.Errorf("staged %q = %q, want %q", stagedPath, got, want)
		}
	}
	assertProfileTestDatabase(t, filepath.Join(stage.dataStageRoot, "new", "matrix.db"))
}

func TestStageProfileRestoreRejectsUnsafeEntries(t *testing.T) {
	tests := []struct {
		name      string
		entryName string
	}{
		{name: "traversal", entryName: "profile/../escape.txt"},
		{name: "reserved crypto key ref", entryName: "profile/crypto.key.ref"},
		{name: "nested crypto key ref", entryName: "profile/nested/crypto.key.ref"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			archivePath := filepath.Join(root, "unsafe.zip")
			file, err := os.Create(filepath.Clean(archivePath))
			if err != nil {
				t.Fatal(err)
			}
			writer := zip.NewWriter(file)
			manifest, err := writer.Create(profileBackupManifestName)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = manifest.Write([]byte(`{"format":"pinger-profile-backup","version":1,"encryption":"none","includesMedia":true,"includesWebStorage":true}`)); err != nil {
				t.Fatal(err)
			}
			storage, err := writer.Create(profileBackupWebStorageName)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = storage.Write([]byte(`{}`)); err != nil {
				t.Fatal(err)
			}
			unsafe, err := writer.Create(tt.entryName)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = unsafe.Write([]byte("outside")); err != nil {
				t.Fatal(err)
			}
			if err = writer.Close(); err != nil {
				t.Fatal(err)
			}
			if err = file.Close(); err != nil {
				t.Fatal(err)
			}

			_, err = stageProfileRestoreArchive(archivePath, filepath.Join(root, "profile"), filepath.Join(root, "media"), "")
			if err == nil {
				t.Fatalf("stageProfileRestoreArchive() accepted entry %q", tt.entryName)
			}
			if _, statErr := os.Stat(filepath.Join(root, "escape.txt")); !errors.Is(statErr, os.ErrNotExist) {
				t.Fatalf("traversal destination exists or could not be inspected: %v", statErr)
			}
		})
	}
}

func TestProfileRestoreRollsBackWhenStartupDoesNotComplete(t *testing.T) {
	dataDir, mediaDir, marker := createProfileRestoreFixture(t)
	markerPath := profileRestoreMarkerPath(dataDir)
	if err := writeProfileRestoreMarker(markerPath, marker); err != nil {
		t.Fatal(err)
	}
	if err := applyPendingProfileRestore(dataDir, mediaDir); err != nil {
		t.Fatalf("applyPendingProfileRestore() error = %v", err)
	}
	if got := readProfileTestFile(t, filepath.Join(dataDir, "new.txt")); got != "new profile" {
		t.Fatalf("restored file = %q, want new profile", got)
	}
	if err := applyPendingProfileRestore(dataDir, mediaDir); err != nil {
		t.Fatalf("startup rollback error = %v", err)
	}
	if got := readProfileTestFile(t, filepath.Join(dataDir, "old.txt")); got != "old profile" {
		t.Fatalf("rolled-back profile = %q, want old profile", got)
	}
	if got := readProfileTestFile(t, filepath.Join(mediaDir, "old.bin")); got != "old media" {
		t.Fatalf("rolled-back media = %q, want old media", got)
	}
	if _, err := os.Stat(markerPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("restore marker remains after rollback: %v", err)
	}
}

func TestProfileRestoreRecoversInterruptedApply(t *testing.T) {
	dataDir, mediaDir, marker := createProfileRestoreFixture(t)
	marker.Phase = profileRestoreMarkerApplying
	marker.HadData = true
	marker.HadMedia = true
	if err := os.Rename(dataDir, filepath.Join(marker.DataStageRoot, "old")); err != nil {
		t.Fatal(err)
	}
	if err := writeProfileRestoreMarker(profileRestoreMarkerPath(dataDir), marker); err != nil {
		t.Fatal(err)
	}

	if err := applyPendingProfileRestore(dataDir, mediaDir); err != nil {
		t.Fatalf("recover interrupted profile restore: %v", err)
	}
	if got := readProfileTestFile(t, filepath.Join(dataDir, "old.txt")); got != "old profile" {
		t.Fatalf("recovered profile = %q, want old profile", got)
	}
	if got := readProfileTestFile(t, filepath.Join(mediaDir, "old.bin")); got != "old media" {
		t.Fatalf("recovered media = %q, want old media", got)
	}
}

func TestFinishProfileRestoreKeepsRestoredData(t *testing.T) {
	dataDir, mediaDir, marker := createProfileRestoreFixture(t)
	if err := writeProfileRestoreMarker(profileRestoreMarkerPath(dataDir), marker); err != nil {
		t.Fatal(err)
	}
	if err := applyPendingProfileRestore(dataDir, mediaDir); err != nil {
		t.Fatalf("applyPendingProfileRestore() error = %v", err)
	}
	if err := finishPendingProfileRestore(dataDir, mediaDir); err != nil {
		t.Fatalf("finishPendingProfileRestore() error = %v", err)
	}
	if got := readProfileTestFile(t, filepath.Join(dataDir, "new.txt")); got != "new profile" {
		t.Fatalf("restored profile = %q, want new profile", got)
	}
	if got := readProfileTestFile(t, filepath.Join(mediaDir, "new.bin")); got != "new media" {
		t.Fatalf("restored media = %q, want new media", got)
	}
}

func createProfileRestoreFixture(t *testing.T) (string, string, profileRestoreMarker) {
	t.Helper()
	root := t.TempDir()
	dataDir, mediaDir := filepath.Join(root, "profile"), filepath.Join(root, "media")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(mediaDir, 0o700); err != nil {
		t.Fatal(err)
	}
	writeProfileTestFile(t, filepath.Join(dataDir, "old.txt"), "old profile")
	writeProfileTestFile(t, filepath.Join(mediaDir, "old.bin"), "old media")
	dataStageRoot, err := os.MkdirTemp(root, ".profile-restore-*")
	if err != nil {
		t.Fatal(err)
	}
	mediaStageRoot, err := os.MkdirTemp(root, ".media-restore-*")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Mkdir(filepath.Join(dataStageRoot, "new"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err = os.Mkdir(filepath.Join(mediaStageRoot, "new"), 0o700); err != nil {
		t.Fatal(err)
	}
	writeProfileTestFile(t, filepath.Join(dataStageRoot, "new", "new.txt"), "new profile")
	writeProfileTestFile(t, filepath.Join(mediaStageRoot, "new", "new.bin"), "new media")
	return dataDir, mediaDir, profileRestoreMarker{
		Version:        profileRestoreMarkerVersion,
		Phase:          profileRestoreMarkerPending,
		DataDir:        dataDir,
		MediaDir:       mediaDir,
		DataStageRoot:  dataStageRoot,
		MediaStageRoot: mediaStageRoot,
	}
}

func createProfileTestDatabase(t *testing.T, path string) {
	t.Helper()
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("CREATE TABLE profile_test (value TEXT NOT NULL); INSERT INTO profile_test VALUES ('saved')"); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
}

func assertProfileTestDatabase(t *testing.T, path string) {
	t.Helper()
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var got string
	if err = db.QueryRow("SELECT value FROM profile_test").Scan(&got); err != nil {
		t.Fatal(err)
	}
	if got != "saved" {
		t.Fatalf("database value = %q, want saved", got)
	}
}

func writeProfileTestFile(t *testing.T, path, contents string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestEncryptedProfileBackupRoundTripAndTamperRejection(t *testing.T) {
	root := t.TempDir()
	dataDir := filepath.Join(root, "profile")
	mediaDir := filepath.Join(root, "media")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(mediaDir, 0o700); err != nil {
		t.Fatal(err)
	}
	createProfileTestDatabase(t, filepath.Join(dataDir, "matrix.db"))
	createProfileTestDatabase(t, filepath.Join(dataDir, "preferences.db"))
	writeProfileTestFile(t, filepath.Join(dataDir, "crypto.key"), "super-secret-pickle-key")
	writeProfileTestFile(t, filepath.Join(mediaDir, "photo.jpg"), "cached image bytes")

	archivePath := filepath.Join(root, "profile.pinger-backup")
	const passphrase = "correct-horse-battery-staple"
	webStorage := map[string]string{"pinger.drafts": `{"!room":"hello"}`}

	if err := createProfileBackup(archivePath, dataDir, mediaDir, webStorage, "short"); err == nil {
		t.Fatal("expected short passphrase to be rejected")
	}
	if err := createProfileBackup(archivePath, dataDir, mediaDir, webStorage, passphrase); err != nil {
		t.Fatalf("createProfileBackup(encrypted) error = %v", err)
	}

	raw, err := os.ReadFile(filepath.Clean(archivePath))
	if err != nil {
		t.Fatal(err)
	}
	if string(raw[:len(profileBackupEncryptedMagic)]) != profileBackupEncryptedMagic {
		t.Fatalf("encrypted backup missing magic header, got prefix %q", string(raw[:min(len(raw), 16)]))
	}
	if string(raw) == "" || errors.Is(func() error {
		_, zerr := zip.OpenReader(archivePath)
		return zerr
	}(), nil) {
		t.Fatal("encrypted backup should not open as a plaintext zip")
	}

	if _, err = stageProfileRestoreArchive(archivePath, filepath.Join(root, "r1"), filepath.Join(root, "m1"), ""); err == nil {
		t.Fatal("expected missing passphrase to fail restore")
	}
	if _, err = stageProfileRestoreArchive(archivePath, filepath.Join(root, "r2"), filepath.Join(root, "m2"), "wrong-passphrase"); err == nil {
		t.Fatal("expected wrong passphrase to fail restore")
	}

	stage, err := stageProfileRestoreArchive(archivePath, filepath.Join(root, "restored-profile"), filepath.Join(root, "restored-media"), passphrase)
	if err != nil {
		t.Fatalf("stageProfileRestoreArchive(encrypted) error = %v", err)
	}
	t.Cleanup(func() {
		_ = os.RemoveAll(stage.dataStageRoot)
		_ = os.RemoveAll(stage.mediaStageRoot)
	})
	if got := readProfileTestFile(t, filepath.Join(stage.dataStageRoot, "new", "crypto.key")); got != "super-secret-pickle-key" {
		t.Fatalf("restored crypto.key = %q, want super-secret-pickle-key", got)
	}
	if got := readProfileTestFile(t, filepath.Join(stage.mediaStageRoot, "new", "photo.jpg")); got != "cached image bytes" {
		t.Fatalf("restored photo.jpg = %q, want cached image bytes", got)
	}
	assertProfileTestDatabase(t, filepath.Join(stage.dataStageRoot, "new", "matrix.db"))

	// Flip a byte in the ciphertext and verify GCM rejects tampering.
	tamperedPath := filepath.Join(root, "tampered.pinger-backup")
	tampered := append([]byte(nil), raw...)
	tampered[len(tampered)-5] ^= 0xff
	writeProfileTestFile(t, tamperedPath, string(tampered))
	if _, err = stageProfileRestoreArchive(tamperedPath, filepath.Join(root, "r3"), filepath.Join(root, "m3"), passphrase); err == nil {
		t.Fatal("expected tampered encrypted backup to fail authentication")
	}
}

func readProfileTestFile(t *testing.T, path string) string {
	t.Helper()
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(contents)
}
