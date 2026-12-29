package matrix

import (
	"context"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/gomuks/pkg/hicli/jsoncmd"
	"log"
	"maunium.net/go/mautrix/id"
	"sync"
	"time"
)

// unreadReactionCountTimeout bounds each per-room reaction count so a slow DB cannot stall sync.
const unreadReactionCountTimeout = 2 * time.Second

const unreadReactionQueryWorkers = 4

type preparedSyncNotification struct {
	eventID      string
	notification Notification
}

type syncCommitBatch struct {
	preparedInvites     map[string]Invite
	clearedInvites      []string
	preparedRooms       map[string]Room
	previewEdits        map[string]roomPreviewEdit
	localEventsToRemove map[string][]*database.Event
	pendingNotifs       []preparedSyncNotification
	incomingMessage     bool
	reloadTimelineRooms []string
	newMessageItems     []MessageItem
	editedItems         []MessageItem
	redactionItems      []RedactionItem
	reactionItems       []ReactionDeltaItem
	syncedReceipts      []ReadReceiptItem
	leftRooms           []id.RoomID
}

func (c *Client) queryUnreadReactionCounts(syncEvent *jsoncmd.SyncComplete, self id.UserID) map[id.RoomID]database.UnreadCounts {
	counts := make(map[id.RoomID]database.UnreadCounts)
	if c.engine == nil || self == "" {
		return counts
	}
	var roomIDs []id.RoomID
	for roomID, syncRoom := range syncEvent.Rooms {
		if syncRoom != nil && syncRoom.Meta != nil && !syncRoom.Meta.UnreadCounts.IsZero() {
			roomIDs = append(roomIDs, roomID)
		}
	}
	if len(roomIDs) == 0 {
		return counts
	}
	if len(roomIDs) == 1 {
		ctx, cancel := context.WithTimeout(context.Background(), unreadReactionCountTimeout)
		roomCounts, err := c.unreadReactionCounts(ctx, roomIDs[0], self)
		cancel()
		if err != nil {
			log.Printf("count unread reactions in room %s: %v", roomIDs[0], err)
			return counts
		}
		counts[roomIDs[0]] = roomCounts
		return counts
	}

	jobs := make(chan id.RoomID, len(roomIDs))
	for _, roomID := range roomIDs {
		jobs <- roomID
	}
	close(jobs)

	workers := min(unreadReactionQueryWorkers, len(roomIDs))
	var mu sync.Mutex
	var wg sync.WaitGroup
	wg.Add(workers)
	for range workers {
		go func() {
			defer wg.Done()
			for roomID := range jobs {
				ctx, cancel := context.WithTimeout(context.Background(), unreadReactionCountTimeout)
				roomCounts, err := c.unreadReactionCounts(ctx, roomID, self)
				cancel()
				if err != nil {
					log.Printf("count unread reactions in room %s: %v", roomID, err)
					continue
				}
				mu.Lock()
				counts[roomID] = roomCounts
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return counts
}

func (c *Client) collectSyncNotifications(roomKey, roomName string, roomDirect bool, syncRoom *jsoncmd.SyncRoom, notifiedSnapshot map[string]struct{}) []preparedSyncNotification {
	var pending []preparedSyncNotification
	for _, notification := range syncRoom.Notifications {
		if notification.Event == nil {
			continue
		}
		if c.engine != nil && c.engine.Account != nil && notification.Event.Sender == c.engine.Account.UserID {
			continue
		}
		eventID := notification.Event.ID.String()
		if eventID == "" {
			continue
		}
		if _, seen := notifiedSnapshot[eventID]; seen {
			continue
		}
		notifiedSnapshot[eventID] = struct{}{}
		if message, ok := messageFromEvent(notification.Event); ok {
			profiled := []Message{message}
			c.populateMessageProfiles(context.Background(), roomKey, profiled)
			message = profiled[0]
			sender := message.SenderName
			if sender == "" {
				sender = message.Sender
			}
			pending = append(pending, preparedSyncNotification{
				eventID: eventID,
				notification: Notification{
					RoomID:       roomKey,
					Room:         roomName,
					Sender:       sender,
					SenderAvatar: message.Avatar,
					Body:         message.Body,
					Mention:      notification.Highlight,
					Category:     notificationCategory(roomDirect, notification.Highlight),
				},
			})
		}
	}
	return pending
}

func (c *Client) commitSyncBatch(batch syncCommitBatch) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.invites == nil {
		c.invites = make(map[string]Invite)
	}
	if c.rooms == nil {
		c.rooms = make(map[string]Room)
	}
	for key, invite := range batch.preparedInvites {
		c.invites[key] = invite
	}
	for _, key := range batch.clearedInvites {
		delete(c.invites, key)
	}
	for key, room := range batch.preparedRooms {
		c.rooms[key] = room
	}
	for key, edit := range batch.previewEdits {
		if room, ok := c.rooms[key]; ok && room.Preview == edit.from {
			room.Preview = edit.to
			c.rooms[key] = room
		}
	}
	for key, evts := range batch.localEventsToRemove {
		for _, evt := range evts {
			c.removeLocalMessageLocked(key, evt)
		}
	}
	if len(batch.pendingNotifs) > 0 {
		if c.notifiedEvents == nil {
			c.notifiedEvents = make(map[string]struct{}, len(batch.pendingNotifs))
		}
		for _, n := range batch.pendingNotifs {
			if _, seen := c.notifiedEvents[n.eventID]; seen {
				continue
			}
			c.notifiedEvents[n.eventID] = struct{}{}
			c.pendingNotifications = append(c.pendingNotifications, n.notification)
		}
	}
	if batch.incomingMessage {
		c.pendingIncomingMessage = true
	}
	if len(batch.reloadTimelineRooms) > 0 {
		if c.pendingTimelineRooms == nil {
			c.pendingTimelineRooms = make(map[string]struct{})
		}
		for _, roomKey := range batch.reloadTimelineRooms {
			c.pendingTimelineRooms[roomKey] = struct{}{}
		}
	}
	if len(batch.newMessageItems) > 0 {
		c.pendingMessages = append(c.pendingMessages, batch.newMessageItems...)
	}
	if len(batch.editedItems) > 0 {
		c.pendingEditedMessages = append(c.pendingEditedMessages, batch.editedItems...)
	}
	if len(batch.redactionItems) > 0 {
		c.pendingRedactions = append(c.pendingRedactions, batch.redactionItems...)
	}
	if len(batch.reactionItems) > 0 {
		c.pendingReactionDeltas = append(c.pendingReactionDeltas, batch.reactionItems...)
	}
	if len(batch.syncedReceipts) > 0 {
		c.pendingReceipts = append(c.pendingReceipts, batch.syncedReceipts...)
	}
	for _, roomID := range batch.leftRooms {
		key := roomID.String()
		delete(c.rooms, key)
		delete(c.invites, key)
		c.forgetRoomMediaEncryptionLocked(key)
	}
}
