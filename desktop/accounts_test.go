package desktop

import (
	"encoding/json"
	"path/filepath"
	"reflect"
	"testing"

	"mychat/matrix"
)

func TestAccountRegistryPersistsSingleAccount(t *testing.T) {
	path := filepath.Join(t.TempDir(), "accounts.json")
	registry, err := newAccountRegistry(path)
	if err != nil {
		t.Fatal(err)
	}
	first := AccountSummary{ID: "primary", Profile: AccountProfile{UserID: "@one:example.org", Homeserver: "https://example.org"}}
	if err = registry.Upsert(first); err != nil {
		t.Fatal(err)
	}
	if err = registry.SetActive(first.ID); err != nil {
		t.Fatal(err)
	}
	second := AccountSummary{ID: "account-two", Profile: AccountProfile{UserID: "@two:example.net", Homeserver: "https://example.net"}}
	if err = registry.Upsert(second); err == nil {
		t.Fatal("registry accepted a second account")
	}
	if err = registry.SetActive(second.ID); err == nil {
		t.Fatal("registry switched to a second account")
	}

	reloaded, err := newAccountRegistry(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := reloaded.All(); !reflect.DeepEqual(got, []AccountSummary{first}) {
		t.Fatalf("accounts = %#v, want only %#v", got, first)
	}
	if got := reloaded.ActiveID(); got != first.ID {
		t.Fatalf("active account = %q, want %q", got, first.ID)
	}
}

func TestAccountRegistryRejectsUnknownActiveAccount(t *testing.T) {
	registry, err := newAccountRegistry(filepath.Join(t.TempDir(), "accounts.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = registry.SetActive("unknown"); err == nil {
		t.Fatal("SetActive accepted an unknown account")
	}
}

func TestMapAccountUpdatePreservesBackgroundNotificationOwnership(t *testing.T) {
	update := mapAccountUpdate(matrix.Update{
		Notifications: []matrix.Notification{{RoomID: "!room:example.org", Body: "hello", Category: "direct"}},
	}, "second", map[string]any{"notifications.privacy": "Hidden content", "sounds.effects": "Incoming and sent messages", "ai.endpoint": "private"})
	if update.AccountID != "second" || len(update.Notifications) != 1 || update.Notifications[0].AccountID != "second" {
		t.Fatalf("background account ownership lost: %+v", update)
	}
	if update.NotificationPreferences["notifications.privacy"] != "Hidden content" {
		t.Fatal("notification privacy preference lost")
	}
	if update.NotificationPreferences["sounds.effects"] != "Incoming and sent messages" {
		t.Fatal("sound effects preference lost")
	}
	if _, exists := update.NotificationPreferences["ai.endpoint"]; exists {
		t.Fatal("unrelated preferences included in notification update")
	}
}

func TestMapAccountUpdateSerializesEmptyNotificationPreferences(t *testing.T) {
	update := mapAccountUpdate(matrix.Update{}, "second", nil)
	data, err := json.Marshal(update)
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]json.RawMessage
	if err = json.Unmarshal(data, &payload); err != nil {
		t.Fatal(err)
	}
	if string(payload["notificationPreferences"]) != "{}" {
		t.Fatalf("empty account preferences omitted from update: %s", data)
	}
}
