package matrix

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/util/jsontime"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func TestLatestOtherReadReceiptTimeIgnoresOwnAndNonMainReceipts(t *testing.T) {
	ownUserID := id.UserID("@me:example.org")
	readAt := time.Date(2026, time.October, 20, 16, 40, 0, 0, time.UTC)
	receipts := []*database.Receipt{
		{UserID: ownUserID, ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt.Add(time.Hour))},
		{UserID: "@friend:example.org", ReceiptType: event.ReceiptType("m.read.private"), Timestamp: jsontime.UM(readAt.Add(time.Hour))},
		{UserID: "@friend:example.org", ReceiptType: event.ReceiptTypeRead, ThreadID: "$thread", Timestamp: jsontime.UM(readAt.Add(time.Hour))},
		{UserID: "@friend:example.org", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt.Add(-time.Minute))},
		{UserID: "@other:example.org", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt)},
		nil,
	}

	if got := latestOtherReadReceiptTime(receipts, ownUserID); !got.Equal(readAt) {
		t.Fatalf("latestOtherReadReceiptTime() = %v, want %v", got, readAt)
	}
	if got := latestOtherReadReceiptTime(nil, ownUserID); !got.IsZero() {
		t.Fatalf("latestOtherReadReceiptTime(nil) = %v, want zero time", got)
	}
}

func TestSeenAtForLatestMessageRequiresOwnLatestMessage(t *testing.T) {
	ownUserID := id.UserID("@me:example.org")
	readAt := time.Date(2026, time.October, 20, 16, 40, 0, 0, time.UTC)
	receiptsByEvent := map[id.EventID][]*database.Receipt{
		"$latest": {
			{UserID: ownUserID, ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt.Add(time.Hour))},
			{UserID: "@friend:example.org", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt)},
		},
	}

	if got := seenAtForLatestMessage(ownUserID, "$latest", ownUserID, receiptsByEvent); !got.Equal(readAt) {
		t.Fatalf("seenAtForLatestMessage(own latest) = %v, want %v", got, readAt)
	}
	if got := seenAtForLatestMessage("@friend:example.org", "$latest", ownUserID, receiptsByEvent); !got.IsZero() {
		t.Fatalf("seenAtForLatestMessage(other sender) = %v, want zero time", got)
	}
	if got := seenAtForLatestMessage(ownUserID, "", ownUserID, receiptsByEvent); !got.IsZero() {
		t.Fatalf("seenAtForLatestMessage(no latest event) = %v, want zero time", got)
	}
}

func TestSeenAtForLatestMessageIgnoresReceiptsOnNewerEvents(t *testing.T) {
	ownUserID := id.UserID("@me:example.org")
	readAt := time.Date(2026, time.October, 20, 16, 40, 0, 0, time.UTC)
	// Bridge bots read their own status events that come after the message, and that must not count as seen.
	receiptsByEvent := map[id.EventID][]*database.Receipt{
		"$bridge-status": {{UserID: "@whatsappbot:beeper.local", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt.Add(time.Hour))}},
		"$reaction":      {{UserID: "@friend:example.org", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt)}},
	}

	if got := seenAtForLatestMessage(ownUserID, "$message", ownUserID, receiptsByEvent); !got.IsZero() {
		t.Fatalf("seenAtForLatestMessage(receipts only on newer events) = %v, want zero time", got)
	}
}

func TestPopulateLastEventSeenAtBatchesAndFiltersReceipts(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	ctx := context.Background()
	ownUserID := id.UserID("@me:example.org")
	client.engine.Account = &database.Account{UserID: ownUserID}
	roomOwn := id.RoomID("!own:example.org")
	roomOther := id.RoomID("!other:example.org")
	roomUnread := id.RoomID("!unread:example.org")
	for _, r := range []id.RoomID{roomOwn, roomOther, roomUnread} {
		if err = client.engine.DB.Room.CreateRow(ctx, r); err != nil {
			t.Fatalf("create room %s: %v", r, err)
		}
	}

	readAt := time.Date(2026, time.December, 30, 10, 0, 0, 0, time.UTC)
	insertEvt := func(roomID id.RoomID, eventID id.EventID, sender id.UserID) {
		t.Helper()
		evt := &database.Event{
			RoomID:    roomID,
			ID:        eventID,
			Sender:    sender,
			Type:      event.EventMessage.Type,
			Timestamp: jsontime.UM(readAt),
			Content:   json.RawMessage(`{"msgtype":"m.text","body":"hi"}`),
			Unsigned:  json.RawMessage(`{}`),
		}
		if _, err := client.engine.DB.Event.Insert(ctx, evt); err != nil {
			t.Fatalf("insert event %s/%s: %v", roomID, eventID, err)
		}
	}
	insertReceipt := func(roomID id.RoomID, userID id.UserID, receiptType event.ReceiptType, threadID event.ThreadID, eventID id.EventID, ts time.Time) {
		t.Helper()
		if err := client.engine.DB.Receipt.Put(ctx, &database.Receipt{
			RoomID:      roomID,
			UserID:      userID,
			ReceiptType: receiptType,
			ThreadID:    threadID,
			EventID:     eventID,
			Timestamp:   jsontime.UM(ts),
		}); err != nil {
			t.Fatalf("insert receipt %s/%s: %v", roomID, eventID, err)
		}
	}

	insertEvt(roomOwn, "$own-latest", ownUserID)
	insertEvt(roomOther, "$other-latest", "@friend:example.org")
	insertEvt(roomUnread, "$own-unread", ownUserID)

	// Valid receipt + ignored receipts (own, private, thread, older) on roomOwn.
	insertReceipt(roomOwn, "@friend:example.org", event.ReceiptTypeRead, "", "$own-latest", readAt)
	insertReceipt(roomOwn, "@earlier:example.org", event.ReceiptTypeRead, "", "$own-latest", readAt.Add(-time.Minute))
	insertReceipt(roomOwn, ownUserID, event.ReceiptTypeRead, "", "$own-latest", readAt.Add(time.Hour))
	insertReceipt(roomOwn, "@friend:example.org", event.ReceiptType("m.read.private"), "", "$own-latest", readAt.Add(time.Hour))
	insertReceipt(roomOwn, "@friend:example.org", event.ReceiptTypeRead, "$thread", "$own-latest", readAt.Add(time.Hour))
	// Receipt on someone else's latest message must not set LastEventSeenAt.
	insertReceipt(roomOther, "@third:example.org", event.ReceiptTypeRead, "", "$other-latest", readAt)

	client.mu.Lock()
	client.rooms[roomOwn.String()] = Room{ID: roomOwn.String(), LastEventID: "$own-latest", LastEventSender: ownUserID.String(), LastEventSeenAt: readAt.Add(-time.Hour)}
	client.rooms[roomOther.String()] = Room{ID: roomOther.String(), LastEventID: "$other-latest", LastEventSender: "", LastEventSeenAt: readAt.Add(-time.Hour)}
	client.rooms[roomUnread.String()] = Room{ID: roomUnread.String(), LastEventID: "$own-unread", LastEventSender: ownUserID.String(), LastEventSeenAt: readAt.Add(-time.Hour)}
	client.mu.Unlock()

	client.populateLastEventSeenAt(ctx)

	gotByID := map[string]Room{}
	for _, r := range client.Rooms() {
		gotByID[r.ID] = r
	}
	if !gotByID[roomOwn.String()].LastEventSeenAt.Equal(readAt) {
		t.Fatalf("roomOwn LastEventSeenAt = %v, want %v", gotByID[roomOwn.String()].LastEventSeenAt, readAt)
	}
	if !gotByID[roomOther.String()].LastEventSeenAt.IsZero() {
		t.Fatalf("roomOther LastEventSeenAt = %v, want zero", gotByID[roomOther.String()].LastEventSeenAt)
	}
	if !gotByID[roomUnread.String()].LastEventSeenAt.IsZero() {
		t.Fatalf("roomUnread LastEventSeenAt = %v, want zero", gotByID[roomUnread.String()].LastEventSeenAt)
	}
}
