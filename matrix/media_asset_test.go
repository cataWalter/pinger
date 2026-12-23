package matrix

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/util/jsontime"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func TestOpenMediaFileForEventUsesEncryptedCache(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()
	client.SetMediaCacheDir(testfs.TempDir(t))

	const roomID = "!room:example.org"
	const eventID = "$photo"
	const mediaURI = "mxc://example.org/encrypted-photo"
	if err = client.engine.DB.Room.CreateRow(context.Background(), id.RoomID(roomID)); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	content, err := json.Marshal(map[string]any{
		"msgtype": "m.image",
		"body":    "photo.webp",
		"file": map[string]any{
			"url":    mediaURI,
			"key":    map[string]string{},
			"iv":     "",
			"hashes": map[string]string{},
			"v":      "v2",
		},
		"info": map[string]any{"mimetype": "image/webp"},
	})
	if err != nil {
		t.Fatalf("marshal event content: %v", err)
	}
	storedEvent := &database.Event{
		RoomID:    id.RoomID(roomID),
		ID:        id.EventID(eventID),
		Sender:    id.UserID("@alice:example.org"),
		Type:      event.EventMessage.Type,
		Timestamp: jsontime.UM(time.Now()),
		Content:   content,
		Unsigned:  json.RawMessage(`{}`),
	}
	if _, err = client.engine.DB.Event.Insert(context.Background(), storedEvent); err != nil {
		t.Fatalf("insert media event: %v", err)
	}
	writeCacheFile(t, client, mediaURI, true, "decrypted-webp")

	file, mimeType, err := client.OpenMediaFileForEvent(context.Background(), roomID, eventID)
	if err != nil {
		t.Fatalf("open cached media: %v", err)
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil {
		t.Fatalf("read cached media: %v", err)
	}
	if string(data) != "decrypted-webp" || mimeType != "image/webp" {
		t.Fatalf("opened media = %q (%q), want cached data and image/webp", data, mimeType)
	}
}

func TestOpenMediaFileForEventRejectsMalformedAndMissingIDs(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	if _, _, err = client.OpenMediaFileForEvent(context.Background(), "!room/example.org", "$photo"); err != ErrInvalidMediaRequest {
		t.Fatalf("malformed room ID error = %v, want ErrInvalidMediaRequest", err)
	}
	if _, _, err = client.OpenMediaFileForEvent(context.Background(), "!room:example.org", "$missing"); err != ErrMediaNotFound {
		t.Fatalf("missing event error = %v, want ErrMediaNotFound", err)
	}
}

func TestOpenMediaPreviewForEventPrefersThumbnailAndFallsBack(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()
	client.SetMediaCacheDir(testfs.TempDir(t))
	homeserver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"errcode":"M_UNKNOWN","error":"thumbnail failed"}`, http.StatusBadRequest)
	}))
	t.Cleanup(homeserver.Close)
	client.engine.Client.HomeserverURL, _ = url.Parse(homeserver.URL)

	const roomID = "!room:example.org"
	if err = client.engine.DB.Room.CreateRow(context.Background(), id.RoomID(roomID)); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	insertImage := func(eventID string, info map[string]any, mediaURI string) {
		t.Helper()
		content, marshalErr := json.Marshal(map[string]any{"msgtype": "m.image", "body": "photo.png", "url": mediaURI, "info": info})
		if marshalErr != nil {
			t.Fatalf("marshal event content: %v", marshalErr)
		}
		storedEvent := &database.Event{
			RoomID:    id.RoomID(roomID),
			ID:        id.EventID(eventID),
			Sender:    id.UserID("@alice:example.org"),
			Type:      event.EventMessage.Type,
			Timestamp: jsontime.UM(time.Now()),
			Content:   content,
			Unsigned:  json.RawMessage(`{}`),
		}
		if _, insertErr := client.engine.DB.Event.Insert(context.Background(), storedEvent); insertErr != nil {
			t.Fatalf("insert media event: %v", insertErr)
		}
	}
	insertImage("$with-thumbnail", map[string]any{"mimetype": "image/png", "thumbnail_url": "mxc://example.org/thumb-small"}, "mxc://example.org/full-large")
	insertImage("$without-thumbnail", map[string]any{"mimetype": "image/png"}, "mxc://example.org/full-only")
	insertImage("$unavailable-thumbnail", map[string]any{"mimetype": "image/png", "thumbnail_url": "mxc://example.org/thumb-missing"}, "mxc://example.org/full-unavailable-thumb")
	writeCacheFile(t, client, "mxc://example.org/full-large", false, "full-large")
	writeCacheFile(t, client, "mxc://example.org/thumb-small", false, "thumb-small")
	writeCacheFile(t, client, "mxc://example.org/full-only", false, "full-only")
	writeCacheFile(t, client, "mxc://example.org/full-unavailable-thumb", false, "full-unavailable-thumb")

	readOpened := func(file *os.File, openErr error) string {
		t.Helper()
		if openErr != nil {
			t.Fatalf("open media: %v", openErr)
		}
		defer file.Close()
		data, readErr := io.ReadAll(file)
		if readErr != nil {
			t.Fatalf("read media: %v", readErr)
		}
		return string(data)
	}
	preview, _, previewErr := client.OpenMediaPreviewForEvent(context.Background(), roomID, "$with-thumbnail")
	if got := readOpened(preview, previewErr); got != "thumb-small" {
		t.Fatalf("preview with thumbnail = %q, want thumbnail bytes", got)
	}
	fallback, _, fallbackErr := client.OpenMediaPreviewForEvent(context.Background(), roomID, "$without-thumbnail")
	if got := readOpened(fallback, fallbackErr); got != "full-only" {
		t.Fatalf("preview without thumbnail = %q, want original bytes", got)
	}
	unavailable, _, unavailableErr := client.OpenMediaPreviewForEvent(context.Background(), roomID, "$unavailable-thumbnail")
	if got := readOpened(unavailable, unavailableErr); got != "full-unavailable-thumb" {
		t.Fatalf("preview with unavailable thumbnail = %q, want original bytes", got)
	}
	original, _, originalErr := client.OpenMediaFileForEvent(context.Background(), roomID, "$with-thumbnail")
	if got := readOpened(original, originalErr); got != "full-large" {
		t.Fatalf("original open = %q, want original bytes", got)
	}
}

func TestOpenMediaFileFallsBackToThumbnailAndRetriesTransientFailures(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()
	client.SetMediaCacheDir(testfs.TempDir(t))

	flakyAttempts := 0
	homeserver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/_matrix/client/v1/media/download/example.org/flaky":
			flakyAttempts++
			if flakyAttempts == 1 {
				http.Error(w, `{"errcode":"M_UNKNOWN","error":"temporary upstream error"}`, http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("recovered-png"))
		default:
			http.Error(w, `{"errcode":"M_NOT_FOUND","error":"missing"}`, http.StatusNotFound)
		}
	}))
	t.Cleanup(homeserver.Close)
	client.engine.Client.HomeserverURL, _ = url.Parse(homeserver.URL)

	const roomID = "!room:example.org"
	if err = client.engine.DB.Room.CreateRow(context.Background(), id.RoomID(roomID)); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	insertImage := func(eventID string, info map[string]any, mediaURI string) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"msgtype": "m.image", "body": "photo.png", "url": mediaURI, "info": info})
		storedEvent := &database.Event{
			RoomID:    id.RoomID(roomID),
			ID:        id.EventID(eventID),
			Sender:    id.UserID("@alice:example.org"),
			Type:      event.EventMessage.Type,
			Timestamp: jsontime.UM(time.Now()),
			Content:   content,
			Unsigned:  json.RawMessage(`{}`),
		}
		if _, insertErr := client.engine.DB.Event.Insert(context.Background(), storedEvent); insertErr != nil {
			t.Fatalf("insert media event: %v", insertErr)
		}
	}

	// 1. Transient 503 retries and caches successfully.
	insertImage("$flaky-image", map[string]any{"mimetype": "image/png"}, "mxc://example.org/flaky")
	file, _, err := client.OpenMediaFileForEvent(context.Background(), roomID, "$flaky-image")
	if err != nil {
		t.Fatalf("OpenMediaFileForEvent(flaky) error = %v", err)
	}
	data, _ := io.ReadAll(file)
	_ = file.Close()
	if string(data) != "recovered-png" || flakyAttempts != 2 {
		t.Fatalf("flaky data = %q (attempts=%d), want recovered-png in 2 attempts", data, flakyAttempts)
	}

	// 2. When the original is missing on the server, OpenMediaFileForEvent falls back to the cached thumbnail.
	insertImage("$missing-original", map[string]any{"mimetype": "image/png", "thumbnail_url": "mxc://example.org/thumb-ok"}, "mxc://example.org/original-gone")
	writeCacheFile(t, client, "mxc://example.org/thumb-ok", false, "fallback-thumb")
	file, _, err = client.OpenMediaFileForEvent(context.Background(), roomID, "$missing-original")
	if err != nil {
		t.Fatalf("OpenMediaFileForEvent(missing original) error = %v", err)
	}
	data, _ = io.ReadAll(file)
	_ = file.Close()
	if string(data) != "fallback-thumb" {
		t.Fatalf("fallback data = %q, want fallback-thumb", data)
	}

	// 3. OpenMediaFileForURI serves an existing decrypted .encrypted cache file even after RAM metadata is cleared.
	writeCacheFile(t, client, "mxc://example.org/enc-on-disk", true, "decrypted-on-disk")
	file, err = client.OpenMediaFileForURI(context.Background(), "mxc://example.org/enc-on-disk")
	if err != nil {
		t.Fatalf("OpenMediaFileForURI(encrypted on disk) error = %v", err)
	}
	data, _ = io.ReadAll(file)
	_ = file.Close()
	if string(data) != "decrypted-on-disk" {
		t.Fatalf("OpenMediaFileForURI data = %q, want decrypted-on-disk", data)
	}
}

func TestEditedImageServesReplacementMedia(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()
	client.SetMediaCacheDir(testfs.TempDir(t))

	homeserver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"errcode":"M_NOT_FOUND","error":"missing"}`, http.StatusNotFound)
	}))
	t.Cleanup(homeserver.Close)
	client.engine.Client.HomeserverURL, _ = url.Parse(homeserver.URL)

	const roomID = "!room:example.org"
	const eventID = "$forwarded-image"
	const originalMXC = "mxc://example.org/forwarded-original"
	const replacementMXC = "mxc://example.org/forwarded-replacement"
	ctx := context.Background()
	if err = client.engine.DB.Room.CreateRow(ctx, id.RoomID(roomID)); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	client.engine.Account = &database.Account{UserID: "@me:example.org"}
	imageFile := func(mxc string) map[string]any {
		return map[string]any{"url": mxc, "key": map[string]string{}, "iv": "", "hashes": map[string]string{}, "v": "v2"}
	}
	originalContent, _ := json.Marshal(map[string]any{
		"msgtype": "m.image",
		"body":    "↷ Forwarded",
		"file":    imageFile(originalMXC),
		"info":    map[string]any{"mimetype": "image/jpeg"},
	})
	editContent, _ := json.Marshal(map[string]any{
		"msgtype": "m.image",
		"body":    "* ↷ Forwarded",
		"m.new_content": map[string]any{
			"msgtype": "m.image",
			"body":    "↷ Forwarded",
			"file":    imageFile(replacementMXC),
			"info":    map[string]any{"mimetype": "image/webp"},
		},
		"m.relates_to": map[string]any{"rel_type": "m.replace", "event_id": eventID},
	})
	originalRowID, err := client.engine.DB.Event.Insert(ctx, &database.Event{
		RoomID:    id.RoomID(roomID),
		ID:        id.EventID(eventID),
		Sender:    id.UserID("@alice:example.org"),
		Type:      event.EventMessage.Type,
		Timestamp: jsontime.UM(time.Now()),
		Content:   originalContent,
		Unsigned:  json.RawMessage(`{}`),
	})
	if err != nil {
		t.Fatalf("insert original image: %v", err)
	}
	editRowID, err := client.engine.DB.Event.Insert(ctx, &database.Event{
		RoomID:       id.RoomID(roomID),
		ID:           "$forwarded-image-edit",
		Sender:       id.UserID("@alice:example.org"),
		Type:         event.EventMessage.Type,
		Timestamp:    jsontime.UM(time.Now().Add(time.Second)),
		Content:      editContent,
		Unsigned:     json.RawMessage(`{}`),
		RelatesTo:    id.EventID(eventID),
		RelationType: event.RelReplace,
	})
	if err != nil {
		t.Fatalf("insert image edit: %v", err)
	}
	if _, err = client.engine.DB.Timeline.Append(ctx, id.RoomID(roomID), []database.EventRowID{originalRowID, editRowID}); err != nil {
		t.Fatalf("append timeline: %v", err)
	}
	writeCacheFile(t, client, replacementMXC, true, "replacement-webp")

	page, err := client.HistoryPageWithLimit(ctx, roomID, 0, 10)
	if err != nil {
		t.Fatalf("load history page: %v", err)
	}
	if len(page.Messages) != 1 || page.Messages[0].MediaURI != replacementMXC || page.Messages[0].MediaMIME != "image/webp" {
		t.Fatalf("history media = %+v, want replacement %q with image/webp", page.Messages, replacementMXC)
	}

	file, mimeType, err := client.OpenMediaFileForEvent(ctx, roomID, eventID)
	if err != nil {
		t.Fatalf("open edited image: %v", err)
	}
	data, _ := io.ReadAll(file)
	_ = file.Close()
	if string(data) != "replacement-webp" || mimeType != "image/webp" {
		t.Fatalf("opened media = %q (%q), want replacement data and image/webp", data, mimeType)
	}

	preview, previewMIME, err := client.OpenMediaPreviewForEvent(ctx, roomID, eventID)
	if err != nil {
		t.Fatalf("open edited image preview: %v", err)
	}
	previewData, _ := io.ReadAll(preview)
	_ = preview.Close()
	if string(previewData) != "replacement-webp" || previewMIME != "image/webp" {
		t.Fatalf("preview media = %q (%q), want replacement data and image/webp", previewData, previewMIME)
	}
}

func TestEditedImageFallsBackToOriginalWhenReplacementUnavailable(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()
	client.SetMediaCacheDir(testfs.TempDir(t))

	homeserver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"errcode":"M_NOT_FOUND","error":"missing"}`, http.StatusNotFound)
	}))
	t.Cleanup(homeserver.Close)
	client.engine.Client.HomeserverURL, _ = url.Parse(homeserver.URL)

	const roomID = "!room:example.org"
	const eventID = "$edited-photo"
	const originalMXC = "mxc://example.org/edited-original"
	const replacementMXC = "mxc://example.org/edited-replacement"
	ctx := context.Background()
	if err = client.engine.DB.Room.CreateRow(ctx, id.RoomID(roomID)); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	client.engine.Account = &database.Account{UserID: "@me:example.org"}
	imageFile := func(mxc string) map[string]any {
		return map[string]any{"url": mxc, "key": map[string]string{}, "iv": "", "hashes": map[string]string{}, "v": "v2"}
	}
	originalContent, _ := json.Marshal(map[string]any{
		"msgtype": "m.image",
		"body":    "photo.jpg",
		"file":    imageFile(originalMXC),
		"info":    map[string]any{"mimetype": "image/jpeg"},
	})
	editContent, _ := json.Marshal(map[string]any{
		"msgtype": "m.image",
		"body":    "* photo.jpg",
		"m.new_content": map[string]any{
			"msgtype": "m.image",
			"body":    "photo.jpg",
			"file":    imageFile(replacementMXC),
			"info":    map[string]any{"mimetype": "image/webp"},
		},
		"m.relates_to": map[string]any{"rel_type": "m.replace", "event_id": eventID},
	})
	originalRowID, err := client.engine.DB.Event.Insert(ctx, &database.Event{
		RoomID:    id.RoomID(roomID),
		ID:        id.EventID(eventID),
		Sender:    id.UserID("@alice:example.org"),
		Type:      event.EventMessage.Type,
		Timestamp: jsontime.UM(time.Now()),
		Content:   originalContent,
		Unsigned:  json.RawMessage(`{}`),
	})
	if err != nil {
		t.Fatalf("insert original image: %v", err)
	}
	editRowID, err := client.engine.DB.Event.Insert(ctx, &database.Event{
		RoomID:       id.RoomID(roomID),
		ID:           "$edited-photo-edit",
		Sender:       id.UserID("@alice:example.org"),
		Type:         event.EventMessage.Type,
		Timestamp:    jsontime.UM(time.Now().Add(time.Second)),
		Content:      editContent,
		Unsigned:     json.RawMessage(`{}`),
		RelatesTo:    id.EventID(eventID),
		RelationType: event.RelReplace,
	})
	if err != nil {
		t.Fatalf("insert image edit: %v", err)
	}
	if _, err = client.engine.DB.Timeline.Append(ctx, id.RoomID(roomID), []database.EventRowID{originalRowID, editRowID}); err != nil {
		t.Fatalf("append timeline: %v", err)
	}
	// The original was viewed before the edit, so only it is cached; the replacement is missing on the server.
	writeCacheFile(t, client, originalMXC, true, "original-jpeg")

	file, mimeType, err := client.OpenMediaFileForEvent(ctx, roomID, eventID)
	if err != nil {
		t.Fatalf("open edited image with unavailable replacement: %v", err)
	}
	data, _ := io.ReadAll(file)
	_ = file.Close()
	if string(data) != "original-jpeg" || mimeType != "image/jpeg" {
		t.Fatalf("opened media = %q (%q), want original data and image/jpeg", data, mimeType)
	}

	preview, previewMIME, err := client.OpenMediaPreviewForEvent(ctx, roomID, eventID)
	if err != nil {
		t.Fatalf("open edited image preview with unavailable replacement: %v", err)
	}
	previewData, _ := io.ReadAll(preview)
	_ = preview.Close()
	if string(previewData) != "original-jpeg" || previewMIME != "image/jpeg" {
		t.Fatalf("preview media = %q (%q), want original data and image/jpeg", previewData, previewMIME)
	}
}
