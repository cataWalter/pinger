//go:build (darwin && cgo) || linux || windows

package notifications

import (
	"os"
	"path/filepath"
	"testing"

	"mychat/internal/testfs"
)

func TestNativeNotifierBeforeStartIsNoOp(t *testing.T) {
	notifier, ok := New().(*nativeNotifier)
	if !ok {
		t.Fatalf("New() returned %T, want *nativeNotifier", New())
	}
	if notifier.Supported() {
		t.Fatal("Supported() = true before Start()")
	}
	if got := notifier.Permission(); got != "unsupported" {
		t.Fatalf("Permission() = %q, want unsupported", got)
	}
	if got, err := notifier.RequestPermission(); err != nil || got != "unsupported" {
		t.Fatalf("RequestPermission() = (%q, %v), want (unsupported, nil)", got, err)
	}
	if err := notifier.Send(Message{Title: "hi", Body: "test", RoomID: "!r:example"}); err != nil {
		t.Fatalf("Send() before Start() error = %v", err)
	}
	if err := notifier.Close(); err != nil {
		t.Fatalf("Close() before Start() error = %v", err)
	}
}

func TestCacheNotificationIconRejectsFilePathAsDirectory(t *testing.T) {
	dir := testfs.TempDir(t)
	blocker := filepath.Join(dir, "not-a-directory")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := cacheNotificationIcon(blocker, []byte("icon")); err == nil {
		t.Fatal("expected error when icon cache directory path is a file")
	}
}

func TestCacheNotificationIconRewritesCorruptedCacheFile(t *testing.T) {
	dir := filepath.Join(testfs.TempDir(t), "icons")
	icon := []byte("expected png bytes")
	path, err := cacheNotificationIcon(dir, icon)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("corrupted"), 0o600); err != nil {
		t.Fatal(err)
	}
	repairedPath, err := cacheNotificationIcon(dir, icon)
	if err != nil || repairedPath != path {
		t.Fatalf("repair cache: path=%s err=%v", repairedPath, err)
	}
	got, err := os.ReadFile(filepath.Clean(path))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(icon) {
		t.Fatalf("repaired icon = %q, want %q", got, icon)
	}
}
