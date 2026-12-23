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

func TestSeenReceiptEventIDsIncludesNewerTimelineEvents(t *testing.T) {
	newestFirst := []*database.Event{
		{ID: "$reaction"},
		nil,
		{ID: "!local-echo"},
		{ID: "$message"},
		{ID: "$older"},
	}

	got := seenReceiptEventIDs(newestFirst, "$message")
	if len(got) != 2 || got[0] != "$reaction" || got[1] != "$message" {
		t.Fatalf("seenReceiptEventIDs() = %v, want $reaction and $message", got)
	}
	if got := seenReceiptEventIDs(newestFirst, "$missing"); len(got) != 1 || got[0] != "$missing" {
		t.Fatalf("seenReceiptEventIDs(missing) = %v, want the fallback event only", got)
	}
}

func TestLatestOtherReadReceiptTimeAcrossEventsCountsOnlyWindowedEvents(t *testing.T) {
	ownUserID := id.UserID("@me:example.org")
	readAt := time.Date(2026, time.October, 20, 16, 40, 0, 0, time.UTC)
	receiptsByEvent := map[id.EventID][]*database.Receipt{
		"$reaction": {{UserID: "@friend:example.org", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt)}},
		"$older":    {{UserID: "@friend:example.org", ReceiptType: event.ReceiptTypeRead, Timestamp: jsontime.UM(readAt.Add(time.Hour))}},
	}

	if got := latestOtherReadReceiptTimeAcross(receiptsByEvent, []id.EventID{"$message", "$reaction"}, ownUserID); !got.Equal(readAt) {
		t.Fatalf("latestOtherReadReceiptTimeAcross() = %v, want %v", got, readAt)
	}
}
