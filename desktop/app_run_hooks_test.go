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
