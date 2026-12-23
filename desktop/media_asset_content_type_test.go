package desktop

import (
	"os"
	"path/filepath"
	"testing"

	"mychat/internal/testfs"
)

func TestMediaAssetContentTypeSniffsWebP(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "thumb")
	// RIFF container with a WEBP form type and a VP8 chunk, the layout written by most WebP encoders.
	webp := []byte("RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00")
	if err := os.WriteFile(path, webp, 0o600); err != nil {
		t.Fatalf("write sample: %v", err)
	}
	file, err := os.Open(path)
	if err != nil {
		t.Fatalf("open sample: %v", err)
	}
	defer file.Close()

	got, err := mediaAssetContentType(file, "")
	if err != nil {
		t.Fatalf("mediaAssetContentType() error = %v", err)
	}
	if got != "image/webp" {
		t.Fatalf("mediaAssetContentType() = %q, want image/webp", got)
	}
}
