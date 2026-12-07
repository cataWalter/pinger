package matrix

import (
	"context"
	"errors"
	"fmt"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/gomuks/pkg/hicli/jsoncmd"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/util/jsontime"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"sort"
	"strings"
	"time"
)

const homeserverSearchContextLimit = 5

func localSearchParams(request SearchRequest) (*jsoncmd.SearchParams, error) {
	query := strings.TrimSpace(request.Query)
	if query == "" {
		return nil, errors.New("message search query is empty")
	}
	limit := request.Limit
	if limit < 1 || limit > 100 {
		limit = 50
	}
	params := &jsoncmd.SearchParams{
		SearchTerm: query,
		Limit:      limit,
		SortByTime: true,
		NextBatch:  request.NextBatch,
	}
	if request.RoomID != "" {
		params.RoomIDs = []id.RoomID{id.RoomID(request.RoomID)}
	}
	if request.Sender != "" {
		params.Senders = []id.UserID{id.UserID(request.Sender)}
	}
	if request.MinTimestamp > 0 {
		params.MinTimestamp = jsontime.UnixMilli{Time: time.UnixMilli(request.MinTimestamp)}
	}
	if request.MaxTimestamp > 0 {
		params.MaxTimestamp = jsontime.UnixMilli{Time: time.UnixMilli(request.MaxTimestamp)}
	}
	return params, nil
}

func (c *Client) SearchMessages(ctx context.Context, request SearchRequest) (SearchPage, error) {
	params, err := localSearchParams(request)
	if err != nil {
		return SearchPage{}, err
	}
	source := request.Source
	if source == "" {
		source = SearchSourceLocal
	}
	if source != SearchSourceLocal && source != SearchSourceHomeserver {
		return SearchPage{}, fmt.Errorf("unsupported Matrix search source %q", source)
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return SearchPage{}, err
	}
	defer finish()
	if source == SearchSourceHomeserver {
		return c.searchHomeserverMessages(ctx, request, params)
	}
	response, err := c.engine.SearchLocal(ctx, params)
	if err != nil {
		return SearchPage{}, fmt.Errorf("search local Matrix history: %w", err)
	}
	keys := make([]searchEventKey, 0, len(response.Events))
	for _, eventResult := range response.Events {
		keys = append(keys, searchEventKey{roomID: eventResult.RoomID, eventRowID: eventResult.RowID})
	}
	cursors, err := searchTimelineCursors(ctx, c.engine.DB.Timeline.GetDB(), keys)
	if err != nil {
		return SearchPage{}, fmt.Errorf("find searched messages in room timelines: %w", err)
	}
	results := make([]SearchResult, 0, len(response.Events))
	profileMessages := make(map[string][]Message)
	profileResultIndexes := make(map[string][]int)
	for _, eventResult := range response.Events {
		if message, ok := messageFromEvent(eventResult); ok {
			roomID := eventResult.RoomID.String()
			message.TimelineCursor = int64(cursors[searchEventKey{roomID: eventResult.RoomID, eventRowID: eventResult.RowID}])
			profileMessages[roomID] = append(profileMessages[roomID], message)
			profileResultIndexes[roomID] = append(profileResultIndexes[roomID], len(results))
			results = append(results, SearchResult{RoomID: roomID, Message: message})
		}
	}
	for roomID, messages := range profileMessages {
		c.populateMessageProfiles(ctx, roomID, messages)
		for index, message := range messages {
			results[profileResultIndexes[roomID][index]].Message = message
		}
	}
	return SearchPage{Results: results, NextBatch: response.NextBatch}, nil
}

func homeserverSearchParams(request SearchRequest, local *jsoncmd.SearchParams) *mautrix.ReqSearch {
	return &mautrix.ReqSearch{
		NextBatch:  request.NextBatch,
		SearchTerm: local.SearchTerm,
		Filter: &mautrix.FilterPart{
			Limit:   local.Limit,
			Rooms:   local.RoomIDs,
			Senders: local.Senders,
		},
		OrderBy: "recent",
		EventContext: mautrix.SearchEventContext{
			BeforeLimit:    homeserverSearchContextLimit,
			AfterLimit:     homeserverSearchContextLimit,
			IncludeProfile: true,
		},
	}
}

type searchProfileLocation struct {
	resultIndex  int
	contextIndex int
}

func (c *Client) searchHomeserverMessages(ctx context.Context, request SearchRequest, params *jsoncmd.SearchParams) (SearchPage, error) {
	if c.engine == nil || c.engine.Client == nil {
		return SearchPage{}, errors.New("Matrix homeserver client is unavailable")
	}
	response, err := c.engine.Client.Search(ctx, homeserverSearchParams(request, params))
	if err != nil {
		return SearchPage{}, fmt.Errorf("search Matrix homeserver history: %w", err)
	}
	page := SearchPage{}
	if response == nil {
		return page, nil
	}
	page.NextBatch = response.NextBatch
	profileMessages := make(map[string][]Message)
	profileLocations := make(map[string][]searchProfileLocation)
	appendProfileMessage := func(roomID string, resultIndex, contextIndex int, message Message) {
		profileMessages[roomID] = append(profileMessages[roomID], message)
		profileLocations[roomID] = append(profileLocations[roomID], searchProfileLocation{resultIndex: resultIndex, contextIndex: contextIndex})
	}

	for _, hit := range response.Results {
		if hit == nil || hit.Event == nil {
			continue
		}
		message, ok := messageFromSearchEvent(hit.Event)
		if !ok || message.Timestamp.UnixMilli() < request.MinTimestamp && request.MinTimestamp > 0 || message.Timestamp.UnixMilli() > request.MaxTimestamp && request.MaxTimestamp > 0 {
			continue
		}
		message.Own = c.isOwnMessage(message)
		roomID := hit.Event.RoomID.String()
		if roomID == "" {
			continue
		}
		contextMessages := make([]Message, 0, homeserverSearchContextLimit*2+1)
		if hit.Context != nil {
			for _, event := range hit.Context.EventsBefore {
				if contextMessage, valid := messageFromSearchEvent(event); valid {
					contextMessage.Own = c.isOwnMessage(contextMessage)
					contextMessages = append(contextMessages, contextMessage)
				}
			}
		}
		contextMessages = append(contextMessages, message)
		if hit.Context != nil {
			for _, event := range hit.Context.EventsAfter {
				if contextMessage, valid := messageFromSearchEvent(event); valid {
					contextMessage.Own = c.isOwnMessage(contextMessage)
					contextMessages = append(contextMessages, contextMessage)
				}
			}
		}
		sort.SliceStable(contextMessages, func(left, right int) bool {
			if contextMessages[left].Timestamp.Equal(contextMessages[right].Timestamp) {
				return contextMessages[left].ID < contextMessages[right].ID
			}
			return contextMessages[left].Timestamp.Before(contextMessages[right].Timestamp)
		})
		resultIndex := len(page.Results)
		page.Results = append(page.Results, SearchResult{RoomID: roomID, Message: message, Context: contextMessages})
		appendProfileMessage(roomID, resultIndex, -1, message)
		for contextIndex, contextMessage := range contextMessages {
			appendProfileMessage(roomID, resultIndex, contextIndex, contextMessage)
		}
	}

	for roomID, messages := range profileMessages {
		c.populateMessageProfiles(ctx, roomID, messages)
		for index, message := range messages {
			location := profileLocations[roomID][index]
			if location.contextIndex < 0 {
				page.Results[location.resultIndex].Message = message
			} else {
				page.Results[location.resultIndex].Context[location.contextIndex] = message
			}
		}
	}
	return page, nil
}

func messageFromSearchEvent(evt *event.Event) (Message, bool) {
	if evt == nil {
		return Message{}, false
	}
	message, ok := messageFromEvent(database.MautrixToEvent(evt))
	return message, ok
}

type searchEventKey struct {
	roomID     id.RoomID
	eventRowID database.EventRowID
}

func searchTimelineCursors(ctx context.Context, db *dbutil.Database, keys []searchEventKey) (map[searchEventKey]database.TimelineRowID, error) {
	if len(keys) == 0 {
		return nil, nil
	}
	args := make([]any, 0, len(keys)*2)
	for _, key := range keys {
		args = append(args, key.roomID, key.eventRowID)
	}
	values := strings.Repeat("(?, ?),", len(keys)-1) + "(?, ?)"
	rows, err := db.Query(ctx, `WITH matches(room_id, event_rowid) AS (VALUES `+values+`)
		SELECT timeline.room_id, timeline.event_rowid, timeline.rowid
		FROM matches JOIN timeline USING (room_id, event_rowid)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cursors := make(map[searchEventKey]database.TimelineRowID, len(keys))
	for rows.Next() {
		var key searchEventKey
		var cursor database.TimelineRowID
		if err = rows.Scan(&key.roomID, &key.eventRowID, &cursor); err != nil {
			return nil, err
		}
		cursors[key] = cursor
	}
	return cursors, rows.Err()
}
