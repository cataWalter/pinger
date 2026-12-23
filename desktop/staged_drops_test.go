package desktop

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mychat/internal/testfs"
)

func TestStagedDroppedFileEndpointsPreviewSendAndDiscard(t *testing.T) {
	dir := testfs.TempDir(t)
	imgPath := filepath.Join(dir, "photo.png")
	pngBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde")
	if err := os.WriteFile(imgPath, pngBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	svgPath := filepath.Join(dir, "script.svg")
	if err := os.WriteFile(svgPath, []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), 0o600); err != nil {
		t.Fatal(err)
	}

	var store stagedDroppedFileStore
	now := time.Now()
	store.now = func() time.Time { return now }

	staged, err := store.Stage([]string{imgPath, svgPath})
	if err != nil {
		t.Fatalf("Stage() error = %v", err)
	}
	if len(staged) != 2 {
		t.Fatalf("Stage() count = %d, want 2", len(staged))
	}
	if staged[0].PreviewURL == "" || !strings.HasPrefix(staged[0].PreviewURL, "/media/ipc/staged/") {
		t.Fatalf("PNG staged item missing previewUrl: %+v", staged[0])
	}
	if staged[1].PreviewURL != "" {
		t.Fatalf("SVG staged item should not expose inline previewUrl: %+v", staged[1])
	}

	var sentRoom, sentName string
	var sentBytes []byte
	handler := mediaAssetHandler{
		stagedDrops: &store,
		sendAttachmentFn: func(_ context.Context, roomID, filename string, data []byte, _ bool, _ bool, _ int64) error {
			sentRoom = roomID
			sentName = filename
			sentBytes = append([]byte(nil), data...)
			return nil
		},
	}

	// Preview PNG returns safe Content-Type and security headers.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, staged[0].PreviewURL, nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET PNG preview status = %d, want 200", rec.Code)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("Content-Security-Policy") != mediaAssetCSP {
		t.Fatalf("missing security headers on staged preview: %+v", rec.Header())
	}

	// Direct GET on staged SVG forces application/octet-stream + attachment disposition.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/media/ipc/staged/"+staged[1].Token, nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET SVG staged status = %d, want 200", rec.Code)
	}
	if rec.Header().Get("Content-Type") != "application/octet-stream" || rec.Header().Get("Content-Disposition") != "attachment" {
		t.Fatalf("SVG staged headers = (%q, %q), want octet-stream + attachment", rec.Header().Get("Content-Type"), rec.Header().Get("Content-Disposition"))
	}

	// POST send uploads from disk without base64 and deletes the token.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/media/ipc/staged/"+staged[0].Token+"/send/%21room%3Aexample.org", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("POST send staged status = %d, want 204 (%s)", rec.Code, rec.Body.String())
	}
	if sentRoom != "!room:example.org" || sentName != "photo.png" || string(sentBytes) != string(pngBytes) {
		t.Fatalf("sent = (%q, %q, %d bytes), want (!room:example.org, photo.png, %d bytes)", sentRoom, sentName, len(sentBytes), len(pngBytes))
	}

	// Re-sending consumed token returns 404.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/media/ipc/staged/"+staged[0].Token+"/send/%21room%3Aexample.org", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("re-send consumed token status = %d, want 404", rec.Code)
	}

	// DELETE discards SVG token.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/media/ipc/staged/"+staged[1].Token, nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE staged status = %d, want 204", rec.Code)
	}
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/media/ipc/staged/"+staged[1].Token, nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("GET deleted token status = %d, want 404", rec.Code)
	}
}
