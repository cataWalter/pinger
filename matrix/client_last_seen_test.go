package matrix

import (
	"testing"
	"time"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/util/jsontime"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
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
