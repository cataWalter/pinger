package matrix

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/util/jsontime"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func TestResolveForwardMediaMetadata(t *testing.T) {
	t.Run("preserves explicit caption filename", func(t *testing.T) {
		gotName, voiceMs, videoMs := resolveForwardMediaMetadata(
			"image caption",
			Message{Body: "image caption", MediaType: string(event.MsgImage)},
			json.RawMessage(`{"msgtype":"m.image","body":"image caption","filename":"photo.png"}`),
		)
		if gotName != "image caption" || voiceMs != 0 || videoMs != 0 {
			t.Fatalf("got (%q, %d, %d), want (%q, 0, 0)", gotName, voiceMs, videoMs, "image caption")
		}
	})

	t.Run("falls back to original filename for empty, placeholder, or voice message body", func(t *testing.T) {
		content := json.RawMessage(`{"msgtype":"m.audio","body":"Voice message","filename":"note.ogg","org.matrix.msc3245.voice":{}}`)
		msg := Message{Body: "Voice message", MediaType: string(event.MsgAudio), MediaDurationMs: 1200}
		for _, requested := range []string{"", "   ", "matrix-attachment", "Voice message", "voice message"} {
			gotName, voiceMs, videoMs := resolveForwardMediaMetadata(requested, msg, content)
			if gotName != "note.ogg" || voiceMs != 1200 || videoMs != 0 {
				t.Fatalf("requested=%q: got (%q, %d, %d), want (%q, 1200, 0)", requested, gotName, voiceMs, videoMs, "note.ogg")
			}
		}
	})

	t.Run("falls back to message body then matrix-attachment when filename missing", func(t *testing.T) {
		gotName, _, _ := resolveForwardMediaMetadata("", Message{Body: "clip.mp4"}, json.RawMessage(`{"msgtype":"m.video","body":"clip.mp4"}`))
		if gotName != "clip.mp4" {
			t.Fatalf("got %q, want clip.mp4", gotName)
		}
		gotName, _, _ = resolveForwardMediaMetadata("matrix-attachment", Message{}, json.RawMessage(`{}`))
		if gotName != "matrix-attachment" {
			t.Fatalf("got %q, want matrix-attachment", gotName)
		}
	})

	t.Run("ignores org.matrix.msc3245.voice outside an object property", func(t *testing.T) {
		cases := []struct {
			name    string
			content string
		}{
			{"mentioned in body", `{"msgtype":"m.audio","body":"org.matrix.msc3245.voice","filename":"track.ogg"}`},
			{"null property", `{"msgtype":"m.audio","body":"track.ogg","org.matrix.msc3245.voice":null}`},
			{"boolean property", `{"msgtype":"m.audio","body":"track.ogg","org.matrix.msc3245.voice":true}`},
			{"string property", `{"msgtype":"m.audio","body":"track.ogg","org.matrix.msc3245.voice":"yes"}`},
		}
		msg := Message{Body: "track.ogg", MediaType: string(event.MsgAudio), MediaDurationMs: 5000}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				_, voiceMs, _ := resolveForwardMediaMetadata("", msg, json.RawMessage(tc.content))
				if voiceMs != 0 {
					t.Fatalf("voiceMs = %d, want 0 for %s", voiceMs, tc.name)
				}
			})
		}
	})

	t.Run("clamps voice and video durations", func(t *testing.T) {
		_, voiceMs, _ := resolveForwardMediaMetadata(
			"",
			Message{MediaType: string(event.MsgAudio), MediaDurationMs: int((10 * time.Minute) / time.Millisecond)},
			json.RawMessage(`{"org.matrix.msc3245.voice":{}}`),
		)
		if want := int64((4 * time.Minute) / time.Millisecond); voiceMs != want {
			t.Fatalf("voiceMs = %d, want %d", voiceMs, want)
		}
		_, _, videoMs := resolveForwardMediaMetadata(
			"",
			Message{MediaType: string(event.MsgVideo), MediaDurationMs: int((10 * time.Minute) / time.Millisecond)},
			json.RawMessage(`{}`),
		)
		if want := int64((3 * time.Minute) / time.Millisecond); videoMs != want {
			t.Fatalf("videoMs = %d, want %d", videoMs, want)
		}
	})
}

func newAttachmentTestClient(t *testing.T) (*Client, <-chan map[string]any, *[]string, *sync.Mutex) {
	t.Helper()
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	client.SetMediaCacheDir(testfs.TempDir(t))
	client.engine.Account = &database.Account{UserID: "@me:example.org"}

	var (
		mu          sync.Mutex
		uploadNames []string
	)
	sentCh := make(chan map[string]any, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/_matrix/media/v3/upload"):
			_, _ = io.Copy(io.Discard, r.Body)
			mu.Lock()
			uploadNames = append(uploadNames, r.URL.Query().Get("filename"))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"content_uri":"mxc://example.org/uploaded"}`))
		case r.Method == http.MethodPut && strings.Contains(r.URL.Path, "/typing/"):
			_, _ = w.Write([]byte(`{}`))
		case r.Method == http.MethodPut && strings.Contains(r.URL.Path, "/send/m.room.message/"):
			body, _ := io.ReadAll(r.Body)
			var payload map[string]any
			if unmarshalErr := json.Unmarshal(body, &payload); unmarshalErr != nil {
				t.Errorf("decode sent event payload: %v", unmarshalErr)
			}
			sentCh <- payload
			_, _ = w.Write([]byte(`{"event_id":"$sent-event"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(func() {
		client.Close()
		server.Close()
	})
	client.engine.Client.HomeserverURL, _ = url.Parse(server.URL)
	client.engine.Client.UserID = "@me:example.org"
	client.engine.Client.AccessToken = "token"
	return client, sentCh, &uploadNames, &mu
}

func waitForSentEvent(t *testing.T, sentCh <-chan map[string]any) map[string]any {
	t.Helper()
	select {
	case payload := <-sentCh:
		return payload
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for sent event HTTP request")
		return nil
	}
}

func TestSendThreadAttachmentValidationAndRelation(t *testing.T) {
	client, sentCh, uploadNames, mu := newAttachmentTestClient(t)
	ctx := context.Background()
	if err := client.SendThreadAttachment(ctx, "!room:example.org", "note.txt", []byte("hi"), "~pending"); !errors.Is(err, errThreadRoot) {
		t.Fatalf("SendThreadAttachment(pending root) error = %v, want errThreadRoot", err)
	}

	roomID := id.RoomID("!thread:example.org")
	if err := client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	start := time.Now().Add(-time.Minute)
	insertStoredMessage(t, client, roomID, "$root", "Root", start)
	insertThreadReply(t, client, roomID, "$latest-reply", "Latest", start.Add(10*time.Second))

	if err := client.SendThreadAttachment(ctx, roomID.String(), "hello.txt", []byte("thread payload"), "$root"); err != nil {
		t.Fatalf("SendThreadAttachment() error = %v", err)
	}
	sent := waitForSentEvent(t, sentCh)
	mu.Lock()
	names := append([]string(nil), (*uploadNames)...)
	mu.Unlock()
	if len(names) != 1 || names[0] != "hello.txt" {
		t.Fatalf("uploadNames = %v, want [hello.txt]", names)
	}
	relates, ok := sent["m.relates_to"].(map[string]any)
	if !ok {
		t.Fatalf("m.relates_to missing from event: %+v", sent)
	}
	if relates["rel_type"] != "m.thread" || relates["event_id"] != "$root" || relates["is_falling_back"] != true {
		t.Fatalf("unexpected thread relation: %+v", relates)
	}
	inReplyTo, ok := relates["m.in_reply_to"].(map[string]any)
	if !ok || inReplyTo["event_id"] != "$latest-reply" {
		t.Fatalf("m.in_reply_to = %+v, want $latest-reply", relates["m.in_reply_to"])
	}
}

func TestForwardMediaPreservesVoiceMetadataAndAvoidsBodyFalsePositive(t *testing.T) {
	client, sentCh, uploadNames, mu := newAttachmentTestClient(t)
	ctx := context.Background()
	if err := client.ForwardMedia(ctx, "", "$event", "!target:example.org", "a.bin"); err == nil {
		t.Fatal("ForwardMedia() accepted empty source room")
	}
	if err := client.ForwardMedia(ctx, "!src:example.org", "~pending", "!target:example.org", "a.bin"); err == nil {
		t.Fatal("ForwardMedia() accepted unsent event ID")
	}

	sourceRoom := id.RoomID("!src:example.org")
	targetRoom := id.RoomID("!target:example.org")
	for _, r := range []id.RoomID{sourceRoom, targetRoom} {
		if err := client.engine.DB.Room.CreateRow(ctx, r); err != nil {
			t.Fatalf("create room row %s: %v", r, err)
		}
	}

	// Minimal WAV header so http.DetectContentType returns audio/wave (normalized to audio/wav).
	wavBytes := append([]byte("RIFF\x24\x00\x00\x00WAVEfmt "), make([]byte, 32)...)
	writeCacheFile(t, client, "mxc://example.org/voice", false, string(wavBytes))
	writeCacheFile(t, client, "mxc://example.org/audio-mention", false, string(wavBytes))

	insertMedia := func(eventID string, content map[string]any) {
		t.Helper()
		raw, marshalErr := json.Marshal(content)
		if marshalErr != nil {
			t.Fatal(marshalErr)
		}
		evt := &database.Event{
			RoomID:    sourceRoom,
			ID:        id.EventID(eventID),
			Sender:    "@alice:example.org",
			Type:      event.EventMessage.Type,
			Timestamp: jsontime.UM(time.Now()),
			Content:   raw,
			Unsigned:  json.RawMessage(`{}`),
		}
		if _, insertErr := client.engine.DB.Event.Insert(ctx, evt); insertErr != nil {
			t.Fatalf("insert event %s: %v", eventID, insertErr)
		}
	}

	insertMedia("$voice", map[string]any{
		"msgtype":                  "m.audio",
		"body":                     "Voice message",
		"filename":                 "voice-note.wav",
		"url":                      "mxc://example.org/voice",
		"info":                     map[string]any{"mimetype": "audio/wav", "duration": 2500},
		"org.matrix.msc3245.voice": map[string]any{},
	})
	insertMedia("$mention", map[string]any{
		"msgtype":  "m.audio",
		"body":     "discussing org.matrix.msc3245.voice",
		"filename": "clip.wav",
		"url":      "mxc://example.org/audio-mention",
		"info":     map[string]any{"mimetype": "audio/wav", "duration": 4000},
	})

	if err := client.ForwardMedia(ctx, sourceRoom.String(), "$voice", targetRoom.String(), "Voice message"); err != nil {
		t.Fatalf("ForwardMedia(voice) error = %v", err)
	}
	voiceEvent := waitForSentEvent(t, sentCh)
	if err := client.ForwardMedia(ctx, sourceRoom.String(), "$mention", targetRoom.String(), ""); err != nil {
		t.Fatalf("ForwardMedia(mention) error = %v", err)
	}
	mentionEvent := waitForSentEvent(t, sentCh)
	mu.Lock()
	names := append([]string(nil), (*uploadNames)...)
	mu.Unlock()
	if len(names) != 2 || names[0] != "voice-note.wav" || names[1] != "clip.wav" {
		t.Fatalf("uploadNames = %v, want [voice-note.wav, clip.wav]", names)
	}
	if _, ok := voiceEvent["org.matrix.msc3245.voice"]; !ok {
		t.Fatalf("forwarded voice note missing org.matrix.msc3245.voice: %+v", voiceEvent)
	}
	if info, ok := voiceEvent["info"].(map[string]any); !ok || info["duration"] != float64(2500) {
		t.Fatalf("forwarded voice note info = %+v, want duration 2500", voiceEvent["info"])
	}
	if _, ok := mentionEvent["org.matrix.msc3245.voice"]; ok {
		t.Fatalf("non-voice audio falsely got org.matrix.msc3245.voice: %+v", mentionEvent)
	}
}
