package desktop

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode"

	"mychat/matrix"

	"mychat/internal/testfs"
)

func FuzzParseMediaAssetPath(f *testing.F) {
	for _, path := range []string{"/media/matrix/%21room%3Aexample.org/%24event", "/media/mxc/example.org/image", "/media/matrix/../event", "/media/matrix/room/%2Fescape", "/media/matrix/room/%00", "/media/matrix/room/event/extra", ""} {
		f.Add(path)
	}
	f.Fuzz(func(t *testing.T, path string) {
		source, roomID, eventID, err := parseMediaAssetPath(path)
		if err != nil {
			return
		}
		for _, segment := range []string{source, roomID, eventID} {
			if segment == "" || segment == "." || segment == ".." || strings.TrimSpace(segment) != segment || strings.ContainsAny(segment, "/\\") {
				t.Fatalf("accepted unsafe media segment %q", segment)
			}
			for _, char := range segment {
				if unicode.IsControl(char) {
					t.Fatalf("accepted control character in media segment %q", segment)
				}
			}
		}
		roundTrip := mediaAssetPathPrefix + strings.Join([]string{url.PathEscape(source), url.PathEscape(roomID), url.PathEscape(eventID)}, "/")
		newSource, newRoomID, newEventID, err := parseMediaAssetPath(roundTrip)
		if err != nil || newSource != source || newRoomID != roomID || newEventID != eventID {
			t.Fatalf("media path did not round-trip: %q", path)
		}
	})
}

type testMediaAssetSource struct {
	path        string
	previewPath string
	mimeType    string
	eventErr    error
	uriErr      error
	roomID      string
	eventID     string
	mediaURI    string
	previewed   bool
}

func (source *testMediaAssetSource) OpenMediaFileForEvent(_ context.Context, roomID, eventID string) (*os.File, string, error) {
	source.roomID, source.eventID = roomID, eventID
	if source.eventErr != nil {
		return nil, "", source.eventErr
	}
	file, err := os.Open(source.path)
	return file, source.mimeType, err
}

func (source *testMediaAssetSource) OpenMediaPreviewForEvent(_ context.Context, roomID, eventID string) (*os.File, string, error) {
	source.roomID, source.eventID, source.previewed = roomID, eventID, true
	if source.eventErr != nil {
		return nil, "", source.eventErr
	}
	file, err := os.Open(source.previewPath)
	return file, "", err
}

func (source *testMediaAssetSource) OpenMediaFileForURI(_ context.Context, mediaURI string) (*os.File, error) {
	source.mediaURI = mediaURI
	if source.uriErr != nil {
		return nil, source.uriErr
	}
	return os.Open(source.path)
}

func TestMediaAssetHandlerServesRangesAndEventMIME(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "media")
	if err := os.WriteFile(path, []byte("0123456789"), 0o600); err != nil {
		t.Fatalf("write media: %v", err)
	}
	source := &testMediaAssetSource{path: path, mimeType: "image/webp"}
	handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
	request := httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24photo", nil)
	request.Header.Set("Range", "bytes=2-5")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusPartialContent || response.Body.String() != "2345" {
		t.Fatalf("response = %d %q, want 206 with range bytes", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Content-Range"); got != "bytes 2-5/10" {
		t.Fatalf("Content-Range = %q, want bytes 2-5/10", got)
	}
	if got := response.Header().Get("Content-Type"); got != "image/webp" {
		t.Fatalf("Content-Type = %q, want image/webp", got)
	}
	if got := response.Header().Get("Accept-Ranges"); got != "bytes" {
		t.Fatalf("Accept-Ranges = %q, want bytes", got)
	}
	if got := response.Header().Get("Cache-Control"); got != "private, no-cache" {
		t.Fatalf("Cache-Control = %q, want private, no-cache", got)
	}
	if got := response.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
	}
	if got := response.Header().Get("Content-Security-Policy"); got != mediaAssetCSP {
		t.Fatalf("Content-Security-Policy = %q, want %q", got, mediaAssetCSP)
	}
	if got := response.Header().Get("ETag"); got == "" {
		t.Fatal("ETag header is missing")
	}
	if source.roomID != "!room:example.org" || source.eventID != "$photo" {
		t.Fatalf("resolved event = %q/%q", source.roomID, source.eventID)
	}
}

func TestMediaAssetHandlerBlocksActiveContentTypesAndInvalidatesCacheEpoch(t *testing.T) {
	dir := testfs.TempDir(t)
	htmlPath := filepath.Join(dir, "payload")
	if err := os.WriteFile(htmlPath, []byte("<!doctype html><script>alert(1)</script>"), 0o600); err != nil {
		t.Fatalf("write payload: %v", err)
	}
	svgPath := filepath.Join(dir, "vector")
	if err := os.WriteFile(svgPath, []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), 0o600); err != nil {
		t.Fatalf("write svg: %v", err)
	}

	cases := []struct {
		name     string
		path     string
		mimeType string
	}{
		{name: "declared HTML", path: htmlPath, mimeType: "text/html; charset=utf-8"},
		{name: "sniffed HTML", path: htmlPath, mimeType: ""},
		{name: "declared SVG", path: svgPath, mimeType: "image/svg+xml"},
		{name: "declared XHTML", path: htmlPath, mimeType: "application/xhtml+xml"},
		{name: "declared JS", path: htmlPath, mimeType: "application/javascript"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			source := &testMediaAssetSource{path: tc.path, mimeType: tc.mimeType}
			handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24active", nil))
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", response.Code)
			}
			if got := response.Header().Get("Content-Type"); got != "application/octet-stream" {
				t.Fatalf("Content-Type = %q, want application/octet-stream", got)
			}
			if got := response.Header().Get("Content-Disposition"); got != "attachment" {
				t.Fatalf("Content-Disposition = %q, want attachment", got)
			}
			if got := response.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
			}
			if got := response.Header().Get("Content-Security-Policy"); got != mediaAssetCSP {
				t.Fatalf("Content-Security-Policy = %q, want %q", got, mediaAssetCSP)
			}
		})
	}

	// Verify ETag changes when cacheEpoch advances (e.g. after ClearMediaCache / Logout).
	imgPath := filepath.Join(dir, "img")
	if err := os.WriteFile(imgPath, []byte("GIF89a"), 0o600); err != nil {
		t.Fatalf("write img: %v", err)
	}
	epoch := int64(1)
	source := &testMediaAssetSource{path: imgPath, mimeType: "image/gif"}
	handler := mediaAssetHandler{
		currentClient: func() mediaAssetSource { return source },
		cacheEpoch:    func() int64 { return epoch },
	}
	first := httptest.NewRecorder()
	handler.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24gif", nil))
	etag := first.Header().Get("ETag")
	if etag == "" {
		t.Fatal("missing initial ETag")
	}

	revalidated := httptest.NewRecorder()
	revalReq := httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24gif", nil)
	revalReq.Header.Set("If-None-Match", etag)
	handler.ServeHTTP(revalidated, revalReq)
	if revalidated.Code != http.StatusNotModified {
		t.Fatalf("same-epoch If-None-Match status = %d, want 304", revalidated.Code)
	}

	epoch = 2
	afterClear := httptest.NewRecorder()
	afterReq := httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24gif", nil)
	afterReq.Header.Set("If-None-Match", etag)
	handler.ServeHTTP(afterClear, afterReq)
	if afterClear.Code != http.StatusOK || afterClear.Header().Get("ETag") == etag {
		t.Fatalf("post-clear status = %d etag = %q, want 200 with new ETag", afterClear.Code, afterClear.Header().Get("ETag"))
	}
}

func TestMediaAssetHandlerServesVoiceNotesAsAudioWAV(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "media")
	if err := os.WriteFile(path, []byte("RIFF\x24\x00\x00\x00WAVEfmt "), 0o600); err != nil {
		t.Fatalf("write media: %v", err)
	}
	source := &testMediaAssetSource{path: path, mimeType: "audio/wave"}
	handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
	request := httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24voice", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.Code)
	}
	if got := response.Header().Get("Content-Type"); got != "audio/wav" {
		t.Fatalf("Content-Type = %q, want audio/wav", got)
	}
}

func TestMediaAssetHandlerServesPreviewSizeFromPreviewSource(t *testing.T) {
	dir := testfs.TempDir(t)
	fullPath := filepath.Join(dir, "full")
	previewPath := filepath.Join(dir, "preview")
	if err := os.WriteFile(fullPath, []byte("full-size-original"), 0o600); err != nil {
		t.Fatalf("write original media: %v", err)
	}
	if err := os.WriteFile(previewPath, []byte("small-preview"), 0o600); err != nil {
		t.Fatalf("write preview media: %v", err)
	}
	const eventPath = "/media/matrix/%21room%3Aexample.org/%24photo"

	source := &testMediaAssetSource{path: fullPath, previewPath: previewPath, mimeType: "image/webp"}
	handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
	preview := httptest.NewRecorder()
	handler.ServeHTTP(preview, httptest.NewRequest(http.MethodGet, eventPath+"?size=preview", nil))
	if preview.Code != http.StatusOK || preview.Body.String() != "small-preview" || !source.previewed {
		t.Fatalf("preview = %d %q (previewed %v), want preview bytes from preview source", preview.Code, preview.Body.String(), source.previewed)
	}

	source = &testMediaAssetSource{path: fullPath, previewPath: previewPath, mimeType: "image/webp"}
	handler = mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
	full := httptest.NewRecorder()
	handler.ServeHTTP(full, httptest.NewRequest(http.MethodGet, eventPath, nil))
	if full.Code != http.StatusOK || full.Body.String() != "full-size-original" || source.previewed {
		t.Fatalf("full = %d %q (previewed %v), want original bytes from event source", full.Code, full.Body.String(), source.previewed)
	}
}

func TestMediaAssetHandlerDoesNotCacheErrorsAndNormalizesJPG(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "media")
	if err := os.WriteFile(path, []byte("jpeg-bytes"), 0o600); err != nil {
		t.Fatalf("write media: %v", err)
	}
	jpgSource := &testMediaAssetSource{path: path, mimeType: "image/jpg"}
	handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return jpgSource }}
	okResp := httptest.NewRecorder()
	handler.ServeHTTP(okResp, httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24jpg", nil))
	if okResp.Code != http.StatusOK || okResp.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("jpg response = %d %q, want 200 image/jpeg", okResp.Code, okResp.Header().Get("Content-Type"))
	}

	errSource := &testMediaAssetSource{eventErr: matrix.ErrMediaNotFound}
	errHandler := mediaAssetHandler{currentClient: func() mediaAssetSource { return errSource }}
	errResp := httptest.NewRecorder()
	errHandler.ServeHTTP(errResp, httptest.NewRequest(http.MethodGet, "/media/matrix/%21room%3Aexample.org/%24missing", nil))
	if errResp.Code != http.StatusNotFound || errResp.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("error response = %d Cache-Control=%q, want 404 no-store", errResp.Code, errResp.Header().Get("Cache-Control"))
	}
}

func TestMediaAssetHandlerMapsMalformedMissingAndDecryptErrors(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "media")
	if err := os.WriteFile(path, []byte("media"), 0o600); err != nil {
		t.Fatalf("write media: %v", err)
	}
	tests := []struct {
		name       string
		path       string
		eventErr   error
		wantStatus int
	}{
		{name: "malformed path", path: "/media/matrix/%21room%3Aexample.org/%2Fbad", wantStatus: http.StatusBadRequest},
		{name: "missing event", path: "/media/matrix/%21room%3Aexample.org/%24missing", eventErr: matrix.ErrMediaNotFound, wantStatus: http.StatusNotFound},
		{name: "decryption failure", path: "/media/encrypted/%21room%3Aexample.org/%24photo", eventErr: errors.New("bad encryption key"), wantStatus: http.StatusInternalServerError},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			source := &testMediaAssetSource{path: path, eventErr: test.eventErr}
			handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
			if response.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d; body = %q", response.Code, test.wantStatus, response.Body.String())
			}
		})
	}
}

func TestMediaAssetHandlerServesMXCURI(t *testing.T) {
	path := filepath.Join(testfs.TempDir(t), "media")
	if err := os.WriteFile(path, []byte("GIF89a"), 0o600); err != nil {
		t.Fatalf("write media: %v", err)
	}
	source := &testMediaAssetSource{path: path}
	handler := mediaAssetHandler{currentClient: func() mediaAssetSource { return source }}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/media/mxc/example.org/avatar", nil))

	data, err := io.ReadAll(response.Result().Body)
	if err != nil {
		t.Fatalf("read response: %v", err)
	}
	if response.Code != http.StatusOK || string(data) != "GIF89a" || response.Header().Get("Content-Type") != "image/gif" {
		t.Fatalf("response = %d, %q, %q", response.Code, data, response.Header().Get("Content-Type"))
	}
	if source.mediaURI != "mxc://example.org/avatar" {
		t.Fatalf("MXC URI = %q", source.mediaURI)
	}
}

func TestMediaAssetHandlerUsesRawHTTPForBinaryOperations(t *testing.T) {
	var importedPassphrase, importedData string
	var uploadedRoomID, uploadedFilename, uploadedData string
	var uploadedVoiceNote, uploadedVideoMessage bool
	var uploadedDuration int64
	handler := mediaAssetHandler{
		exportRoomKeysFn: func(_ context.Context, passphrase string) ([]byte, error) {
			if passphrase != "backup secret" {
				t.Fatalf("export passphrase = %q", passphrase)
			}
			return []byte("encrypted backup bytes"), nil
		},
		importRoomKeysFn: func(_ context.Context, passphrase string, data []byte) (RoomKeyImportResult, error) {
			importedPassphrase = passphrase
			importedData = string(append([]byte(nil), data...))
			return RoomKeyImportResult{Imported: 2, Total: 3}, nil
		},
		sendAttachmentFn: func(_ context.Context, roomID, filename string, data []byte, voiceNote, videoMessage bool, duration int64) error {
			uploadedRoomID = roomID
			uploadedFilename = filename
			uploadedData = string(append([]byte(nil), data...))
			uploadedVoiceNote = voiceNote
			uploadedVideoMessage = videoMessage
			uploadedDuration = duration
			return nil
		},
	}

	exportResponse := httptest.NewRecorder()
	handler.ServeHTTP(exportResponse, httptest.NewRequest(http.MethodPost, "/media/ipc/room-keys/export", strings.NewReader(`{"passphrase":"backup secret"}`)))
	if exportResponse.Code != http.StatusOK || exportResponse.Body.String() != "encrypted backup bytes" {
		t.Fatalf("key export = %d %q", exportResponse.Code, exportResponse.Body.String())
	}
	if exportResponse.Header().Get("Cache-Control") != "no-store" || exportResponse.Header().Get("Content-Disposition") == "" {
		t.Fatalf("key export headers = %v", exportResponse.Header())
	}

	importRequest := httptest.NewRequest(http.MethodPost, "/media/ipc/room-keys/import", strings.NewReader("encrypted import bytes"))
	importRequest.Header.Set("X-Matrix-Backup-Passphrase", "import secret")
	importResponse := httptest.NewRecorder()
	handler.ServeHTTP(importResponse, importRequest)
	if importResponse.Code != http.StatusOK || importedPassphrase != "import secret" || importedData != "encrypted import bytes" {
		t.Fatalf("key import = %d, passphrase %q, data %q", importResponse.Code, importedPassphrase, importedData)
	}
	if importResponse.Body.String() != "{\"imported\":2,\"total\":3}\n" {
		t.Fatalf("key import result = %q", importResponse.Body.String())
	}

	attachmentRequest := httptest.NewRequest(http.MethodPost, "/media/ipc/attachment/%21room%3Aexample.org?filename=voice.ogg&voiceNote=true&videoMessage=false&durationMs=1250", strings.NewReader("voice bytes"))
	attachmentResponse := httptest.NewRecorder()
	handler.ServeHTTP(attachmentResponse, attachmentRequest)
	if attachmentResponse.Code != http.StatusNoContent || uploadedRoomID != "!room:example.org" || uploadedFilename != "voice.ogg" || uploadedData != "voice bytes" || !uploadedVoiceNote || uploadedVideoMessage || uploadedDuration != 1250 {
		t.Fatalf("voice upload = %d, room=%q filename=%q data=%q voice=%t video=%t duration=%d", attachmentResponse.Code, uploadedRoomID, uploadedFilename, uploadedData, uploadedVoiceNote, uploadedVideoMessage, uploadedDuration)
	}

	videoRequest := httptest.NewRequest(http.MethodPost, "/media/ipc/attachment/%21room%3Aexample.org?filename=clip.webm&voiceNote=false&videoMessage=true&durationMs=2500", strings.NewReader("video bytes"))
	videoResponse := httptest.NewRecorder()
	handler.ServeHTTP(videoResponse, videoRequest)
	if videoResponse.Code != http.StatusNoContent || uploadedRoomID != "!room:example.org" || uploadedFilename != "clip.webm" || uploadedData != "video bytes" || uploadedVoiceNote || !uploadedVideoMessage || uploadedDuration != 2500 {
		t.Fatalf("video upload = %d, room=%q filename=%q data=%q voice=%t video=%t duration=%d", videoResponse.Code, uploadedRoomID, uploadedFilename, uploadedData, uploadedVoiceNote, uploadedVideoMessage, uploadedDuration)
	}
}

func TestMediaAssetHandlerThreadAttachments(t *testing.T) {
	var gotRoom, gotFilename, gotData, gotRoot string
	handler := mediaAssetHandler{
		sendThreadAttachmentFn: func(_ context.Context, roomID, filename string, data []byte, rootID string) error {
			gotRoom, gotFilename, gotData, gotRoot = roomID, filename, string(data), rootID
			return nil
		},
	}

	invalidRoot := httptest.NewRecorder()
	handler.ServeHTTP(invalidRoot, httptest.NewRequest(http.MethodPost, "/media/ipc/attachment/%21room%3Aexample.org?filename=note.txt&threadRootId=bad", strings.NewReader("hi")))
	if invalidRoot.Code != http.StatusBadRequest {
		t.Fatalf("invalid threadRootId = %d, want 400", invalidRoot.Code)
	}

	voiceInThread := httptest.NewRecorder()
	handler.ServeHTTP(voiceInThread, httptest.NewRequest(http.MethodPost, "/media/ipc/attachment/%21room%3Aexample.org?filename=voice.ogg&voiceNote=true&threadRootId=%24root", strings.NewReader("hi")))
	if voiceInThread.Code != http.StatusBadRequest {
		t.Fatalf("voice note in thread = %d, want 400", voiceInThread.Code)
	}

	valid := httptest.NewRecorder()
	handler.ServeHTTP(valid, httptest.NewRequest(http.MethodPost, "/media/ipc/attachment/%21room%3Aexample.org?filename=note.txt&threadRootId=%24root", strings.NewReader("thread bytes")))
	if valid.Code != http.StatusNoContent || gotRoom != "!room:example.org" || gotFilename != "note.txt" || gotData != "thread bytes" || gotRoot != "$root" {
		t.Fatalf("thread upload = %d, room=%q file=%q data=%q root=%q", valid.Code, gotRoom, gotFilename, gotData, gotRoot)
	}
}
