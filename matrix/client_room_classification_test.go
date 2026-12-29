package matrix

import (
	"testing"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/gomuks/pkg/hicli/jsoncmd"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

func intPtr(value int) *int       { return &value }
func strPtr(value string) *string { return &value }
func userPtr(value id.UserID) *id.UserID {
	return &value
}

func TestRoomClassificationStateApplyAndHelpers(t *testing.T) {
	var nilState *roomClassificationState
	if nilState.isFunctionalServiceMember("@bot:example") {
		t.Fatal("nil state should not report functional service member")
	}
	if nilState.isServiceOrBridgeBot("@bot:example") {
		t.Fatal("nil state should not report bridge bot")
	}
	if bots := nilState.candidateBots("@me:example"); bots != nil {
		t.Fatalf("nil state candidateBots = %v, want nil", bots)
	}

	state := &roomClassificationState{}
	// Empty and malformed JSON payloads are ignored safely.
	state.applyStateContent(event.StateBridge.Type, "", nil)
	state.applyStateContent(event.StateElementFunctionalMembers.Type, "", []byte("{bad"))
	state.applyStateContent(event.StateBridge.Type, "", []byte("{bad"))
	state.applyStateContent(event.StateMember.Type, "@a:example", []byte("{bad"))
	state.applyStateContent(event.StateMember.Type, "", []byte(`{"membership":"join","is_direct":true}`))

	state.applyStateContent(event.StateElementFunctionalMembers.Type, "", []byte(`{"service_members":["@bot:example","@me:example",""]}`))
	state.applyStateContent(event.StateHalfShotBridge.Type, "", []byte(`{"bridgebot":"@halfbot:example","protocol":{"id":"WA","displayname":"WhatsApp"},"com.beeper.room_type":"group","com.beeper.room_type.v2":"group_dm"}`))
	// Primary m.bridge overrides half-shot room types; subsequent half-shot does not overwrite primary.
	state.applyStateContent(event.StateBridge.Type, "", []byte(`{"bridgebot":"@bot:example","protocol":{"id":"wa","displayname":"WhatsApp"},"com.beeper.room_type":"single","com.beeper.room_type.v2":"dm"}`))
	state.applyStateContent(event.StateHalfShotBridge.Type, "", []byte(`{"com.beeper.room_type":"group","com.beeper.room_type.v2":"group_dm"}`))
	state.applyStateContent(event.StateMember.Type, "@alice:example", []byte(`{"membership":"join","is_direct":true}`))

	if !state.isFunctionalServiceMember("@bot:example") {
		t.Fatal("expected @bot:example to be functional service member")
	}
	if !state.isServiceOrBridgeBot("@halfbot:example") {
		t.Fatal("expected @halfbot:example to be recognized as bridge bot")
	}
	if state.beeperRoomType != "single" || state.beeperRoomTypeV2 != "dm" {
		t.Fatalf("room types = (%q, %q), want (single, dm)", state.beeperRoomType, state.beeperRoomTypeV2)
	}
	if len(state.bridgeProtocols) != 2 || state.bridgeProtocols[0] != "wa" || state.bridgeProtocols[1] != "whatsapp" {
		t.Fatalf("bridgeProtocols = %v, want [wa whatsapp]", state.bridgeProtocols)
	}
	if !state.hasDirectMember {
		t.Fatal("expected hasDirectMember = true")
	}
	bots := state.candidateBots("@me:example")
	if len(bots) != 2 {
		t.Fatalf("candidateBots = %v, want 2 deduplicated non-self bots", bots)
	}
}

func TestIsDirectRoomWithState(t *testing.T) {
	self := id.UserID("@me:example")
	spaceType := event.RoomTypeSpace
	spaceRoom := &database.Room{CreationContent: &event.CreateEventContent{Type: spaceType}}

	tests := []struct {
		name  string
		room  *database.Room
		state *roomClassificationState
		want  bool
	}{
		{name: "nil room", room: nil, want: false},
		{name: "space room", room: spaceRoom, want: false},
		{name: "beeper filtering space", room: &database.Room{}, state: &roomClassificationState{beeperRoomTypeV2: "personal_filtering_space"}, want: false},
		{name: "explicit DMUserID", room: &database.Room{DMUserID: userPtr("@alice:example")}, want: true},
		{name: "beeper v2 dm", room: &database.Room{}, state: &roomClassificationState{beeperRoomTypeV2: "dm"}, want: true},
		{name: "beeper v2 group_dm", room: &database.Room{}, state: &roomClassificationState{beeperRoomTypeV2: "group_dm"}, want: false},
		{name: "beeper v1 single", room: &database.Room{}, state: &roomClassificationState{beeperRoomType: "single"}, want: true},
		{name: "beeper v1 group", room: &database.Room{}, state: &roomClassificationState{beeperRoomType: "group"}, want: false},
		{name: "private chat topic", room: &database.Room{Topic: strPtr("My Private Chat")}, want: true},
		{
			name: "summary exactly two members",
			room: &database.Room{LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: intPtr(2)}},
			want: true,
		},
		{
			name: "summary three members with one joined bridge bot",
			room: &database.Room{
				LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: intPtr(3), Heroes: []id.UserID{"@alice:example", "@bot:example"}},
				HasMemberList:   true,
			},
			state: &roomClassificationState{
				serviceMembers: map[id.UserID]struct{}{"@bot:example": {}},
				memberStates:   map[id.UserID]event.Membership{"@bot:example": event.MembershipJoin},
			},
			want: true,
		},
		{
			name: "summary three members with two non-service heroes",
			room: &database.Room{
				LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: intPtr(3), Heroes: []id.UserID{"@alice:example", "@bob:example"}},
			},
			want: false,
		},
		{
			name: "legacy beeper v1 dm with two active members",
			room: &database.Room{},
			state: &roomClassificationState{
				beeperRoomType:       "dm",
				hasActiveMemberCount: true,
				activeMemberCount:    2,
			},
			want: true,
		},
		{
			name: "legacy beeper v1 dm with three active members",
			room: &database.Room{},
			state: &roomClassificationState{
				beeperRoomType:       "dm",
				hasActiveMemberCount: true,
				activeMemberCount:    3,
			},
			want: false,
		},
		{
			name: "is_direct member flag with two members",
			room: &database.Room{},
			state: &roomClassificationState{
				hasDirectMember:      true,
				hasActiveMemberCount: true,
				activeMemberCount:    2,
			},
			want: true,
		},
		{
			name: "member list without summary count",
			room: &database.Room{HasMemberList: true},
			state: &roomClassificationState{
				hasActiveMemberCount: true,
				activeMemberCount:    2,
			},
			want: true,
		},
		{
			name: "default false when unknown",
			room: &database.Room{},
			want: false,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := isDirectRoomWithState(test.room, self, test.state); got != test.want {
				t.Fatalf("isDirectRoomWithState() = %v, want %v", got, test.want)
			}
		})
	}
}

func TestClassificationDecisionAndSyncHelpers(t *testing.T) {
	if roomSummaryMemberCount(nil) != 0 {
		t.Fatal("nil roomSummaryMemberCount should be 0")
	}
	roomWithInvite := &database.Room{LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: intPtr(1), InvitedMemberCount: intPtr(1)}}
	if got := roomSummaryMemberCount(roomWithInvite); got != 2 {
		t.Fatalf("roomSummaryMemberCount = %d, want 2", got)
	}
	if !isClassificationDecidedWithoutMembers(roomWithInvite, nil) {
		t.Fatal("2-member summary should be decided without loading members")
	}
	if !isClassificationDecidedWithoutMembers(&database.Room{}, &roomClassificationState{beeperRoomTypeV2: "group_dm"}) {
		t.Fatal("group_dm should be decided without loading members")
	}
	if isClassificationDecidedWithoutMembers(&database.Room{}, &roomClassificationState{beeperRoomType: "dm"}) {
		t.Fatal("legacy v1 dm needs active member count")
	}

	if syncRoomHasClassificationState(nil) {
		t.Fatal("nil syncRoom should return false")
	}
	if !syncRoomHasClassificationState(&jsoncmd.SyncRoom{
		State: map[event.Type]map[string]database.EventRowID{
			{Type: event.StateBridge.Type, Class: event.StateEventType}: {"": 1},
		},
	}) {
		t.Fatal("bridge state event should trigger classification lookup")
	}
	if syncRoomHasClassificationState(&jsoncmd.SyncRoom{
		State: map[event.Type]map[string]database.EventRowID{
			{Type: event.StateTopic.Type, Class: event.StateEventType}: {"": 1},
		},
	}) {
		t.Fatal("unrelated state event should not trigger classification lookup")
	}

	// Count joined service members falls back to hero membership and functional members without member list.
	state := &roomClassificationState{
		serviceMembers: map[id.UserID]struct{}{"@svc1:example": {}, "@svc2:example": {}},
		bridgeBots:     map[id.UserID]struct{}{"@bot:example": {}},
		memberStates:   map[id.UserID]event.Membership{"@svc1:example": event.MembershipLeave},
	}
	room := &database.Room{
		LazyLoadSummary: &mautrix.LazyLoadSummary{Heroes: []id.UserID{"@bot:example", "@alice:example"}},
		HasMemberList:   false,
	}
	if got := countJoinedServiceMembers(room, "@me:example", state); got != 2 {
		t.Fatalf("countJoinedServiceMembers = %d, want 2", got)
	}
}

func TestLoadRoomClassificationDataWithoutDBAppliesInlineState(t *testing.T) {
	client := &Client{}
	if meta, states := client.loadRoomClassificationData(nil, "@me:example"); meta != nil || states != nil {
		t.Fatalf("nil syncEvent = (%v, %v), want (nil, nil)", meta, states)
	}

	roomID := id.RoomID("!dm:example")
	stateKey := ""
	meta := &database.Room{ID: roomID}
	syncEvent := &jsoncmd.SyncComplete{
		Rooms: map[id.RoomID]*jsoncmd.SyncRoom{
			roomID: {
				Meta: meta,
				Events: []*database.Event{
					{
						Type:     event.StateBridge.Type,
						StateKey: &stateKey,
						Content:  []byte(`{"com.beeper.room_type.v2":"dm","protocol":{"id":"tg"}}`),
					},
				},
			},
		},
	}
	metas, states := client.loadRoomClassificationData(syncEvent, "@me:example")
	if metas[roomID] != meta {
		t.Fatal("expected room metadata to be returned")
	}
	if !isDirectRoomWithState(metas[roomID], "@me:example", states[roomID]) {
		t.Fatal("expected inline m.bridge event to classify room as direct")
	}
}
