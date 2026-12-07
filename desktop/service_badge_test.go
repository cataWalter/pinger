package desktop

import "testing"

func TestUnreadBadgeLabel(t *testing.T) {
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
		if got := unreadBadgeLabel(tt.count); got != tt.want {
			t.Errorf("unreadBadgeLabel(%d) = %q, want %q", tt.count, got, tt.want)
		}
	}
}

func TestSetUnreadBadgeWithoutDockServiceIsNoop(t *testing.T) {
	s := &AppService{}
	if err := s.SetUnreadBadge(5); err != nil {
		t.Fatalf("SetUnreadBadge() error = %v, want nil", err)
	}
	if err := s.SetUnreadBadge(0); err != nil {
		t.Fatalf("SetUnreadBadge(0) error = %v, want nil", err)
	}
}
