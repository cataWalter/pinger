package matrix

import (
	"encoding/json"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/gomuks/pkg/hicli/jsoncmd"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"slices"
	"strings"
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
