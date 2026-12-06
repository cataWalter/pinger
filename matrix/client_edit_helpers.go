package matrix

import (
	"context"
	"encoding/json"
	"go.mau.fi/gomuks/pkg/hicli/database"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"maunium.net/go/mautrix/event"
	"sort"
	"strings"
)

// isEditedEvent reports whether the event was actually edited. gomuks
// initializes LastEditRowID to a non-nil zero pointer on fresh sends, so a
// nil check alone flags brand-new messages as edited.
func isEditedEvent(evt *database.Event) bool {
	if evt == nil || evt.LastEditRowID == nil {
		return false
	}
	return *evt.LastEditRowID != 0
}

func editHistory(evt *database.Event) []string {
	if !isEditedEvent(evt) || evt.RedactedBy != "" {
		return nil
	}
	if source := editVersionSource(evt, false); source != "" {
		return []string{source}
	}
	return nil
}

func latestEdit(edits []*database.Event) *database.Event {
	var latest *database.Event
	for _, edit := range edits {
		if latest == nil || edit.Timestamp.Time.After(latest.Timestamp.Time) ||
			(edit.Timestamp.Time.Equal(latest.Timestamp.Time) && edit.RowID > latest.RowID) {
			latest = edit
		}
	}
	return latest
}

// applyEditedBody shows the replacement text, because gomuks only swaps in m.new_content when LastEditRef is set.
// Replacement media (file, info, thumbnail) replaces the original's media so the timeline and /media/ requests use the same blob.
// Decrypted E2EE messages also carry Encrypted, so only skip them when the original or the edit failed to decrypt.
func applyEditedBody(message *Message, original, edit *database.Event) {
	if message.Redacted || message.DecryptionError != "" || edit.DecryptionError != "" ||
		(edit.MegolmSessionID != "" && edit.Decrypted == nil) {
		return
	}
	withEdit := *original
	withEdit.LastEditRef = edit
	edited, ok := messageFromEvent(&withEdit)
	if !ok {
		return
	}
	message.Body = edited.Body
	message.FormattedBody = edited.FormattedBody
	if edited.MediaURI != "" {
		message.MediaURI = edited.MediaURI
		message.MediaMIME = edited.MediaMIME
		message.MediaSize = edited.MediaSize
		message.MediaWidth = edited.MediaWidth
		message.MediaHeight = edited.MediaHeight
		message.MediaEncrypted = edited.MediaEncrypted
		message.MediaDurationMs = edited.MediaDurationMs
		message.MediaType = edited.MediaType
		message.MediaThumbnailURI = edited.MediaThumbnailURI
		message.MediaThumbnailEncrypted = edited.MediaThumbnailEncrypted
		message.MediaName = edited.MediaName
	}
}

// latestEditFor returns the newest replacement of original, or nil when it was never edited.
func (c *Client) latestEditFor(ctx context.Context, original *database.Event) (*database.Event, error) {
	rowsByOriginal, err := c.engine.DB.Event.GetEditRowIDs(ctx, original.RoomID, original.ID)
	if err != nil {
		return nil, err
	}
	rowIDs := rowsByOriginal[original.ID]
	if len(rowIDs) == 0 {
		return nil, nil
	}
	edits, err := c.engine.DB.Event.GetByRowIDs(ctx, rowIDs...)
	if err != nil {
		return nil, err
	}
	var replacements []*database.Event
	for _, edit := range edits {
		if edit != nil && edit.RelationType == event.RelReplace && edit.RedactedBy == "" {
			replacements = append(replacements, edit)
		}
	}
	return latestEdit(replacements), nil
}

func editHistoryWithEvents(evt *database.Event, edits []*database.Event) []string {
	if evt == nil || evt.RedactedBy != "" || len(edits) == 0 {
		return nil
	}
	versions := make([]string, 0, len(edits)+1)
	if source := editVersionSource(evt, false); source != "" {
		versions = append(versions, source)
	}
	orderedEdits := append([]*database.Event(nil), edits...)
	sort.SliceStable(orderedEdits, func(i, j int) bool {
		if orderedEdits[i].Timestamp.Time.Equal(orderedEdits[j].Timestamp.Time) {
			return orderedEdits[i].RowID < orderedEdits[j].RowID
		}
		return orderedEdits[i].Timestamp.Time.Before(orderedEdits[j].Timestamp.Time)
	})
	for _, edit := range orderedEdits {
		if source := editVersionSource(edit, true); source != "" {
			versions = append(versions, source)
		}
	}
	if len(orderedEdits) > 0 && editVersionSource(orderedEdits[len(orderedEdits)-1], true) != "" {
		versions = versions[:len(versions)-1]
	}
	return versions
}

func editVersionSource(evt *database.Event, replacement bool) string {
	if evt == nil {
		return ""
	}
	if evt.LocalContent != nil && strings.TrimSpace(evt.LocalContent.EditSource) != "" {
		return evt.LocalContent.EditSource
	}
	content := evt.Decrypted
	if content == nil {
		content = evt.Content
	}
	if replacement {
		var editContent struct {
			NewContent json.RawMessage `json:"m.new_content"`
		}
		if err := json.Unmarshal(content, &editContent); err != nil || len(editContent.NewContent) == 0 {
			return ""
		}
		content = editContent.NewContent
	}
	var messageContent struct {
		Body string `json:"body"`
	}
	if err := json.Unmarshal(content, &messageContent); err != nil {
		return ""
	}
	return messageContent.Body
}
