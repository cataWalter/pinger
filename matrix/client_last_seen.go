package matrix

import (
	"context"
	"time"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

// lastEventSeenAt returns when another user last read the room's latest message.
// It returns the zero time when the latest message was not sent by the account or has not been read yet.
// The sender is read from the stored event, because the cached room sender can disagree with LastEventID.
func (c *Client) lastEventSeenAt(room Room) time.Time {
	if c.engine == nil || c.engine.DB == nil || c.engine.Account == nil || room.LastEventID == "" {
		return time.Time{}
	}
	ownUserID := c.engine.Account.UserID
	roomID := id.RoomID(room.ID)
	latestID := id.EventID(room.LastEventID)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	latest, err := c.engine.DB.Event.GetByID(ctx, roomID, latestID)
	if err != nil || latest == nil || latest.Sender != ownUserID {
		return time.Time{}
	}
	receipts, err := c.engine.GetReceipts(ctx, roomID, []id.EventID{latestID})
	if err != nil {
		return time.Time{}
	}
	return seenAtForLatestMessage(latest.Sender, latestID, ownUserID, receipts)
}

// seenAtForLatestMessage returns when another user read the exact latest message sent by ownUserID.
// Receipts on newer events do not count, because bridges send read receipts on their own status and reaction events.
func seenAtForLatestMessage(latestSender id.UserID, latestEventID id.EventID, ownUserID id.UserID, receiptsByEvent map[id.EventID][]*database.Receipt) time.Time {
	if latestEventID == "" || latestSender != ownUserID {
		return time.Time{}
	}
	return latestOtherReadReceiptTime(receiptsByEvent[latestEventID], ownUserID)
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
