package matrix

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"go.mau.fi/gomuks/pkg/hicli/database"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/id"

	"mychat/internal/testfs"
)

func searchTestDatabase(t testing.TB) *dbutil.Database {
	t.Helper()
	db, err := dbutil.NewWithDialect(filepath.Join(testfs.TempDir(t), "search.db"), "sqlite3-fk-wal")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if _, err = db.Exec(t.Context(), `CREATE TABLE timeline (
		rowid INTEGER PRIMARY KEY, room_id TEXT NOT NULL, event_rowid INTEGER UNIQUE NOT NULL
	)`); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestSearchTimelineCursorsPreserveRoomAndMissingEvents(t *testing.T) {
	db := searchTestDatabase(t)
	if _, err := db.Exec(t.Context(), `INSERT INTO timeline VALUES (-12, '!first', 3), (15, '!second', 4)`); err != nil {
		t.Fatal(err)
	}
	first := searchEventKey{roomID: "!first", eventRowID: 3}
	second := searchEventKey{roomID: "!second", eventRowID: 4}
	wrongRoom := searchEventKey{roomID: "!first", eventRowID: 4}
	missing := searchEventKey{roomID: "!second", eventRowID: 5}
	cursors, err := searchTimelineCursors(t.Context(), db, []searchEventKey{first, second, wrongRoom, missing})
	if err != nil {
		t.Fatal(err)
	}
	if len(cursors) != 2 || cursors[first] != -12 || cursors[second] != 15 || cursors[wrongRoom] != 0 || cursors[missing] != 0 {
		t.Fatalf("unexpected timeline cursors: %v", cursors)
	}
}

func TestHomeserverSearchParamsPreserveFiltersAndPagination(t *testing.T) {
	request := SearchRequest{
		Source:    SearchSourceHomeserver,
		Query:     "  lunch  ",
		RoomID:    "!room:example.org",
		Sender:    "@alice:example.org",
		Limit:     25,
		NextBatch: "next-page",
	}
	local, err := localSearchParams(request)
	if err != nil {
		t.Fatalf("localSearchParams() error = %v", err)
	}
	params := homeserverSearchParams(request, local)
	if params.SearchTerm != "lunch" || params.NextBatch != "next-page" || params.OrderBy != "recent" {
		t.Fatalf("homeserver search params = %+v", params)
	}
	if params.Filter == nil || params.Filter.Limit != 25 || len(params.Filter.Rooms) != 1 || params.Filter.Rooms[0].String() != "!room:example.org" || len(params.Filter.Senders) != 1 || params.Filter.Senders[0].String() != "@alice:example.org" {
		t.Fatalf("homeserver search filter = %+v", params.Filter)
	}
	if params.EventContext.BeforeLimit != homeserverSearchContextLimit || params.EventContext.AfterLimit != homeserverSearchContextLimit {
		t.Fatalf("homeserver search context = %+v", params.EventContext)
	}
	if params.Filter.Types != nil || params.Filter.NotRooms != nil || params.Filter.NotSenders != nil {
		t.Fatalf("homeserver search unexpectedly excludes rooms, senders, or event types: %+v", params.Filter)
	}
}

func TestSearchMessagesHomeserverUsesServerSearchAndReturnsContext(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/_matrix/client/v3/search" {
			t.Errorf("request = %s %s, want POST /_matrix/client/v3/search", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer test-token" {
			t.Errorf("Authorization = %q, want test bearer token", r.Header.Get("Authorization"))
		}
		if r.URL.Query().Get("next_batch") != "next-page" {
			t.Errorf("next_batch = %q, want next-page", r.URL.Query().Get("next_batch"))
		}
		var payload mautrix.ReqSearchWrapper
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Errorf("decode search request: %v", err)
			return
		}
		search := payload.SearchCategories.RoomEvents
		if search == nil || search.SearchTerm != "needle" || search.OrderBy != "recent" || search.Filter == nil || search.Filter.Limit != 20 {
			t.Errorf("search request = %+v", search)
			return
		}
		if len(search.Filter.Rooms) != 1 || search.Filter.Rooms[0].String() != "!room:example.org" || len(search.Filter.Senders) != 1 || search.Filter.Senders[0].String() != "@alice:example.org" {
			t.Errorf("search filters = %+v", search.Filter)
		}
		if search.EventContext.BeforeLimit == 0 || search.EventContext.AfterLimit == 0 {
			t.Errorf("event context = %+v, want surrounding events", search.EventContext)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"search_categories":{"room_events":{"count":2,"next_batch":"next-again","results":[{"rank":1,"result":{"room_id":"!room:example.org","event_id":"$match","sender":"@alice:example.org","origin_server_ts":2000,"type":"m.room.message","content":{"msgtype":"m.text","body":"needle result"}},"context":{"events_before":[{"room_id":"!room:example.org","event_id":"$before","sender":"@alice:example.org","origin_server_ts":1000,"type":"m.room.message","content":{"msgtype":"m.text","body":"before result"}}],"events_after":[{"room_id":"!room:example.org","event_id":"$after","sender":"@alice:example.org","origin_server_ts":3000,"type":"m.room.message","content":{"msgtype":"m.text","body":"after result"}}]}},{"rank":0.5,"result":{"room_id":"!room:example.org","event_id":"$outside","sender":"@alice:example.org","origin_server_ts":3000,"type":"m.room.message","content":{"msgtype":"m.text","body":"outside date range"}}}]}}}`)
	}))
	defer server.Close()

	client, err := NewWithLogOutput(filepath.Join(testfs.TempDir(t), "matrix.db"), io.Discard)
	if err != nil {
		t.Fatalf("NewWithLogOutput() error = %v", err)
	}
	t.Cleanup(func() { client.Close() })
	homeserverClient, err := mautrix.NewClient(server.URL, id.UserID("@me:example.org"), "test-token")
	if err != nil {
		t.Fatalf("mautrix.NewClient() error = %v", err)
	}
	client.engine.Client = homeserverClient

	page, err := client.SearchMessages(t.Context(), SearchRequest{
		Source:       SearchSourceHomeserver,
		Query:        "needle",
		RoomID:       "!room:example.org",
		Sender:       "@alice:example.org",
		MinTimestamp: 1500,
		MaxTimestamp: 2500,
		Limit:        20,
		NextBatch:    "next-page",
	})
	if err != nil {
		t.Fatalf("SearchMessages() error = %v", err)
	}
	if page.NextBatch != "next-again" || len(page.Results) != 1 {
		t.Fatalf("SearchMessages() = %+v", page)
	}
	result := page.Results[0]
	if result.RoomID != "!room:example.org" || result.Message.ID != "$match" || result.Message.Body != "needle result" {
		t.Fatalf("search result = %+v", result)
	}
	if len(result.Context) != 3 || result.Context[0].ID != "$before" || result.Context[1].ID != "$match" || result.Context[2].ID != "$after" {
		t.Fatalf("search context = %+v, want before/match/after", result.Context)
	}
	if result.Message.Timestamp.UnixMilli() < 1500 || result.Message.Timestamp.UnixMilli() > 2500 {
		t.Fatalf("search result timestamp = %d, outside requested date range", result.Message.Timestamp.UnixMilli())
	}
	if !strings.Contains(result.Context[0].Body, "before") || !strings.Contains(result.Context[2].Body, "after") {
		t.Fatalf("search context messages = %+v", result.Context)
	}
}

func BenchmarkSearchTimelineCursors(b *testing.B) {
	db := searchTestDatabase(b)
	keys := make([]searchEventKey, 50)
	for index := range keys {
		rowID := database.EventRowID(index + 1)
		keys[index] = searchEventKey{roomID: "!room", eventRowID: rowID}
		if _, err := db.Exec(b.Context(), `INSERT INTO timeline VALUES (?, ?, ?)`, rowID, keys[index].roomID, rowID); err != nil {
			b.Fatal(err)
		}
	}
	b.Run("per result", func(b *testing.B) {
		for b.Loop() {
			for _, key := range keys {
				var cursor database.TimelineRowID
				if err := db.QueryRow(b.Context(), `SELECT rowid FROM timeline WHERE room_id = ? AND event_rowid = ?`, key.roomID, key.eventRowID).Scan(&cursor); err != nil {
					b.Fatal(err)
				}
			}
		}
	})
	b.Run("per page", func(b *testing.B) {
		for b.Loop() {
			if _, err := searchTimelineCursors(b.Context(), db, keys); err != nil {
				b.Fatal(err)
			}
		}
	})
}
