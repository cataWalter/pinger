package matrix

import (
	"context"
	"encoding/json"
	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/gomuks/pkg/hicli/jsoncmd"
	"go.mau.fi/util/jsontime"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mychat/internal/testfs"
)

func TestNewestReadTargetEventIDFallsBackWithoutServerEvents(t *testing.T) {
	if got := newestReadTargetEventID(nil, "$fallback"); got != "$fallback" {
		t.Fatalf("read target with empty timeline = %q, want fallback", got)
	}
	localOnly := []*database.Event{{ID: id.EventID("~local-echo")}}
	if got := newestReadTargetEventID(localOnly, "$fallback"); got != "$fallback" {
		t.Fatalf("read target with only local echoes = %q, want fallback", got)
	}
}

func TestUnreadMessageCountUsesNotificationFallbackWithoutDoubleCounting(t *testing.T) {
	tests := []struct {
		name   string
		counts database.UnreadCounts
		want   int
	}{
		{
			name:   "notification matches overlap with unread messages",
			counts: database.UnreadCounts{UnreadMessages: 2, UnreadNotifications: 2},
			want:   2,
		},
		{
			name:   "notification count is a fallback",
			counts: database.UnreadCounts{UnreadNotifications: 2},
			want:   2,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := unreadMessageCount(test.counts); got != test.want {
				t.Fatalf("unreadMessageCount() = %d, want %d", got, test.want)
			}
		})
	}
}

func TestUnreadReactionCountsExcludeReadAndRedactedEvents(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	ctx := context.Background()
	roomID := id.RoomID("!unread:example.org")
	userID := id.UserID("@me:example.org")
	if err = client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room row: %v", err)
	}

	events := []*database.Event{
		{ID: "$read-reaction", Type: event.EventReaction.Type, RelationType: event.RelAnnotation, UnreadType: database.UnreadTypeNotify},
		{ID: "$read", Type: event.EventMessage.Type},
		{ID: "$unread-reaction", Type: event.EventReaction.Type, RelationType: event.RelAnnotation, UnreadType: database.UnreadTypeNotify | database.UnreadTypeHighlight},
		{ID: "$unread-message", Type: event.EventMessage.Type, UnreadType: database.UnreadTypeNotify | database.UnreadTypeNormal},
		{ID: "$redacted-reaction", Type: event.EventReaction.Type, RelationType: event.RelAnnotation, RedactedBy: "$redaction", UnreadType: database.UnreadTypeNotify},
		{ID: "$encrypted-reaction", Type: event.EventEncrypted.Type, DecryptedType: event.EventReaction.Type, RelationType: event.RelAnnotation, UnreadType: database.UnreadTypeNotify | database.UnreadTypeNormal},
	}
	rowIDs := make([]database.EventRowID, 0, len(events))
	for _, dbEvent := range events {
		dbEvent.RoomID = roomID
		dbEvent.Sender = "@alice:example.org"
		dbEvent.Content = json.RawMessage(`{}`)
		dbEvent.Unsigned = json.RawMessage(`{}`)
		rowID, insertErr := client.engine.DB.Event.Insert(ctx, dbEvent)
		if insertErr != nil {
			t.Fatalf("insert event %s: %v", dbEvent.ID, insertErr)
		}
		rowIDs = append(rowIDs, rowID)
	}
	if _, err = client.engine.DB.Timeline.Append(ctx, roomID, rowIDs); err != nil {
		t.Fatalf("append timeline: %v", err)
	}
	if err = client.engine.DB.Receipt.Put(ctx, &database.Receipt{
		RoomID: roomID, UserID: userID, ReceiptType: event.ReceiptType("m.read"), EventID: "$read",
	}); err != nil {
		t.Fatalf("insert read receipt: %v", err)
	}

	reactions, err := client.unreadReactionCounts(ctx, roomID, userID)
	if err != nil {
		t.Fatalf("count unread reactions: %v", err)
	}
	wantReactions := database.UnreadCounts{UnreadHighlights: 1, UnreadNotifications: 2, UnreadMessages: 1}
	if reactions != wantReactions {
		t.Fatalf("unread reaction counts = %+v, want %+v", reactions, wantReactions)
	}

	counts := unreadCountsWithoutReactions(database.UnreadCounts{
		UnreadHighlights: 1, UnreadNotifications: 4, UnreadMessages: 2,
	}, reactions)
	if got := unreadMessageCount(counts); got != 2 || counts.UnreadHighlights != 0 {
		t.Fatalf("unread counts after excluding reactions = %+v, badge = %d", counts, got)
	}
}

func TestApplySyncUsesDirectRoomMemberAvatar(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	ctx := context.Background()
	roomID := id.RoomID("!dm:example.org")
	userID := id.UserID("@alice:example.org")
	avatar := id.ContentURIString("mxc://example.org/alice-avatar")
	stateKey := userID.String()
	if err = client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	memberEvent := &database.Event{
		RoomID:    roomID,
		ID:        id.EventID("$alice-member"),
		Sender:    userID,
		Type:      event.StateMember.Type,
		StateKey:  &stateKey,
		Timestamp: jsontime.UM(time.Now()),
		Content:   json.RawMessage(`{"displayname":"Alice","avatar_url":"` + string(avatar) + `"}`),
		Unsigned:  json.RawMessage(`{}`),
	}
	rowID, err := client.engine.DB.Event.Insert(ctx, memberEvent)
	if err != nil {
		t.Fatalf("insert member state: %v", err)
	}
	if err = client.engine.DB.CurrentState.Set(ctx, roomID, event.StateMember, userID.String(), rowID, ""); err != nil {
		t.Fatalf("set current member state: %v", err)
	}

	displayName := "Alice"
	client.applySync(&jsoncmd.SyncComplete{
		Rooms: map[id.RoomID]*jsoncmd.SyncRoom{
			roomID: {Meta: &database.Room{ID: roomID, Name: &displayName, DMUserID: &userID}},
		},
	}, false)

	rooms := client.Rooms()
	if len(rooms) != 1 || rooms[0].Avatar != string(avatar) {
		t.Fatalf("direct room avatar = %+v, want %q", rooms, avatar)
	}
}

func TestEnrichOwnMessageUsesRoomMemberAvatar(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	ctx := context.Background()
	roomID := id.RoomID("!chat:example.org")
	userID := id.UserID("@me:example.org")
	avatar := id.ContentURIString("mxc://example.org/me-avatar")
	stateKey := userID.String()
	if err = client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room row: %v", err)
	}
	memberEvent := &database.Event{
		RoomID:    roomID,
		ID:        id.EventID("$me-member"),
		Sender:    userID,
		Type:      event.StateMember.Type,
		StateKey:  &stateKey,
		Timestamp: jsontime.UM(time.Now()),
		Content:   json.RawMessage(`{"displayname":"Me","avatar_url":"` + string(avatar) + `"}`),
		Unsigned:  json.RawMessage(`{}`),
	}
	rowID, err := client.engine.DB.Event.Insert(ctx, memberEvent)
	if err != nil {
		t.Fatalf("insert member state: %v", err)
	}
	if err = client.engine.DB.CurrentState.Set(ctx, roomID, event.StateMember, userID.String(), rowID, ""); err != nil {
		t.Fatalf("set current member state: %v", err)
	}

	message := client.enrichOwnMessage(ctx, roomID.String(), Message{Sender: userID.String(), Own: true})
	if message.Avatar != string(avatar) || message.SenderName != "Me" {
		t.Fatalf("own message profile = %+v, want member avatar and display name", message)
	}
}

func TestApplySyncClassifiesUnmarkedDirectRoomsByMemberCount(t *testing.T) {
	tests := []struct {
		name       string
		joined     int
		invited    int
		wantDirect bool
	}{
		{name: "two joined members", joined: 2, wantDirect: true},
		{name: "joined and invited members", joined: 1, invited: 1, wantDirect: true},
		{name: "three joined members", joined: 3, wantDirect: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			roomID := id.RoomID("!" + strings.ReplaceAll(test.name, " ", "-") + ":example.org")
			joined, invited := test.joined, test.invited
			client := &Client{rooms: make(map[string]Room)}
			client.applySync(&jsoncmd.SyncComplete{
				Rooms: map[id.RoomID]*jsoncmd.SyncRoom{
					roomID: {Meta: &database.Room{
						ID: roomID,
						LazyLoadSummary: &mautrix.LazyLoadSummary{
							JoinedMemberCount:  &joined,
							InvitedMemberCount: &invited,
						},
					}},
				},
			}, false)

			rooms := client.Rooms()
			if len(rooms) != 1 || rooms[0].Direct != test.wantDirect {
				t.Fatalf("direct = %v, want %v; rooms = %+v", len(rooms) == 1 && rooms[0].Direct, test.wantDirect, rooms)
			}
		})
	}
}

func TestApplySyncClassifiesExplicitBridgedPrivateChatAsDirect(t *testing.T) {
	for _, test := range []struct {
		name       string
		topic      string
		wantDirect bool
	}{
		{name: "private chat", topic: "WhatsApp private chat", wantDirect: true},
		{name: "group chat", topic: "WhatsApp group chat", wantDirect: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			roomID := id.RoomID("!" + strings.ReplaceAll(test.name, " ", "-") + ":example.org")
			client := &Client{rooms: make(map[string]Room)}
			client.applySync(&jsoncmd.SyncComplete{
				Rooms: map[id.RoomID]*jsoncmd.SyncRoom{
					roomID: {Meta: &database.Room{ID: roomID, Topic: &test.topic}},
				},
			}, false)

			rooms := client.Rooms()
			if len(rooms) != 1 || rooms[0].Direct != test.wantDirect {
				t.Fatalf("direct = %v, want %v; rooms = %+v", len(rooms) == 1 && rooms[0].Direct, test.wantDirect, rooms)
			}
		})
	}
}

func insertCurrentStateEvent(t *testing.T, client *Client, roomID id.RoomID, eventID id.EventID, sender id.UserID, evtType event.Type, stateKey string, membership event.Membership, content any) database.EventRowID {
	t.Helper()
	raw, err := json.Marshal(content)
	if err != nil {
		t.Fatalf("marshal %s: %v", evtType.Type, err)
	}
	sk := stateKey
	rowID, err := client.engine.DB.Event.Insert(context.Background(), &database.Event{
		RoomID:    roomID,
		ID:        eventID,
		Sender:    sender,
		Type:      evtType.Type,
		StateKey:  &sk,
		Timestamp: jsontime.UnixMilliNow(),
		Content:   raw,
		Unsigned:  json.RawMessage(`{}`),
	})
	if err != nil {
		t.Fatalf("insert %s state event: %v", evtType.Type, err)
	}
	if err = client.engine.DB.CurrentState.Set(context.Background(), roomID, evtType, stateKey, rowID, membership); err != nil {
		t.Fatalf("set current state %s: %v", evtType.Type, err)
	}
	return rowID
}

func TestApplySyncClassifiesBridgedAndFunctionalMemberDirectRooms(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	self := id.UserID("@me:example.org")
	client.engine.Account = &database.Account{UserID: self}
	ctx := context.Background()

	intPtr := func(v int) *int { return &v }
	emptyDM := id.UserID("")
	now := jsontime.UnixMilliNow()

	type stateSpec struct {
		eventID    id.EventID
		sender     id.UserID
		evtType    event.Type
		stateKey   string
		membership event.Membership
		content    any
	}
	tests := []struct {
		name       string
		room       *database.Room
		states     []stateSpec
		wantDirect bool
		wantBridge string
	}{
		{
			name: "3-member bridged DM with io.element.functional_members and lazy-loaded bot",
			room: &database.Room{
				ID: "!tg-functional:example.org",
				LazyLoadSummary: &mautrix.LazyLoadSummary{
					JoinedMemberCount: intPtr(3),
					Heroes:            []id.UserID{"@telegram_42:beeper.local"},
				},
			},
			states: []stateSpec{{
				eventID:  "$fm-1",
				sender:   "@telegrambot:beeper.local",
				evtType:  event.StateElementFunctionalMembers,
				stateKey: "",
				content:  event.ElementFunctionalMembersContent{ServiceMembers: []id.UserID{"@telegrambot:beeper.local"}},
			}},
			wantDirect: true,
			wantBridge: "TG",
		},
		{
			name: "bridged DM with non-empty m.bridge state key and missing summary",
			room: &database.Room{
				ID: "!beeper-dm:example.org",
			},
			states: []stateSpec{{
				eventID:  "$bridge-dm",
				sender:   "@telegrambot:beeper.local",
				evtType:  event.StateBridge,
				stateKey: "com.beeper.telegram",
				content: event.BridgeEventContent{
					BridgeBot:        "@telegrambot:beeper.local",
					Protocol:         event.BridgeInfoSection{ID: "telegram", DisplayName: "Telegram"},
					BeeperRoomType:   "dm",
					BeeperRoomTypeV2: "dm",
				},
			}},
			wantDirect: true,
			wantBridge: "TG",
		},
		{
			name: "bridged group DM with com.beeper.room_type.v2 group_dm",
			room: &database.Room{
				ID: "!beeper-group-dm:example.org",
				LazyLoadSummary: &mautrix.LazyLoadSummary{
					JoinedMemberCount: intPtr(2),
				},
			},
			states: []stateSpec{{
				eventID:  "$bridge-gdm",
				sender:   "@whatsappbot:beeper.local",
				evtType:  event.StateBridge,
				stateKey: "com.beeper.whatsapp",
				content: event.BridgeEventContent{
					BridgeBot:        "@whatsappbot:beeper.local",
					Protocol:         event.BridgeInfoSection{ID: "whatsapp", DisplayName: "WhatsApp"},
					BeeperRoomType:   "dm",
					BeeperRoomTypeV2: "group_dm",
				},
			}},
			wantDirect: false,
			wantBridge: "WA",
		},
		{
			name: "3-human hungryserv group chat where bridgebot is not joined",
			room: &database.Room{
				ID: "!hungry-group:example.org",
				LazyLoadSummary: &mautrix.LazyLoadSummary{
					JoinedMemberCount: intPtr(3),
					Heroes:            []id.UserID{"@alice:beeper.local", "@bob:beeper.local"},
				},
			},
			states: []stateSpec{{
				eventID:  "$bridge-hungry",
				sender:   "@whatsappbot:beeper.local",
				evtType:  event.StateBridge,
				stateKey: "com.beeper.whatsapp",
				content: event.BridgeEventContent{
					BridgeBot: "@whatsappbot:beeper.local",
					Protocol:  event.BridgeInfoSection{ID: "whatsapp", DisplayName: "WhatsApp"},
				},
			}},
			wantDirect: false,
			wantBridge: "WA",
		},
		{
			name: "3-member legacy bridge DM with joined bridgebot in current_state",
			room: &database.Room{
				ID: "!legacy-bridge-dm:example.org",
				LazyLoadSummary: &mautrix.LazyLoadSummary{
					JoinedMemberCount: intPtr(3),
				},
			},
			states: []stateSpec{
				{
					eventID:  "$bridge-legacy",
					sender:   "@signalbot:example.org",
					evtType:  event.StateHalfShotBridge,
					stateKey: "net.maunium.signal",
					content: event.BridgeEventContent{
						BridgeBot: "@signalbot:example.org",
						Protocol:  event.BridgeInfoSection{ID: "signal", DisplayName: "Signal"},
					},
				},
				{
					eventID:    "$bot-member",
					sender:     "@signalbot:example.org",
					evtType:    event.StateMember,
					stateKey:   "@signalbot:example.org",
					membership: event.MembershipJoin,
					content:    map[string]any{"membership": "join"},
				},
			},
			wantDirect: true,
			wantBridge: "SG",
		},
		{
			name: "2-member space is never direct",
			room: &database.Room{
				ID:              "!space:example.org",
				CreationContent: &event.CreateEventContent{Type: event.RoomTypeSpace},
				LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: intPtr(2)},
			},
			wantDirect: false,
		},
		{
			name: "empty DMUserID pointer from m.direct removal is not direct",
			room: &database.Room{
				ID:              "!unmarked-dm:example.org",
				DMUserID:        &emptyDM,
				LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: intPtr(3)},
			},
			wantDirect: false,
		},
		{
			name: "member event with is_direct classifies room without summary as direct",
			room: &database.Room{
				ID: "!is-direct-member:example.org",
			},
			states: []stateSpec{
				{
					eventID:    "$self-direct",
					sender:     "@friend:example.org",
					evtType:    event.StateMember,
					stateKey:   string(self),
					membership: event.MembershipJoin,
					content:    map[string]any{"membership": "join", "is_direct": true},
				},
				{
					eventID:    "$friend-join",
					sender:     "@friend:example.org",
					evtType:    event.StateMember,
					stateKey:   "@friend:example.org",
					membership: event.MembershipJoin,
					content:    map[string]any{"membership": "join"},
				},
			},
			wantDirect: true,
		},
		{
			name: "full member list without summary excludes service bot",
			room: &database.Room{
				ID:            "!full-members-dm:example.org",
				HasMemberList: true,
			},
			states: []stateSpec{
				{
					eventID:  "$fm-full",
					sender:   "@bot:example.org",
					evtType:  event.StateElementFunctionalMembers,
					stateKey: "",
					content:  event.ElementFunctionalMembersContent{ServiceMembers: []id.UserID{"@bot:example.org"}},
				},
				{eventID: "$m-self", sender: self, evtType: event.StateMember, stateKey: string(self), membership: event.MembershipJoin, content: map[string]any{"membership": "join"}},
				{eventID: "$m-peer", sender: "@peer:example.org", evtType: event.StateMember, stateKey: "@peer:example.org", membership: event.MembershipJoin, content: map[string]any{"membership": "join"}},
				{eventID: "$m-bot", sender: "@bot:example.org", evtType: event.StateMember, stateKey: "@bot:example.org", membership: event.MembershipJoin, content: map[string]any{"membership": "join"}},
			},
			wantDirect: true,
		},
	}

	syncRooms := make(map[id.RoomID]*jsoncmd.SyncRoom, len(tests))
	for _, test := range tests {
		if err = client.engine.DB.Room.CreateRow(ctx, test.room.ID); err != nil {
			t.Fatalf("create room %s: %v", test.room.ID, err)
		}
		if err = client.engine.DB.Room.Update(ctx, test.room); err != nil {
			t.Fatalf("update room %s: %v", test.room.ID, err)
		}
		for _, spec := range test.states {
			insertCurrentStateEvent(t, client, test.room.ID, spec.eventID, spec.sender, spec.evtType, spec.stateKey, spec.membership, spec.content)
		}
		syncRooms[test.room.ID] = &jsoncmd.SyncRoom{
			Meta: test.room,
			Events: []*database.Event{{
				RoomID:    test.room.ID,
				ID:        id.EventID("$msg-" + string(test.room.ID)),
				Sender:    "@peer:example.org",
				Type:      event.EventMessage.Type,
				Timestamp: now,
				Content:   json.RawMessage(`{"msgtype":"m.text","body":"What about your?"}`),
			}},
		}
	}

	client.applySync(&jsoncmd.SyncComplete{Rooms: syncRooms}, false)

	roomsByID := make(map[string]Room, len(tests))
	for _, room := range client.Rooms() {
		roomsByID[room.ID] = room
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			room, ok := roomsByID[test.room.ID.String()]
			if !ok {
				t.Fatalf("room %s missing from client cache", test.room.ID)
			}
			if room.Direct != test.wantDirect {
				t.Errorf("Direct = %v, want %v (room = %+v)", room.Direct, test.wantDirect, room)
			}
			if test.wantBridge != "" && room.Bridge != test.wantBridge {
				t.Errorf("Bridge = %q, want %q", room.Bridge, test.wantBridge)
			}
			if !room.Unanswered || !room.NeedsReply {
				t.Errorf("Unanswered=%v NeedsReply=%v, want both true for incoming message", room.Unanswered, room.NeedsReply)
			}
		})
	}
}

func TestApplySyncReclassifiesRoomOnStateOnlyBridgeUpdate(t *testing.T) {
	client, err := New(filepath.Join(testfs.TempDir(t), "profile", "matrix.db"))
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	self := id.UserID("@me:example.org")
	client.engine.Account = &database.Account{UserID: self}
	ctx := context.Background()
	roomID := id.RoomID("!state-only-dm:example.org")
	joined := 3
	roomMeta := &database.Room{
		ID:              roomID,
		LazyLoadSummary: &mautrix.LazyLoadSummary{JoinedMemberCount: &joined},
	}
	if err = client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room: %v", err)
	}
	if err = client.engine.DB.Room.Update(ctx, roomMeta); err != nil {
		t.Fatalf("update room: %v", err)
	}

	client.applySync(&jsoncmd.SyncComplete{
		Rooms: map[id.RoomID]*jsoncmd.SyncRoom{
			roomID: {Meta: roomMeta},
		},
	}, false)
	if rooms := client.Rooms(); len(rooms) != 1 || rooms[0].Direct {
		t.Fatalf("initial rooms = %+v, want Direct=false before bridge state arrives", rooms)
	}

	rowID := insertCurrentStateEvent(t, client, roomID, "$bridge-arrived", "@telegrambot:beeper.local", event.StateBridge, "com.beeper.telegram", "", event.BridgeEventContent{
		BridgeBot:        "@telegrambot:beeper.local",
		Protocol:         event.BridgeInfoSection{ID: "telegram", DisplayName: "Telegram"},
		BeeperRoomTypeV2: "dm",
	})
	client.applySync(&jsoncmd.SyncComplete{
		Rooms: map[id.RoomID]*jsoncmd.SyncRoom{
			roomID: {
				State: map[event.Type]map[string]database.EventRowID{
					event.StateBridge: {"com.beeper.telegram": rowID},
				},
			},
		},
	}, false)

	rooms := client.Rooms()
	if len(rooms) != 1 || !rooms[0].Direct || rooms[0].Bridge != "TG" {
		t.Fatalf("rooms after state-only bridge update = %+v, want Direct=true and Bridge=TG", rooms)
	}
}
