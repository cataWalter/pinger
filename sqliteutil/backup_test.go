package sqliteutil

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	_ "github.com/mattn/go-sqlite3"

	"mychat/internal/testfs"
)

func TestFileURI(t *testing.T) {
	tests := []struct {
		name string
		path string
		want string
	}{
		{
			name: "posix path",
			path: "/tmp/pinger/matrix.db",
			want: "file:///tmp/pinger/matrix.db",
		},
		{
			name: "posix path with spaces and special chars",
			path: "/tmp/my app/data#1.db",
			want: "file:///tmp/my%20app/data%231.db",
		},
		{
			name: "relative path gets leading slash",
			path: "dir/matrix.db",
			want: "file:///dir/matrix.db",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := fileURI(test.path); got != test.want {
				t.Fatalf("fileURI(%q) = %q, want %q", test.path, got, test.want)
			}
		})
	}
}

func TestBackupIncludesCommittedWALData(t *testing.T) {
	dir := testfs.TempDir(t)
	sourcePath := filepath.Join(dir, "source.db")
	destPath := filepath.Join(dir, "backup.db")

	sourceDB, err := sql.Open("sqlite3", sourcePath+"?_journal_mode=WAL")
	if err != nil {
		t.Fatalf("open source: %v", err)
	}
	if _, err := sourceDB.Exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, body TEXT)`); err != nil {
		_ = sourceDB.Close()
		t.Fatalf("create table: %v", err)
	}
	if _, err := sourceDB.Exec(`INSERT INTO messages (id, body) VALUES (1, 'hello'), (2, 'wal row')`); err != nil {
		_ = sourceDB.Close()
		t.Fatalf("insert rows: %v", err)
	}
	// Keep sourceDB open so committed WAL pages remain in the WAL file while backing up.
	t.Cleanup(func() { _ = sourceDB.Close() })

	if err := Backup(sourcePath, destPath); err != nil {
		t.Fatalf("Backup() error = %v", err)
	}
	assertBackedUpMessages(t, destPath, []string{"hello", "wal row"})
}

func TestBackupReadOnlyCopiesWithoutModifyingSource(t *testing.T) {
	dir := testfs.TempDir(t)
	sourcePath := filepath.Join(dir, "legacy.db")
	destPath := filepath.Join(dir, "legacy-copy.db")

	sourceDB, err := sql.Open("sqlite3", sourcePath)
	if err != nil {
		t.Fatalf("open source: %v", err)
	}
	if _, err := sourceDB.Exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO messages (id, body) VALUES (1, 'legacy')`); err != nil {
		_ = sourceDB.Close()
		t.Fatalf("seed source: %v", err)
	}
	if err := sourceDB.Close(); err != nil {
		t.Fatalf("close source: %v", err)
	}

	if err := BackupReadOnly(sourcePath, destPath); err != nil {
		t.Fatalf("BackupReadOnly() error = %v", err)
	}
	assertBackedUpMessages(t, destPath, []string{"legacy"})
}

func TestBackupReadOnlyFailsForMissingSource(t *testing.T) {
	dir := testfs.TempDir(t)
	sourcePath := filepath.Join(dir, "missing.db")
	destPath := filepath.Join(dir, "dest.db")

	err := BackupReadOnly(sourcePath, destPath)
	if err == nil {
		t.Fatal("expected error for missing source database")
	}
	if !strings.Contains(err.Error(), "read source database") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func assertBackedUpMessages(t *testing.T, dbPath string, want []string) {
	t.Helper()
	db, err := sql.Open("sqlite3", dbPath)
	if err != nil {
		t.Fatalf("open backup: %v", err)
	}
	defer func() { _ = db.Close() }()

	rows, err := db.Query(`SELECT body FROM messages ORDER BY id`)
	if err != nil {
		t.Fatalf("query backup: %v", err)
	}
	defer func() { _ = rows.Close() }()

	var got []string
	for rows.Next() {
		var body string
		if err := rows.Scan(&body); err != nil {
			t.Fatalf("scan row: %v", err)
		}
		got = append(got, body)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows error: %v", err)
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("row %d = %q, want %q", i, got[i], want[i])
		}
	}
}
