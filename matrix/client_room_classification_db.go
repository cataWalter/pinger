package matrix

import (
	"context"
	"fmt"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/gomuks/pkg/hicli/jsoncmd"
	"log"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"slices"
	"strings"
	"time"
)

const (
	roomClassificationQueryTimeout = 3 * time.Second
	roomClassificationBatchSize    = 200
)

func (c *Client) loadRoomClassificationData(syncEvent *jsoncmd.SyncComplete, self id.UserID) (map[id.RoomID]*database.Room, map[id.RoomID]*roomClassificationState) {
	if syncEvent == nil || len(syncEvent.Rooms) == 0 {
		return nil, nil
	}
	metaByRoom := make(map[id.RoomID]*database.Room, len(syncEvent.Rooms))
	var stateOnlyRooms []id.RoomID
	for roomID, syncRoom := range syncEvent.Rooms {
		if syncRoom == nil {
			continue
		}
		if syncRoom.Meta != nil {
			metaByRoom[roomID] = syncRoom.Meta
		} else if syncRoomHasClassificationState(syncRoom) {
			stateOnlyRooms = append(stateOnlyRooms, roomID)
		}
	}

	states := make(map[id.RoomID]*roomClassificationState, len(metaByRoom)+len(stateOnlyRooms))
	getState := func(roomID id.RoomID) *roomClassificationState {
		state := states[roomID]
		if state == nil {
			state = &roomClassificationState{}
			states[roomID] = state
		}
		return state
	}

	// Apply inline state events from sync payloads so unit tests without a DB work
	// and fresh state events are visible immediately.
	for roomID, syncRoom := range syncEvent.Rooms {
		if syncRoom == nil || len(syncRoom.Events) == 0 {
			continue
		}
		for _, evt := range syncRoom.Events {
			if evt == nil || evt.StateKey == nil {
				continue
			}
			if c.engine != nil && c.engine.DB != nil {
				stateKeys, hasType := syncRoom.State[event.Type{Type: evt.Type, Class: event.StateEventType}]
				if !hasType || stateKeys[*evt.StateKey] != evt.RowID {
					continue
				}
			}
			switch evt.Type {
			case event.StateElementFunctionalMembers.Type,
				event.StateBridge.Type,
				event.StateHalfShotBridge.Type,
				event.StateMember.Type:
				getState(roomID).applyStateContent(evt.Type, *evt.StateKey, evt.GetContent())
			}
		}
	}

	if c.engine == nil || c.engine.DB == nil {
		return metaByRoom, states
	}
	ctx, finish, err := c.beginOperation(context.Background())
	if err != nil {
		return metaByRoom, states
	}
	defer finish()
	queryCtx, cancel := context.WithTimeout(ctx, roomClassificationQueryTimeout)
	defer cancel()

	for _, roomID := range stateOnlyRooms {
		room, roomErr := c.engine.DB.Room.Get(queryCtx, roomID)
		if roomErr != nil {
			log.Printf("read Matrix room %s metadata for classification: %v", roomID, roomErr)
			continue
		}
		if room != nil {
			metaByRoom[roomID] = room
		}
	}
	if len(metaByRoom) == 0 {
		return metaByRoom, states
	}

	roomIDs := make([]id.RoomID, 0, len(metaByRoom))
	for roomID := range metaByRoom {
		roomIDs = append(roomIDs, roomID)
	}
	c.loadBridgeAndFunctionalState(queryCtx, roomIDs, getState)
	c.loadBotMemberships(queryCtx, metaByRoom, states, self)
	c.loadUndecidedRoomMembers(queryCtx, metaByRoom, states, self, getState)
	return metaByRoom, states
}

func (c *Client) loadBridgeAndFunctionalState(ctx context.Context, roomIDs []id.RoomID, getState func(id.RoomID) *roomClassificationState) {
	for chunk := range slices.Chunk(roomIDs, roomClassificationBatchSize) {
		placeholders := make([]string, len(chunk))
		args := make([]any, len(chunk))
		for index, roomID := range chunk {
			placeholders[index] = fmt.Sprintf("$%d", index+1)
			args[index] = roomID
		}
		query := fmt.Sprintf(`
			SELECT cs.room_id, cs.event_type, e.content
			FROM current_state cs
			JOIN event e ON cs.event_rowid = e.rowid
			WHERE cs.room_id IN (%s)
			  AND cs.event_type IN ('io.element.functional_members', 'm.bridge', 'uk.half-shot.bridge')
		`, strings.Join(placeholders, ", "))
		rows, err := c.engine.DB.Query(ctx, query, args...)
		if err != nil {
			log.Printf("query Matrix bridge and functional member state: %v", err)
			return
		}
		for rows.Next() {
			var roomID id.RoomID
			var eventType string
			var content []byte
			if scanErr := rows.Scan(&roomID, &eventType, &content); scanErr != nil {
				log.Printf("scan Matrix room classification state: %v", scanErr)
				continue
			}
			getState(roomID).applyStateContent(eventType, "", content)
		}
		_ = rows.Close()
	}
}

type roomMemberLookupKey struct {
	roomID id.RoomID
	userID id.UserID
}

func (c *Client) loadBotMemberships(
	ctx context.Context,
	metaByRoom map[id.RoomID]*database.Room,
	states map[id.RoomID]*roomClassificationState,
	self id.UserID,
) {
	var lookups []roomMemberLookupKey
	for roomID, meta := range metaByRoom {
		state := states[roomID]
		if state == nil || isClassificationDecidedWithoutMembers(meta, state) {
			continue
		}
		if meta.LazyLoadSummary == nil || meta.LazyLoadSummary.JoinedMemberCount == nil || roomSummaryMemberCount(meta) <= 2 {
			continue
		}
		for _, botID := range state.candidateBots(self) {
			if _, known := state.memberStates[botID]; known {
				continue
			}
			lookups = append(lookups, roomMemberLookupKey{roomID: roomID, userID: botID})
		}
	}
	for chunk := range slices.Chunk(lookups, roomClassificationBatchSize) {
		placeholders := make([]string, len(chunk))
		args := make([]any, 0, len(chunk)*2)
		for index, item := range chunk {
			placeholders[index] = fmt.Sprintf("($%d, 'm.room.member', $%d)", index*2+1, index*2+2)
			args = append(args, item.roomID, item.userID)
		}
		query := fmt.Sprintf(`
			SELECT cs.room_id, cs.state_key, COALESCE(cs.membership, '')
			FROM current_state cs
			WHERE (cs.room_id, cs.event_type, cs.state_key) IN (%s)
		`, strings.Join(placeholders, ", "))
		rows, err := c.engine.DB.Query(ctx, query, args...)
		if err != nil {
			log.Printf("query Matrix service member states: %v", err)
			return
		}
		for rows.Next() {
			var roomID id.RoomID
			var stateKey string
			var membership string
			if scanErr := rows.Scan(&roomID, &stateKey, &membership); scanErr != nil {
				log.Printf("scan Matrix service member state: %v", scanErr)
				continue
			}
			state := states[roomID]
			if state == nil {
				continue
			}
			if state.memberStates == nil {
				state.memberStates = make(map[id.UserID]event.Membership)
			}
			state.memberStates[id.UserID(stateKey)] = event.Membership(membership)
		}
		_ = rows.Close()
	}
}

func (c *Client) loadUndecidedRoomMembers(
	ctx context.Context,
	metaByRoom map[id.RoomID]*database.Room,
	states map[id.RoomID]*roomClassificationState,
	self id.UserID,
	getState func(id.RoomID) *roomClassificationState,
) {
	var roomIDs []id.RoomID
	for roomID, meta := range metaByRoom {
		state := states[roomID]
		if isClassificationDecidedWithoutMembers(meta, state) {
			continue
		}
		if meta.LazyLoadSummary != nil && meta.LazyLoadSummary.JoinedMemberCount != nil {
			memberCount := roomSummaryMemberCount(meta)
			if memberCount > 2 {
				// Rooms with >2 summary members are already resolved by non-service heroes
				// and service-member subtraction; skip scanning full member lists.
				continue
			}
		}
		roomIDs = append(roomIDs, roomID)
	}
	for chunk := range slices.Chunk(roomIDs, roomClassificationBatchSize) {
		placeholders := make([]string, len(chunk))
		args := make([]any, len(chunk))
		for index, roomID := range chunk {
			placeholders[index] = fmt.Sprintf("$%d", index+1)
			args[index] = roomID
			state := getState(roomID)
			state.hasActiveMemberCount = true
			state.activeMemberCount = 0
		}
		query := fmt.Sprintf(`
			SELECT cs.room_id,
			       cs.state_key,
			       COALESCE(cs.membership, ''),
			       CASE WHEN json_valid(e.content) AND json_extract(e.content, '$.is_direct') = 1 THEN 1 ELSE 0 END
			FROM current_state cs
			JOIN event e ON cs.event_rowid = e.rowid
			WHERE cs.room_id IN (%s)
			  AND cs.event_type = 'm.room.member'
			  AND cs.membership IN ('join', 'invite')
		`, strings.Join(placeholders, ", "))
		rows, err := c.engine.DB.Query(ctx, query, args...)
		if err != nil {
			log.Printf("query Matrix active member states for direct classification: %v", err)
			return
		}
		for rows.Next() {
			var roomID id.RoomID
			var stateKey string
			var membership string
			var isDirect int
			if scanErr := rows.Scan(&roomID, &stateKey, &membership, &isDirect); scanErr != nil {
				log.Printf("scan Matrix active member state: %v", scanErr)
				continue
			}
			state := getState(roomID)
			userID := id.UserID(stateKey)
			if state.memberStates == nil {
				state.memberStates = make(map[id.UserID]event.Membership)
			}
			state.memberStates[userID] = event.Membership(membership)
			if isDirect != 0 {
				state.hasDirectMember = true
			}
			if userID != "" && (userID == self || !state.isServiceOrBridgeBot(userID)) {
				state.activeMemberCount++
			}
		}
		_ = rows.Close()
	}
}
