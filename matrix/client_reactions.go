package matrix

import (
	"context"
	"encoding/json"
	"fmt"
	"go.mau.fi/gomuks/pkg/hicli/database"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"maunium.net/go/mautrix/id"
	"strings"
)

func (c *Client) getReactions(ctx context.Context, roomID id.RoomID, eventIDs ...id.EventID) (map[id.EventID]*database.GetReactionsResult, error) {
	result := make(map[id.EventID]*database.GetReactionsResult, len(eventIDs))
	if len(eventIDs) == 0 {
		return result, nil
	}
	for _, evtID := range eventIDs {
		result[evtID] = &database.GetReactionsResult{Counts: make(map[string]int)}
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(eventIDs)), ",")
	args := make([]any, 0, len(eventIDs)+1)
	args = append(args, roomID)
	for _, evtID := range eventIDs {
		args = append(args, evtID)
	}
	query := fmt.Sprintf(`
		SELECT relates_to, event_id, sender, content, COALESCE(send_error, '')
		FROM event
		WHERE room_id = ?
			AND type = 'm.reaction'
			AND relation_type = 'm.annotation'
			AND redacted_by IS NULL
			AND relates_to IN (%s)
	`, placeholders)
	rows, err := c.engine.DB.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var evt database.Event
		var content []byte
		if scanErr := rows.Scan(&evt.RelatesTo, &evt.ID, &evt.Sender, &content, &evt.SendError); scanErr != nil {
			return nil, scanErr
		}
		evt.Content = json.RawMessage(content)
		dest := result[evt.RelatesTo]
		if dest == nil {
			dest = &database.GetReactionsResult{Counts: make(map[string]int)}
			result[evt.RelatesTo] = dest
		}
		dest.Events = append(dest.Events, &evt)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return result, nil
}

// populateOwnReactions sets reaction counts and the current user's reactions from stored reaction events.
func (c *Client) populateOwnReactions(ctx context.Context, roomID string, messages []Message) error {
	eventIDs := make([]id.EventID, 0, len(messages))
	for _, message := range messages {
		if message.ID != "" && !strings.HasPrefix(message.ID, "~") {
			eventIDs = append(eventIDs, id.EventID(message.ID))
		}
	}
	if len(eventIDs) == 0 {
		return nil
	}
	reactions, err := c.getReactions(ctx, id.RoomID(roomID), eventIDs...)
	if err != nil {
		return err
	}
	var userID id.UserID
	if c.engine.Account != nil {
		userID = c.engine.Account.UserID
	}
	applyOwnReactions(messages, reactions, userID, c.removedReactionIDs())
	return nil
}

// applyOwnReactions rebuilds reaction counts and the user's own reactions, skipping failed or unconfirmed sends and removed reactions.
// Successful sends keep the transient "not sent" marker, so mapSendError decides whether a send failed.
func applyOwnReactions(messages []Message, reactions map[id.EventID]*database.GetReactionsResult, userID id.UserID, removed map[id.EventID]bool) {
	for index := range messages {
		result := reactions[id.EventID(messages[index].ID)]
		if result == nil {
			continue
		}
		counts := make(map[string]int)
		own := make(map[string]bool)
		for _, evt := range result.Events {
			if evt == nil || mapSendError(evt.SendError) != "" || strings.HasPrefix(string(evt.ID), "~") || removed[evt.ID] {
				continue
			}
			key := reactionKey(evt.Content)
			if key == "" {
				continue
			}
			counts[key]++
			if evt.Sender == userID {
				own[key] = true
			}
		}
		messages[index].Reactions = counts
		messages[index].Reacted = own
	}
}

// reactionKey returns the emoji annotated by a reaction event's content.
func reactionKey(content json.RawMessage) string {
	var parsed struct {
		RelatesTo struct {
			Key string `json:"key"`
		} `json:"m.relates_to"`
	}
	if json.Unmarshal(content, &parsed) != nil {
		return ""
	}
	return parsed.RelatesTo.Key
}
