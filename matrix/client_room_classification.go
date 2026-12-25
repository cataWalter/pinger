package matrix

import (
	"context"
	"encoding/json"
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

type roomClassificationState struct {
	serviceMembers       map[id.UserID]struct{}
	bridgeBots           map[id.UserID]struct{}
	memberStates         map[id.UserID]event.Membership
	beeperRoomTypeV2     string
	hasPrimaryRoomTypeV2 bool
	beeperRoomType       string
	hasPrimaryRoomType   bool
	bridgeProtocols      []string
	hasBridgeEvent       bool
	hasDirectMember      bool
	activeMemberCount    int
	hasActiveMemberCount bool
}

func (s *roomClassificationState) isFunctionalServiceMember(userID id.UserID) bool {
	if s == nil || userID == "" {
		return false
	}
	_, ok := s.serviceMembers[userID]
	return ok
}

func (s *roomClassificationState) isServiceOrBridgeBot(userID id.UserID) bool {
	if s == nil || userID == "" {
		return false
	}
	if _, ok := s.serviceMembers[userID]; ok {
		return true
	}
	_, ok := s.bridgeBots[userID]
	return ok
}

func (s *roomClassificationState) candidateBots(self id.UserID) []id.UserID {
	if s == nil || (len(s.serviceMembers) == 0 && len(s.bridgeBots) == 0) {
		return nil
	}
	seen := make(map[id.UserID]struct{}, len(s.serviceMembers)+len(s.bridgeBots))
	bots := make([]id.UserID, 0, len(s.serviceMembers)+len(s.bridgeBots))
	for userID := range s.serviceMembers {
		if userID == "" || userID == self {
			continue
		}
		if _, exists := seen[userID]; !exists {
			seen[userID] = struct{}{}
			bots = append(bots, userID)
		}
	}
	for userID := range s.bridgeBots {
		if userID == "" || userID == self {
			continue
		}
		if _, exists := seen[userID]; !exists {
			seen[userID] = struct{}{}
			bots = append(bots, userID)
		}
	}
	return bots
}

func (s *roomClassificationState) applyStateContent(eventType string, stateKey string, rawContent []byte) {
	if len(rawContent) == 0 {
		return
	}
	switch eventType {
	case event.StateElementFunctionalMembers.Type:
		var content event.ElementFunctionalMembersContent
		if err := json.Unmarshal(rawContent, &content); err != nil {
			return
		}
		for _, member := range content.ServiceMembers {
			if member == "" {
				continue
			}
			if s.serviceMembers == nil {
				s.serviceMembers = make(map[id.UserID]struct{})
			}
			s.serviceMembers[member] = struct{}{}
		}
	case event.StateBridge.Type, event.StateHalfShotBridge.Type:
		var content event.BridgeEventContent
		if err := json.Unmarshal(rawContent, &content); err != nil {
			return
		}
		s.hasBridgeEvent = true
		if content.BridgeBot != "" {
			if s.bridgeBots == nil {
				s.bridgeBots = make(map[id.UserID]struct{})
			}
			s.bridgeBots[content.BridgeBot] = struct{}{}
		}
		if protocolID := strings.ToLower(strings.TrimSpace(content.Protocol.ID)); protocolID != "" && !slices.Contains(s.bridgeProtocols, protocolID) {
			s.bridgeProtocols = append(s.bridgeProtocols, protocolID)
		}
		if displayName := strings.ToLower(strings.TrimSpace(content.Protocol.DisplayName)); displayName != "" && !slices.Contains(s.bridgeProtocols, displayName) {
			s.bridgeProtocols = append(s.bridgeProtocols, displayName)
		}
		isPrimary := eventType == event.StateBridge.Type
		if v2 := strings.ToLower(strings.TrimSpace(content.BeeperRoomTypeV2)); v2 != "" {
			if isPrimary || !s.hasPrimaryRoomTypeV2 {
				s.beeperRoomTypeV2 = v2
				if isPrimary {
					s.hasPrimaryRoomTypeV2 = true
				}
			}
		}
		if v1 := strings.ToLower(strings.TrimSpace(content.BeeperRoomType)); v1 != "" {
			if isPrimary || !s.hasPrimaryRoomType {
				s.beeperRoomType = v1
				if isPrimary {
					s.hasPrimaryRoomType = true
				}
			}
		}
	case event.StateMember.Type:
		if stateKey == "" {
			return
		}
		var content struct {
			Membership event.Membership `json:"membership"`
			IsDirect   bool             `json:"is_direct"`
		}
		if err := json.Unmarshal(rawContent, &content); err != nil {
			return
		}
		if s.memberStates == nil {
			s.memberStates = make(map[id.UserID]event.Membership)
		}
		s.memberStates[id.UserID(stateKey)] = content.Membership
		if (content.Membership == event.MembershipJoin || content.Membership == event.MembershipInvite) && content.IsDirect {
			s.hasDirectMember = true
		}
	}
}

func roomDMUserID(room *database.Room) id.UserID {
	if room == nil || room.DMUserID == nil {
		return ""
	}
	return *room.DMUserID
}

func isDirectRoomWithState(room *database.Room, self id.UserID, state *roomClassificationState) bool {
	if room == nil || room.GetType() == event.RoomTypeSpace {
		return false
	}
	if state != nil {
		switch state.beeperRoomTypeV2 {
		case "space", "personal_filtering_space":
			return false
		}
	}
	if roomDMUserID(room) != "" {
		return true
	}
	if state != nil {
		switch state.beeperRoomTypeV2 {
		case "dm":
			return true
		case "group_dm":
			return false
		case "":
			switch state.beeperRoomType {
			case "single":
				return true
			case "group":
				return false
			}
		}
	}
	if room.Topic != nil && strings.Contains(strings.ToLower(*room.Topic), "private chat") {
		return true
	}

	hasSummaryCount := room.LazyLoadSummary != nil && room.LazyLoadSummary.JoinedMemberCount != nil
	if hasSummaryCount {
		memberCount := roomSummaryMemberCount(room)
		if memberCount == 2 {
			return true
		}
		if memberCount > 2 {
			if countNonServiceHeroes(room.LazyLoadSummary.Heroes, self, state) >= 2 {
				return false
			}
			effectiveMembers := memberCount - countJoinedServiceMembers(room, self, state)
			if effectiveMembers == 2 {
				return true
			}
			if effectiveMembers > 2 {
				return false
			}
		}
	}

	if state != nil && state.beeperRoomTypeV2 == "" && state.beeperRoomType == "dm" {
		if !state.hasActiveMemberCount || state.activeMemberCount <= 2 {
			return true
		}
		return false
	}
	if state != nil && state.hasDirectMember {
		if !state.hasActiveMemberCount || state.activeMemberCount <= 2 {
			return true
		}
		return false
	}
	if !hasSummaryCount && room.HasMemberList && state != nil && state.hasActiveMemberCount {
		return state.activeMemberCount == 2
	}
	return false
}

func roomSummaryMemberCount(room *database.Room) int {
	if room == nil || room.LazyLoadSummary == nil || room.LazyLoadSummary.JoinedMemberCount == nil {
		return 0
	}
	count := *room.LazyLoadSummary.JoinedMemberCount
	if room.LazyLoadSummary.InvitedMemberCount != nil {
		count += *room.LazyLoadSummary.InvitedMemberCount
	}
	return count
}

func countNonServiceHeroes(heroes []id.UserID, self id.UserID, state *roomClassificationState) int {
	count := 0
	for _, hero := range heroes {
		if hero == "" || hero == self || state.isServiceOrBridgeBot(hero) {
			continue
		}
		count++
	}
	return count
}

func countJoinedServiceMembers(room *database.Room, self id.UserID, state *roomClassificationState) int {
	if state == nil {
		return 0
	}
	heroes := []id.UserID(nil)
	if room.LazyLoadSummary != nil {
		heroes = room.LazyLoadSummary.Heroes
	}
	counted := 0
	for _, botID := range state.candidateBots(self) {
		if membership, known := state.memberStates[botID]; known {
			if membership == event.MembershipJoin || membership == event.MembershipInvite {
				counted++
			}
			continue
		}
		if slices.Contains(heroes, botID) {
			counted++
			continue
		}
		if state.isFunctionalServiceMember(botID) && !room.HasMemberList {
			counted++
		}
	}
	return counted
}

func syncRoomHasClassificationState(syncRoom *jsoncmd.SyncRoom) bool {
	if syncRoom == nil || len(syncRoom.State) == 0 {
		return false
	}
	for eventType := range syncRoom.State {
		switch eventType.Type {
		case event.StateElementFunctionalMembers.Type,
			event.StateBridge.Type,
			event.StateHalfShotBridge.Type,
			event.StateMember.Type,
			event.StateCreate.Type:
			return true
		}
	}
	return false
}

func isClassificationDecidedWithoutMembers(room *database.Room, state *roomClassificationState) bool {
	if room == nil || room.GetType() == event.RoomTypeSpace {
		return true
	}
	if roomDMUserID(room) != "" {
		return true
	}
	if state != nil {
		switch state.beeperRoomTypeV2 {
		case "dm", "group_dm", "space", "personal_filtering_space":
			return true
		case "":
			if state.beeperRoomType == "single" || state.beeperRoomType == "group" {
				return true
			}
		}
	}
	if room.Topic != nil && strings.Contains(strings.ToLower(*room.Topic), "private chat") {
		return true
	}
	if room.LazyLoadSummary != nil && room.LazyLoadSummary.JoinedMemberCount != nil && roomSummaryMemberCount(room) == 2 {
		return true
	}
	return false
}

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
