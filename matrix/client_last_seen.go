package matrix

import (
	"context"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

const lastSeenBatchSize = 200

type roomEventPair struct {
	roomID  string
	eventID string
}

// populateLastEventSeenAt refreshes cached LastEventSeenAt values for all rooms
// whose latest message is sent by this account using batched SQLite queries
// instead of per-room lookups in Rooms().
func (c *Client) populateLastEventSeenAt(ctx context.Context) {
	if c.engine == nil || c.engine.DB == nil || c.engine.Account == nil {
		return
	}
	ownUserID := c.engine.Account.UserID
	if ownUserID == "" {
		return
	}
	c.mu.RLock()
	candidates := make([]roomEventPair, 0, len(c.rooms))
	for _, room := range c.rooms {
		if room.LastEventID == "" {
			continue
		}
		if room.LastEventSender != "" && room.LastEventSender != ownUserID.String() {
			continue
		}
		candidates = append(candidates, roomEventPair{roomID: room.ID, eventID: room.LastEventID})
	}
	c.mu.RUnlock()
	if len(candidates) == 0 {
		return
	}
	seenByRoomEvent := make(map[roomEventPair]time.Time)
	for chunk := range slices.Chunk(candidates, lastSeenBatchSize) {
		if ctx.Err() != nil {
			return
		}
		placeholders := make([]string, len(chunk))
		args := make([]any, 0, len(chunk)*2+2)
		for i, pair := range chunk {
			placeholders[i] = fmt.Sprintf("($%d, $%d)", i*2+1, i*2+2)
			args = append(args, pair.roomID, pair.eventID)
		}
		ownParam := len(args) + 1
		args = append(args, ownUserID)
		query := fmt.Sprintf(`
			SELECT r.room_id, r.event_id, MAX(r.timestamp)
			FROM receipt r
			JOIN event e ON e.room_id = r.room_id AND e.event_id = r.event_id
			WHERE (r.room_id, r.event_id) IN (%s)
			  AND r.receipt_type = 'm.read'
			  AND r.thread_id = ''
			  AND r.timestamp > 0
			  AND r.user_id != $%d
			  AND e.sender = $%d
			GROUP BY r.room_id, r.event_id
		`, strings.Join(placeholders, ", "), ownParam, ownParam)
		rows, err := c.engine.DB.Query(ctx, query, args...)
		if err != nil {
			log.Printf("batch read last-seen receipts: %v", err)
			return
		}
		for rows.Next() {
			var roomID, eventID string
			var ts int64
			if scanErr := rows.Scan(&roomID, &eventID, &ts); scanErr != nil {
				log.Printf("scan last-seen receipt: %v", scanErr)
				continue
			}
			if ts > 0 {
				seenByRoomEvent[roomEventPair{roomID: roomID, eventID: eventID}] = time.UnixMilli(ts)
			}
		}
		_ = rows.Close()
	}
	c.mu.Lock()
	for _, pair := range candidates {
		room, ok := c.rooms[pair.roomID]
		if !ok || room.LastEventID != pair.eventID {
			continue
		}
		room.LastEventSeenAt = seenByRoomEvent[pair]
		c.rooms[pair.roomID] = room
	}
	c.mu.Unlock()
}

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
