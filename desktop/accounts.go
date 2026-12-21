package desktop

import (
	"fmt"
	"mychat/matrix"
	"path/filepath"
	"strings"
)

const primaryAccountID = "primary"

// initializeAccounts migrates any legacy multi-account layout, then opens the primary account's database.
func (s *AppService) initializeAccounts(dataDir, mediaCacheRoot string) error {
	s.accountMu.Lock()
	s.dataDir = dataDir
	s.mediaCacheRoot = mediaCacheRoot
	s.accountMu.Unlock()
	if err := s.migrateLegacyAccounts(dataDir, mediaCacheRoot); err != nil {
		return err
	}
	client, err := matrix.New(filepath.Join(dataDir, "matrix.db"))
	if err != nil {
		return fmt.Errorf("open account: %w", err)
	}
	if mediaCacheRoot != "" {
		client.SetMediaCacheDir(mediaCacheRoot)
	}
	s.accountMu.Lock()
	s.client = client
	s.accountMu.Unlock()
	return nil
}

func (s *AppService) currentClient() *matrix.Client {
	s.accountMu.RLock()
	defer s.accountMu.RUnlock()
	return s.client
}

// requireClient returns the active client, or errNoActiveAccount when none is set.
func (s *AppService) requireClient() (*matrix.Client, error) {
	client := s.currentClient()
	if client == nil {
		return nil, errNoActiveAccount
	}
	return client, nil
}

func (s *AppService) currentAccountID() string {
	return primaryAccountID
}

func mapAccountUpdate(update matrix.Update, accountID string, preferences map[string]any) Update {
	mapped := mapUpdate(update, preferences)
	mapped.AccountID = accountID
	mapped.NotificationPreferences = make(map[string]any)
	for key, value := range preferences {
		if strings.HasPrefix(key, "notifications.") || strings.HasPrefix(key, "room.muted.") || key == "sounds.effects" {
			mapped.NotificationPreferences[key] = value
		}
	}
	tagRooms(mapped.Rooms, accountID)
	tagNotifications(mapped.Notifications, accountID)
	return mapped
}
