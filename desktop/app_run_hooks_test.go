package desktop

import "testing"

func TestTrayUnreadCountSkipsGroupChats(t *testing.T) {
	rooms := []Room{
		{ID: "!direct", Direct: true, Unread: 2},
		{ID: "!group", Direct: false, Unread: 5},
		{ID: "!instagram-group", Direct: false, Bridge: "IG", Unread: 3},
		{ID: "!quiet", Direct: true, Unread: 0},
	}
	if got := trayUnreadCount(rooms); got != 5 {
		t.Fatalf("trayUnreadCount() = %d, want 5", got)
	}
}

func TestCloseHidesToTrayDefaultsOnWithMenuBarIcon(t *testing.T) {
	cases := []struct {
		name   string
		values map[string]any
		want   bool
	}{
		{name: "unset preferences hide to tray", values: map[string]any{}, want: true},
		{name: "explicitly disabled closes the window", values: map[string]any{"window.minimize_to_tray": false}, want: false},
		{name: "hidden menu bar icon closes the window", values: map[string]any{"window.menu_bar_icon": false}, want: false},
		{name: "enabled minimize with menu bar icon hides", values: map[string]any{"window.minimize_to_tray": true, "window.menu_bar_icon": true}, want: true},
	}
	for _, tc := range cases {
		if got := closeHidesToTray(tc.values); got != tc.want {
			t.Errorf("%s: closeHidesToTray() = %v, want %v", tc.name, got, tc.want)
		}
	}
}
