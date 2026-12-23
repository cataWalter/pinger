package matrix

import (
	"context"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"strings"
	"time"
)

const seenReceiptScanLimit = 20

// lastEventSeenAt returns when another user last read the room's latest message.
// It returns the zero time when the latest message was not sent by the account or has not been read yet.
func (c *Client) lastEventSeenAt(room Room) time.Time {
	if c.engine == nil || c.engine.DB == nil || c.engine.Account == nil || room.LastEventID == "" {
		return time.Time{}
	}
	ownUserID := c.engine.Account.UserID
	if room.LastEventSender != ownUserID.String() {
		return time.Time{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	eventIDs := []id.EventID{id.EventID(room.LastEventID)}
	if timeline, err := c.engine.DB.Timeline.Get(ctx, id.RoomID(room.ID), seenReceiptScanLimit, 0); err == nil {
		eventIDs = seenReceiptEventIDs(timeline, room.LastEventID)
	}
	receipts, err := c.engine.GetReceipts(ctx, id.RoomID(room.ID), eventIDs)
	if err != nil {
		return time.Time{}
	}
	return latestOtherReadReceiptTimeAcross(receipts, eventIDs, ownUserID)
}

// seenReceiptEventIDs returns the latest message and the newer timeline events a read receipt can point at.
// newestFirst is the timeline slice from the database, newest first.
func seenReceiptEventIDs(newestFirst []*database.Event, lastEventID string) []id.EventID {
	eventIDs := make([]id.EventID, 0, len(newestFirst))
	for _, evt := range newestFirst {
		if evt == nil || !strings.HasPrefix(evt.ID.String(), "$") {
			continue
		}
		eventIDs = append(eventIDs, evt.ID)
		if evt.ID.String() == lastEventID {
			return eventIDs
		}
	}
	return []id.EventID{id.EventID(lastEventID)}
}

// latestOtherReadReceiptTimeAcross returns the newest other-user read receipt across eventIDs.
func latestOtherReadReceiptTimeAcross(receiptsByEvent map[id.EventID][]*database.Receipt, eventIDs []id.EventID, ownUserID id.UserID) time.Time {
	var latest time.Time
	for _, eventID := range eventIDs {
		if seenAt := latestOtherReadReceiptTime(receiptsByEvent[eventID], ownUserID); seenAt.After(latest) {
			latest = seenAt
		}
	}
	return latest
}

// latestOtherReadReceiptTime returns the newest main-timeline read receipt sent by a user other than ownUserID.
func latestOtherReadReceiptTime(receipts []*database.Receipt, ownUserID id.UserID) time.Time {
	var latest time.Time
	for _, receipt := range receipts {
		if receipt == nil || receipt.UserID == ownUserID || receipt.ReceiptType != event.ReceiptTypeRead || receipt.ThreadID != "" || receipt.Timestamp.Time.IsZero() {
			continue
		}
		if receipt.Timestamp.Time.After(latest) {
			latest = receipt.Timestamp.Time
		}
	}
	return latest
}
