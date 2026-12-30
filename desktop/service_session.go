package desktop

import (
	"errors"
	"log"
	"mychat/logging"
	sharedpreferences "mychat/preferences"
	"strings"
	"time"
)

func (s *AppService) Snapshot() (Snapshot, error) {
	finishTotal := logging.StartTiming("AppService.Snapshot")
	defer finishTotal()
	if s.smokeSnapshot != nil {
		return s.nativeE2ESnapshot(), nil
	}
	client, err := s.requireClient()
	if err != nil {
		return Snapshot{}, err
	}
	finishWait := logging.StartTiming("Snapshot.WaitForCache")
	if err := client.WaitForCache(s.ctx); err != nil {
		finishWait()
		return Snapshot{}, err
	}
	finishWait()
	profile := client.Profile()
	pendingEvents, err := client.PendingEvents(s.ctx)
	if err != nil {
		return Snapshot{}, err
	}
	preferences := s.preferenceValues()
	finishRooms := logging.StartTiming("Snapshot.client.Rooms")
	rooms := mapRoomsWithPreferences(client.Rooms(), preferences)
	finishRooms()
	tagRooms(rooms, s.currentAccountID())
	return Snapshot{
		AccountID:             s.currentAccountID(),
		LoggedIn:              client.IsLoggedIn(),
		NeedsVerification:     client.NeedsVerification(),
		Verification:          mapVerification(client.Verification()),
		SyncReady:             client.SyncReady(),
		ConnectionState:       string(client.ConnectionState()),
		PendingEvents:         pendingEvents,
		SlidingSyncListCounts: client.SlidingSyncListCounts(),
		Profile: AccountProfile{
			UserID:      profile.UserID,
			DisplayName: profile.DisplayName,
			Homeserver:  profile.Homeserver,
			DeviceID:    profile.DeviceID,
			AvatarURI:   profile.AvatarURI,
			Verified:    profile.Verified,
		},
		Rooms:       rooms,
		Invites:     mapInvites(client.Invites()),
		Preferences: preferences,
	}, nil
}

func (s *AppService) preferenceValues() map[string]any {
	return s.preferenceValuesForAccount(s.currentAccountID())
}

func (s *AppService) preferenceValuesForAccount(accountID string) map[string]any {
	if s.sharedPreferences != nil {
		values, err := s.sharedPreferences.Snapshot(accountID)
		if err != nil {
			log.Printf("read shared preferences: %v", err)
			return map[string]any{}
		}
		return values
	}
	if s.preferences != nil {
		return s.preferences.All()
	}
	return map[string]any{}
}

func (s *AppService) setPreference(key string, value any) error {
	if s.sharedPreferences != nil {
		if sharedpreferences.IsAccountKey(key) {
			return s.sharedPreferences.SetAccount(s.currentAccountID(), key, value)
		}
		return s.sharedPreferences.SetGlobal(key, value)
	}
	if s.preferences == nil {
		return errors.New("preference store is unavailable")
	}
	return s.preferences.Set(key, value)
}

func (s *AppService) startPreferencePump(emit func(Snapshot), emitDelta func(PreferenceDelta)) {
	if s.sharedPreferences == nil || emit == nil {
		return
	}
	changes, unsubscribe := s.sharedPreferences.Subscribe(8)
	s.preferencesUnsubscribe = unsubscribe
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		for {
			select {
			case <-s.ctx.Done():
				return
			case change, ok := <-changes:
				if !ok || s.ctx.Err() != nil {
					return
				}
				accountID := s.currentAccountID()
				if emitDelta != nil && len(change.Changed) > 0 && (change.AccountID == "" || change.AccountID == accountID) {
					emitDelta(PreferenceDelta{AccountID: accountID, Preferences: change.Changed})
					continue
				}
				state, err := s.Snapshot()
				if err != nil {
					log.Printf("build preference update: %v", err)
					continue
				}
				emit(state)
			}
		}
	}()
}

func (s *AppService) Login(homeserver, username, password string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.Login(s.ctx, homeserver, username, password)
}

func (s *AppService) Verify(recoveryKey string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.Verify(s.ctx, recoveryKey)
}

// StartSessionVerification asks the account's other sessions to compare emoji with this one.
func (s *AppService) StartSessionVerification() error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.StartSelfVerification(s.ctx)
}

func (s *AppService) AcceptSessionVerification() error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.AcceptVerification(s.ctx)
}

func (s *AppService) ConfirmSessionVerification() error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.ConfirmVerification(s.ctx)
}

// CancelSessionVerification stops the current verification, or dismisses it once finished.
func (s *AppService) CancelSessionVerification(mismatch bool) error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.CancelVerification(s.ctx, mismatch)
}

func (s *AppService) History(roomID string, before int64) (HistoryPage, error) {
	if s.smokeSnapshot != nil {
		return s.nativeE2EHistory(roomID, before), nil
	}
	initialLimit := 100
	if before == 0 {
		initialLimit = initialHistoryLimitFor(s.preferenceValues())
	}
	client, err := s.requireClient()
	if err != nil {
		return HistoryPage{}, err
	}
	page, err := client.HistoryPageWithLimit(s.ctx, roomID, before, initialLimit)
	if err != nil {
		return HistoryPage{}, err
	}
	return HistoryPage{
		Messages: mapMessages(page.Messages),
		Before:   page.Before,
		HasMore:  page.HasMore,
	}, nil
}

func (s *AppService) SendMessage(roomID, text string) error {
	if s.smokeSnapshot != nil {
		if roomID == "" || strings.TrimSpace(text) == "" {
			return errors.New("native E2E send was incomplete")
		}
		s.nativeE2ESent.Store(true)
		return nil
	}
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.SendMessage(s.ctx, roomID, text)
}

func (s *AppService) SendMessageWithMentions(roomID, text string, userIDs []string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.SendMessageWithMentions(s.ctx, roomID, text, userIDs)
}

func (s *AppService) SendReply(roomID, text, replyTo string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.SendReply(s.ctx, roomID, text, replyTo)
}

func (s *AppService) SendReplyWithMentions(roomID, text, replyTo string, userIDs []string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.SendReplyWithMentions(s.ctx, roomID, text, replyTo, userIDs)
}

// ThreadMessages returns a thread's root and replies, oldest first.
func (s *AppService) ThreadMessages(roomID, rootID string) ([]Message, error) {
	client := s.currentClient()
	if client == nil {
		return nil, errNoActiveAccount
	}
	messages, err := client.ThreadMessages(s.ctx, roomID, rootID)
	if err != nil {
		return nil, err
	}
	return mapMessages(messages), nil
}

func (s *AppService) SendThreadReply(roomID, text, rootID string) error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.SendThreadReply(s.ctx, roomID, text, rootID)
}

func (s *AppService) SendThreadReplyWithMentions(roomID, text, rootID string, userIDs []string) error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.SendThreadReplyWithMentions(s.ctx, roomID, text, rootID, userIDs)
}

// ForwardMedia copies a cached image, video, audio, or file event into another room.
func (s *AppService) ForwardMedia(sourceRoomID, eventID, targetRoomID, filename string) error {
	client := s.currentClient()
	if client == nil {
		return errNoActiveAccount
	}
	return client.ForwardMedia(s.ctx, sourceRoomID, eventID, targetRoomID, filename)
}

func (s *AppService) EditMessage(roomID, text, eventID string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.EditMessage(s.ctx, roomID, text, eventID)
}

func (s *AppService) EditMessageWithMentions(roomID, text, eventID string, userIDs []string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.EditMessageWithMentions(s.ctx, roomID, text, eventID, userIDs)
}

func (s *AppService) React(roomID, eventID, emoji string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.React(s.ctx, roomID, eventID, emoji)
}

func (s *AppService) RemoveReaction(roomID, eventID, emoji string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.RemoveReaction(s.ctx, roomID, eventID, emoji)
}

func (s *AppService) RedactMessage(roomID, eventID string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.RedactMessage(s.ctx, roomID, eventID)
}

func (s *AppService) RetryMessage(transactionID string) error {
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.RetryMessage(s.ctx, transactionID)
}

func (s *AppService) MarkRead(roomID, eventID string) error {
	if s.smokeSnapshot != nil {
		return nil
	}
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.MarkRead(s.ctx, roomID, eventID)
}

func (s *AppService) MarkUnread(roomID string) error {
	if s.smokeSnapshot != nil {
		return nil
	}
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.MarkUnread(s.ctx, roomID)
}

func (s *AppService) SetTyping(roomID string, timeoutMilliseconds int64) error {
	if s.smokeSnapshot != nil {
		return nil
	}
	client, err := s.requireClient()
	if err != nil {
		return err
	}
	return client.SetTyping(s.ctx, roomID, time.Duration(timeoutMilliseconds)*time.Millisecond)
}

type MessageSearchRequest struct {
	Source       string `json:"source"`
	Query        string `json:"query"`
	RoomID       string `json:"roomID"`
	Sender       string `json:"sender"`
	MinTimestamp int64  `json:"minTimestamp"`
	MaxTimestamp int64  `json:"maxTimestamp"`
	Limit        int    `json:"limit"`
	NextBatch    string `json:"nextBatch"`
}

type MessageSearchResult struct {
	RoomID  string    `json:"roomID"`
	Message Message   `json:"message"`
	Context []Message `json:"context,omitempty"`
}

type MessageSearchPage struct {
	Results   []MessageSearchResult `json:"results"`
	NextBatch string                `json:"nextBatch"`
}
