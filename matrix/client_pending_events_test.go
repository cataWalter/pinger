package matrix

import (
	"context"
	"encoding/json"
	"testing"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func TestPendingEventsCountsOnlyUnsentLocalEchoes(t *testing.T) {
	client, err := New(testfs.TempDir(t) + "/matrix.db")
	if err != nil {
		t.Fatalf("create client: %v", err)
	}
	defer client.Close()

	ctx := context.Background()
	roomID := id.RoomID("!pending:example.org")
	if err = client.engine.DB.Room.CreateRow(ctx, roomID); err != nil {
		t.Fatalf("create room: %v", err)
	}

	events := []*database.Event{
		{RoomID: roomID, ID: "~pending-1", Sender: "@me:example.org", Type: event.EventMessage.Type, Content: json.RawMessage(`{"msgtype":"m.text","body":"one"}`), SendError: "not sent"},
		{RoomID: roomID, ID: "~pending-2", Sender: "@me:example.org", Type: event.EventMessage.Type, Content: json.RawMessage(`{"msgtype":"m.text","body":"two"}`), SendError: "not sent"},
		{RoomID: roomID, ID: "$confirmed", Sender: "@me:example.org", Type: event.EventMessage.Type, Content: json.RawMessage(`{"msgtype":"m.text","body":"sent"}`), SendError: "not sent"},
		{RoomID: roomID, ID: "~failed", Sender: "@me:example.org", Type: event.EventMessage.Type, Content: json.RawMessage(`{"msgtype":"m.text","body":"failed"}`), SendError: "M_FORBIDDEN: denied"},
		{RoomID: roomID, ID: "~reaction", Sender: "@me:example.org", Type: event.EventReaction.Type, Content: json.RawMessage(`{"m.relates_to":{"rel_type":"m.annotation","event_id":"$confirmed","key":"👍"}}`), SendError: "not sent"},
	}
	for _, evt := range events {
		evt.Unsigned = json.RawMessage(`{}`)
		if _, err = client.engine.DB.Event.Insert(ctx, evt); err != nil {
			t.Fatalf("insert event %s: %v", evt.ID, err)
		}
	}

	got, err := client.PendingEvents(ctx)
	if err != nil {
		t.Fatalf("PendingEvents() error: %v", err)
	}
	if got != 2 {
		t.Fatalf("PendingEvents() = %d, want 2", got)
	}
}
