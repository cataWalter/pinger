package desktop

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	nativeE2EDeviceID   = "PINGER_NATIVE_E2E"
	nativeE2EMarker     = "__pinger_native_e2e__:"
	nativeE2ESmokeRoom  = "!native-e2e:example.org"
	nativeE2EMessageCnt = 48
)

func (s *AppService) nativeE2ESnapshot() Snapshot {
	rooms := make([]Room, 32)
	for index := range rooms {
		roomID := nativeE2ESmokeRoom
		name := "Native E2E room"
		if index > 0 {
			roomID = fmt.Sprintf("!native-e2e-%02d:example.org", index)
			name = fmt.Sprintf("Native E2E room %02d", index)
		}
		rooms[index] = Room{
			ID:              roomID,
			Name:            name,
			Topic:           "Packaged native test fixture",
			Preview:         fmt.Sprintf("Fixture preview %02d", index),
			LastSeen:        time.Now().UnixMilli(),
			Direct:          index%2 == 0,
			LastEventID:     fmt.Sprintf("$native-e2e-%02d", nativeE2EMessageCnt-1),
			LastEventSender: "@other:example.org",
			LastEventAt:     time.Now().UnixMilli(),
			AccountID:       primaryAccountID,
		}
	}
	preferences := s.preferenceValues()
	preferences["appearance.message_animations"] = false
	return Snapshot{
		AccountID:             primaryAccountID,
		LoggedIn:              true,
		NeedsVerification:     false,
		SyncReady:             true,
		ConnectionState:       "connected",
		SlidingSyncListCounts: map[string]int{"main": len(rooms)},
		Profile: AccountProfile{
			UserID:      "@native-e2e:example.org",
			DisplayName: "Native E2E",
			Homeserver:  "https://example.org",
			DeviceID:    nativeE2EDeviceID,
			Verified:    true,
		},
		Rooms:       rooms,
		Invites:     []Invite{},
		Preferences: preferences,
	}
}

func (s *AppService) nativeE2EHistory(_ string, before int64) HistoryPage {
	if before != 0 {
		return HistoryPage{Messages: []Message{}, Before: 0, HasMore: false}
	}
	started := time.Now().Add(-time.Duration(nativeE2EMessageCnt) * time.Minute).UnixMilli()
	messages := make([]Message, nativeE2EMessageCnt)
	for index := range messages {
		own := index%2 == 1
		sender := "@other:example.org"
		senderName := "Other"
		if own {
			sender = "@native-e2e:example.org"
			senderName = "Native E2E"
		}
		messages[index] = Message{
			ID:             fmt.Sprintf("$native-e2e-%02d", index),
			Sender:         sender,
			SenderName:     senderName,
			Body:           fmt.Sprintf("Packaged native E2E message %02d", index),
			Timestamp:      started + int64(index)*int64(time.Minute/time.Millisecond),
			TimelineCursor: started + int64(index)*int64(time.Minute/time.Millisecond),
			Own:            own,
			Reactions:      map[string]int{},
			Reacted:        map[string]bool{},
		}
	}
	return HistoryPage{Messages: messages, Before: started, HasMore: true}
}

func (s *AppService) completeNativeE2E(marker string) bool {
	if s.smokeSnapshot == nil || !strings.HasPrefix(marker, nativeE2EMarker) {
		return false
	}
	outcome := strings.TrimPrefix(marker, nativeE2EMarker)
	var result error
	switch {
	case outcome == "pass" && s.nativeE2ESent.Load():
		result = nil
	case outcome == "pass":
		result = errors.New("packaged native E2E did not reach the message service")
	case strings.HasPrefix(outcome, "fail:"):
		detail, err := url.QueryUnescape(strings.TrimPrefix(outcome, "fail:"))
		if err != nil || detail == "" {
			detail = "unknown frontend assertion failure"
		}
		result = fmt.Errorf("packaged native E2E failed: %s", detail)
	default:
		result = errors.New("packaged native E2E returned an invalid completion marker")
	}
	select {
	case s.smokeSnapshot <- result:
	default:
	}
	return true
}
