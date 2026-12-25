package matrix

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/util/jsontime"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/format"
	"maunium.net/go/mautrix/format/mdext"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func gomuksNoHTMLRenderer() goldmark.Markdown {
	return goldmark.New(
		goldmark.WithExtensions(
			mdext.LongStrike,
			extension.Table,
			mdext.Spoiler,
			mdext.Math,
			mdext.CustomEmoji,
			extension.TaskList,
		),
		format.HTMLOptions,
		goldmark.WithExtensions(mdext.EscapeHTML),
	)
}

func TestMentionsForTargets(t *testing.T) {
	got := mentionsForTargets([]string{
		"@alice:example.org",
		" @alice:example.org ",
		"@JohnDoe:matrix.org",
		"@ROOM",
		"@bad user:example.org",
		"not-a-user",
		"",
	})
	if got == nil {
		t.Fatal("expected non-nil mentions")
	}
	if !got.Room {
		t.Fatal("expected Room mention to be true")
	}
	want := []id.UserID{"@alice:example.org", "@JohnDoe:matrix.org"}
	if len(got.UserIDs) != len(want) {
		t.Fatalf("UserIDs = %v, want %v", got.UserIDs, want)
	}
	for i := range want {
		if got.UserIDs[i] != want[i] {
			t.Fatalf("UserIDs[%d] = %q, want %q", i, got.UserIDs[i], want[i])
		}
	}
	if none := mentionsForTargets([]string{"", "bad", "@bad user:example.org"}); none != nil {
		t.Fatalf("expected nil mentions for invalid targets, got %+v", none)
	}
}

func TestLinkifyMentionsAndMarkdownRendering(t *testing.T) {
	renderer := gomuksNoHTMLRenderer()
	specialNames := []struct {
		name  string
		uid   id.UserID
		label string
	}{
		{"plain", "@alice:example.org", "@Alice"},
		{"parens", "@alice:example.org", "@Alice (Work)"},
		{"brackets", "@alice:example.org", "@Alice [Admin]"},
		{"stars", "@alice:example.org", "@Alice *Star*"},
		{"angles", "@alice:example.org", "@Alice <Dev>"},
		{"strike", "@alice:example.org", "@Alice ~~Cool~~"},
		{"spoiler", "@alice:example.org", "@Alice ||Secret||"},
		{"math", "@alice:example.org", "@Alice $100"},
		{"underscores", "@alice:example.org", "@Alice _Dev_"},
		{"backtick", "@alice:example.org", "@Alice `code`"},
		{"bridged-localpart", "@whatsapp_123+44=55.test:beeper.local", "@Bridged User"},
	}

	for _, tc := range specialNames {
		t.Run(tc.name, func(t *testing.T) {
			md := "Hey " + markdownMentionLink(tc.label, tc.uid) + "!"
			content := format.RenderMarkdownCustom(md, renderer)
			if content.Format != event.FormatHTML {
				t.Fatalf("Format = %q, want %q", content.Format, event.FormatHTML)
			}
			wantBody := "Hey " + tc.label + "!"
			if content.Body != wantBody {
				t.Fatalf("Body = %q, want %q (formatted=%q)", content.Body, wantBody, content.FormattedBody)
			}
			wantHref := `href="` + safeMatrixToURL(tc.uid) + `"`
			if !strings.Contains(content.FormattedBody, wantHref) {
				t.Fatalf("FormattedBody = %q, want href %s", content.FormattedBody, wantHref)
			}
			if content.Mentions == nil || !content.Mentions.Has(tc.uid) {
				t.Fatalf("Mentions = %+v, want %q", content.Mentions, tc.uid)
			}
		})
	}

	t.Run("skips code spans, fenced blocks, emails, raw commands, and already-linked mentions", func(t *testing.T) {
		names := map[id.UserID]string{"@alice:example.org": "Alice"}
		uids := []id.UserID{"@alice:example.org"}

		input := "Hi @Alice, email foo@Alice.com, inline `@Alice`, and:\n```\n@Alice\n```\n(@Alice)!"
		got := linkifyMentions(input, uids, names)
		wantLink := markdownMentionLink("@Alice", "@alice:example.org")
		want := "Hi " + wantLink + ", email foo@Alice.com, inline `@Alice`, and:\n```\n@Alice\n```\n(" + wantLink + ")!"
		if got != want {
			t.Fatalf("linkifyMentions() =\n%s\nwant:\n%s", got, want)
		}

		rawCmd := "/plain Hey @Alice"
		if gotRaw := linkifyMentions(rawCmd, uids, names); gotRaw != rawCmd {
			t.Fatalf("raw command mutated: %q", gotRaw)
		}

		preLinked := "Hey [@Alex](https://matrix.to/#/@alex1:example.org) and [@Alex](https://matrix.to/#/@alex2:example.org)"
		gotPre := linkifyMentions(
			preLinked,
			[]id.UserID{"@alex1:example.org", "@alex2:example.org"},
			map[id.UserID]string{"@alex1:example.org": "Alex", "@alex2:example.org": "Alex"},
		)
		if gotPre != preLinked {
			t.Fatalf("pre-linked mentions mutated: %q", gotPre)
		}
	})
}

func TestRoomMembersFetchesLazyLoadedMembersAndFallsBackOffline(t *testing.T) {
	ctx := context.Background()
	roomID := id.RoomID("!group:example.org")
	var memberRequests atomic.Int32
	var failRequests atomic.Bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/members") {
			memberRequests.Add(1)
			if failRequests.Load() {
				http.Error(w, "offline", http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"chunk": []map[string]any{
					{
						"type":             "m.room.member",
						"event_id":         "$m-me",
						"room_id":          roomID.String(),
						"sender":           "@me:example.org",
						"state_key":        "@me:example.org",
						"origin_server_ts": time.Now().UnixMilli(),
						"content": map[string]any{
							"membership":  "join",
							"displayname": "Me",
						},
					},
					{
						"type":             "m.room.member",
						"event_id":         "$m-alice",
						"room_id":          roomID.String(),
						"sender":           "@alice:example.org",
						"state_key":        "@alice:example.org",
						"origin_server_ts": time.Now().UnixMilli(),
						"content": map[string]any{
							"membership":  "join",
							"displayname": "Alice Smith",
							"avatar_url":  "mxc://example.org/alice",
						},
					},
					{
						"type":             "m.room.member",
						"event_id":         "$m-bob",
						"room_id":          roomID.String(),
						"sender":           "@bob:example.org",
						"state_key":        "@bob:example.org",
						"origin_server_ts": time.Now().UnixMilli(),
						"content": map[string]any{
							"membership":  "join",
							"displayname": "Bob Jones",
						},
					},
					{
						"type":             "m.room.member",
						"event_id":         "$m-left",
						"room_id":          roomID.String(),
						"sender":           "@left:example.org",
						"state_key":        "@left:example.org",
						"origin_server_ts": time.Now().UnixMilli(),
						"content": map[string]any{
							"membership":  "leave",
							"displayname": "Left User",
						},
					},
				},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()

	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	mxClient, err := mautrix.NewClient(server.URL, "@me:example.org", "test-token")
	if err != nil {
		t.Fatalf("create mautrix client: %v", err)
	}
	client.engine.Client = mxClient
	client.engine.Account = &database.Account{UserID: "@me:example.org"}

	if err := client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	// Seed one locally cached member to verify offline fallback first.
	cachedKey := "@cached:example.org"
	cachedEvt := &database.Event{
		RoomID:    roomID,
		ID:        "$m-cached",
		Sender:    "@cached:example.org",
		Type:      event.StateMember.Type,
		StateKey:  &cachedKey,
		Timestamp: jsontime.UnixMilliNow(),
		Content:   json.RawMessage(`{"membership":"join","displayname":"Cached User"}`),
		Unsigned:  json.RawMessage(`{}`),
	}
	rowID, err := client.engine.DB.Event.Insert(ctx, cachedEvt)
	if err != nil {
		t.Fatalf("insert cached member event: %v", err)
	}
	if err := client.engine.DB.CurrentState.Set(ctx, roomID, event.StateMember, cachedKey, rowID, event.MembershipJoin); err != nil {
		t.Fatalf("set current state: %v", err)
	}

	// 1. Offline / server failure falls back to cached members without failing.
	failRequests.Store(true)
	offlineMembers, err := client.RoomMembers(ctx, roomID.String())
	if err != nil {
		t.Fatalf("RoomMembers offline fallback error = %v", err)
	}
	if len(offlineMembers) != 1 || offlineMembers[0].ID != "@cached:example.org" {
		t.Fatalf("offline members = %+v, want cached member", offlineMembers)
	}
	if memberRequests.Load() != 1 {
		t.Fatalf("memberRequests = %d, want 1", memberRequests.Load())
	}

	// 2. When server succeeds, full member list is fetched, persisted, and HasMemberList is marked true.
	failRequests.Store(false)
	members, err := client.RoomMembers(ctx, roomID.String())
	if err != nil {
		t.Fatalf("RoomMembers fetch error = %v", err)
	}
	if memberRequests.Load() != 2 {
		t.Fatalf("memberRequests = %d, want 2", memberRequests.Load())
	}
	var foundAlice, foundBob, foundLeft bool
	for _, member := range members {
		if member.ID == "@alice:example.org" {
			foundAlice = true
			if member.DisplayName != "Alice Smith" || member.Avatar != "mxc://example.org/alice" {
				t.Fatalf("alice member = %+v", member)
			}
		}
		if member.ID == "@bob:example.org" {
			foundBob = true
		}
		if member.ID == "@left:example.org" {
			foundLeft = true
		}
	}
	if !foundAlice || !foundBob || foundLeft {
		t.Fatalf("members = %+v, want alice+bob without left user", members)
	}

	// 3. Subsequent call reads from DB without hitting homeserver again.
	if _, err := client.RoomMembers(ctx, roomID.String()); err != nil {
		t.Fatalf("RoomMembers cached call error = %v", err)
	}
	if memberRequests.Load() != 2 {
		t.Fatalf("memberRequests after cache = %d, want 2 (no extra network call)", memberRequests.Load())
	}
}

func TestSendReplyEditAndThreadWithMentionsPersistMatrixPills(t *testing.T) {
	ctx := context.Background()
	roomID := id.RoomID("!mentions:example.org")

	// Hold HTTP responses until optimistic local rows are verified, then wait
	// for all async SendComplete callbacks to finish before closing SQLite.
	release := make(chan struct{})
	var releaseOnce sync.Once
	releaseAll := func() { releaseOnce.Do(func() { close(release) }) }
	var reqSeq atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		seq := reqSeq.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"event_id": fmt.Sprintf("$sent-%d", seq)})
	}))
	defer server.Close()

	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()
	defer releaseAll()

	mxClient, err := mautrix.NewClient(server.URL, "@me:example.org", "test-token")
	if err != nil {
		t.Fatalf("create mautrix client: %v", err)
	}
	client.engine.Client = mxClient
	client.engine.Account = &database.Account{UserID: "@me:example.org"}

	if err := client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	aliceKey := "@alice:example.org"
	aliceEvt := &database.Event{
		RoomID:    roomID,
		ID:        "$m-alice",
		Sender:    "@alice:example.org",
		Type:      event.StateMember.Type,
		StateKey:  &aliceKey,
		Timestamp: jsontime.UnixMilliNow(),
		Content:   json.RawMessage(`{"membership":"join","displayname":"Alice"}`),
		Unsigned:  json.RawMessage(`{}`),
	}
	rowID, err := client.engine.DB.Event.Insert(ctx, aliceEvt)
	if err != nil {
		t.Fatalf("insert alice member: %v", err)
	}
	if err := client.engine.DB.CurrentState.Set(ctx, roomID, event.StateMember, aliceKey, rowID, event.MembershipJoin); err != nil {
		t.Fatalf("set alice member state: %v", err)
	}
	insertStoredMessage(t, client, roomID, "$root", "Root", time.Now().Add(-time.Minute))

	if err := client.SendMessageWithMentions(ctx, roomID.String(), "Hello @Alice and @room!", []string{"@alice:example.org", "@room"}); err != nil {
		t.Fatalf("SendMessageWithMentions() error = %v", err)
	}
	if err := client.SendReplyWithMentions(ctx, roomID.String(), "Replying to @Alice", "$root", []string{"@alice:example.org"}); err != nil {
		t.Fatalf("SendReplyWithMentions() error = %v", err)
	}
	if err := client.EditMessageWithMentions(ctx, roomID.String(), "Edited for @Alice", "$root", []string{"@alice:example.org"}); err != nil {
		t.Fatalf("EditMessageWithMentions() error = %v", err)
	}
	if err := client.SendThreadReplyWithMentions(ctx, roomID.String(), "Thread ping @Alice", "$root", []string{"@alice:example.org"}); err != nil {
		t.Fatalf("SendThreadReplyWithMentions() error = %v", err)
	}

	client.mu.RLock()
	localByTxn := make([]Message, 0, len(client.local[roomID.String()]))
	for _, msg := range client.local[roomID.String()] {
		localByTxn = append(localByTxn, msg)
	}
	client.mu.RUnlock()

	checkPill := func(wantBody, wantRel string) {
		t.Helper()
		for _, msg := range localByTxn {
			if msg.Body == wantBody {
				if !strings.Contains(msg.FormattedBody, `href="https://matrix.to/#/@alice:example.org"`) {
					t.Fatalf("message %q formattedBody = %q, want matrix.to pill", wantBody, msg.FormattedBody)
				}
				if wantRel == "reply" && msg.ReplyToEventID != "$root" {
					t.Fatalf("reply %q ReplyToEventID = %q, want $root", wantBody, msg.ReplyToEventID)
				}
				if wantRel == "thread" && msg.ThreadRootID != "$root" {
					t.Fatalf("thread %q ThreadRootID = %q, want $root", wantBody, msg.ThreadRootID)
				}
				return
			}
		}
		// Edits are stored as m.replace events in DB rather than regular local timeline rows.
		if wantRel != "edit" {
			t.Fatalf("did not find local message with body %q in %+v", wantBody, localByTxn)
		}
	}
	checkPill("Hello @Alice and @room!", "")
	checkPill("Replying to @Alice", "reply")
	checkPill("Thread ping @Alice", "thread")

	// Verify persisted m.mentions + m.replace new_content in SQLite.
	related, err := client.engine.DB.Event.GetRelatedEvents(ctx, roomID, "$root", event.RelReplace, "")
	if err != nil {
		t.Fatalf("GetRelatedEvents(m.replace) error = %v", err)
	}
	if len(related) != 1 {
		t.Fatalf("expected 1 edit event, got %d", len(related))
	}
	var editContent event.MessageEventContent
	if err := json.Unmarshal(related[0].GetContent(), &editContent); err != nil {
		t.Fatalf("unmarshal edit event: %v", err)
	}
	if editContent.NewContent == nil ||
		editContent.NewContent.Body != "Edited for @Alice" ||
		!strings.Contains(editContent.NewContent.FormattedBody, `href="https://matrix.to/#/@alice:example.org"`) ||
		editContent.NewContent.Mentions == nil ||
		!editContent.NewContent.Mentions.Has("@alice:example.org") {
		t.Fatalf("edit NewContent = %+v, want pill + mention", editContent.NewContent)
	}

	releaseAll()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		allFinalized := reqSeq.Load() >= 4
		if allFinalized {
			for i := 1; i <= 4; i++ {
				evt, err := client.engine.DB.Event.GetByID(ctx, roomID, id.EventID(fmt.Sprintf("$sent-%d", i)))
				if err != nil || evt == nil {
					allFinalized = false
					break
				}
			}
		}
		client.mu.RLock()
		pending := len(client.local[roomID.String()])
		client.mu.RUnlock()
		if allFinalized && pending == 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
}
