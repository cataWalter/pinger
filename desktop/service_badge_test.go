package desktop

import "testing"

func TestBadgeCountLabel(t *testing.T) {
	tests := []struct {
		count int
		want  string
	}{
		{count: -1, want: ""},
		{count: 0, want: ""},
		{count: 1, want: "1"},
		{count: 99, want: "99"},
		{count: 100, want: "99+"},
		{count: 250, want: "99+"},
	}
	for _, tt := range tests {
		if got := badgeCountLabel(tt.count); got != tt.want {
			t.Errorf("badgeCountLabel(%d) = %q, want %q", tt.count, got, tt.want)
		}
	}
}

func TestSetNeedsReplyBadgeWithoutDockServiceIsNoop(t *testing.T) {
	s := &AppService{}
	if err := s.SetNeedsReplyBadge(5); err != nil {
		t.Fatalf("SetNeedsReplyBadge() error = %v, want nil", err)
	}
	if err := s.SetNeedsReplyBadge(0); err != nil {
		t.Fatalf("SetNeedsReplyBadge(0) error = %v, want nil", err)
	}
}
