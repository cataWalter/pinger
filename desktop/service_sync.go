package desktop

import (
	"context"
	"errors"
	"log"
	"mychat/logging"
	"mychat/matrix"
	"net/http"
	"os"
)

// notificationAvatarFile writes the sender avatar to a temp file for a native alert.
// It returns an empty path when no avatar can be used; the alert is still sent without it.
// The returned cleanup removes the temp file and must run after the alert is sent.
func (s *AppService) notificationAvatarFile(accountID, mxc string) (string, func()) {
	noop := func() {}
	if accountID == "" || mxc == "" || accountID != s.currentAccountID() {
		return "", noop
	}
	client := s.currentClient()
	if client == nil {
		return "", noop
	}
	ctx, cancel := context.WithTimeout(context.Background(), notificationAvatarTimeout)
	defer cancel()
	data, err := client.DownloadAvatar(ctx, mxc)
	if err != nil {
		logging.For("service").Warn().Err(err).Msg("could not load sender avatar for notification")
		return "", noop
	}
	ext := notificationAvatarExtension(data)
	if ext == "" || len(data) > notificationAvatarMaxBytes {
		return "", noop
	}
	file, err := os.CreateTemp("", "pinger-avatar-*"+ext)
	if err != nil {
		logging.For("service").Warn().Err(err).Msg("could not create sender avatar file for notification")
		return "", noop
	}
	path := file.Name()
	cleanup := func() { _ = os.Remove(path) }
	_, writeErr := file.Write(data)
	if err = errors.Join(writeErr, file.Close()); err != nil {
		cleanup()
		logging.For("service").Warn().Err(err).Msg("could not write sender avatar file for notification")
		return "", noop
	}
	return path, cleanup
}

// notificationAvatarExtension returns the file extension for image types native alerts accept, or an empty string.
func notificationAvatarExtension(data []byte) string {
	switch http.DetectContentType(data) {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/gif":
		return ".gif"
	default:
		return ""
	}
}

// ensureNotificationPermission prompts once so alerts work without flipping the settings toggle.
func (s *AppService) ensureNotificationPermission() (bool, error) {
	s.permissionMu.Lock()
	defer s.permissionMu.Unlock()
	if s.notifier.Permission() == "granted" {
		return true, nil
	}
	permission, err := s.notifier.RequestPermission()
	return permission == "granted", err
}

func (s *AppService) Logout() error {
	client := s.currentClient()
	if client == nil {
		return errors.New("no active account to log out")
	}
	if !s.loggingOut.CompareAndSwap(false, true) {
		return errors.New("logout is already in progress")
	}
	if err := client.Logout(s.ctx); err != nil {
		s.loggingOut.Store(false)
		return err
	}
	s.mediaCacheEpoch.Add(1)
	s.stagedDrops.Clear()
	if s.quit != nil {
		s.quit()
	}
	return nil
}

func (s *AppService) startEventPump(emit func(Update)) {
	s.accountMu.Lock()
	s.emitUpdate = emit
	s.accountMu.Unlock()
	client := s.currentClient()
	accountID := s.currentAccountID()
	if client == nil || s.ctx.Err() != nil {
		return
	}
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		for {
			select {
			case <-s.ctx.Done():
				return
			case update, ok := <-client.Events():
				if !ok || s.ctx.Err() != nil {
					return
				}
				if accountID != s.currentAccountID() || client != s.currentClient() {
					return
				}
				if update.Error != "" {
					logging.For("service").Warn().
						Str("connection_state", string(update.ConnectionState)).
						Str("detail", update.Error).
						Msg("Matrix update reported an error")
				}
				emit(mapAccountUpdate(update, accountID, s.preferenceValuesForAccount(accountID)))
			}
		}
	}()
}

func (s *AppService) startSync() {
	client := s.currentClient()
	accountID := s.currentAccountID()
	if client == nil || !client.IsLoggedIn() || s.ctx.Err() != nil {
		return
	}
	s.enforceMediaCachePolicyAsync()
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		if err := client.StartWithRetry(s.ctx); err != nil && s.ctx.Err() == nil {
			if accountID != s.currentAccountID() || client != s.currentClient() {
				return
			}
			s.accountMu.RLock()
			emit := s.emitUpdate
			s.accountMu.RUnlock()
			if emit != nil {
				emit(Update{AccountID: accountID, Error: err.Error(), ConnectionState: string(matrix.StateOffline)})
			}
		}
	}()
}

func (s *AppService) close() {
	s.cancel()
	s.stagedDrops.Clear()
	s.imageEngine.Stop()
	s.workers.Wait()
	if err := s.cleanupUncommittedProfileRestore(); err != nil {
		log.Printf("clean up staged profile restore: %v", err)
	}
	s.closeLocalAIChatStore()
	if s.preferencesUnsubscribe != nil {
		s.preferencesUnsubscribe()
		s.preferencesUnsubscribe = nil
	}
	if s.sharedPreferences != nil {
		if err := s.sharedPreferences.Close(); err != nil {
			log.Printf("close shared preferences: %v", err)
		}
	}
}

func mapRooms(rooms []matrix.Room) []Room {
	mapped := make([]Room, 0, len(rooms))
	for _, room := range rooms {
		lastEventSeenAt := int64(0)
		if !room.LastEventSeenAt.IsZero() {
			lastEventSeenAt = room.LastEventSeenAt.UnixMilli()
		}
		mapped = append(mapped, Room{
			ID:              room.ID,
			Name:            room.Name,
			Topic:           room.Topic,
			Avatar:          room.Avatar,
			Preview:         room.Preview,
			LastSeen:        room.LastSeen.UnixMilli(),
			Direct:          room.Direct,
			Favorite:        room.Favorite,
			Muted:           room.Muted,
			Unread:          room.Unread,
			MarkedUnread:    room.MarkedUnread,
			Mentions:        room.Mentions,
			Unanswered:      room.Unanswered,
			NeedsReply:      room.NeedsReply,
			LastEventID:     room.LastEventID,
			LastEventSender: room.LastEventSender,
			LastEventAt:     room.LastEventAt.UnixMilli(),
			LastEventSeenAt: lastEventSeenAt,
			Bridge:          room.Bridge,
		})
	}
	return mapped
}
