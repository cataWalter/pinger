package desktop

import "strconv"

// unreadBadgeLabel returns the dock/taskbar badge text for an unread count.
// An empty label means the badge should be removed.
func unreadBadgeLabel(count int) string {
	switch {
	case count <= 0:
		return ""
	case count > 99:
		return "99+"
	default:
		return strconv.Itoa(count)
	}
}

// SetUnreadBadge updates the dock/taskbar badge with the unread message count.
func (s *AppService) SetUnreadBadge(count int) error {
	if s.dockService == nil {
		return nil
	}
	label := unreadBadgeLabel(count)
	if label == "" {
		return s.dockService.RemoveBadge()
	}
	return s.dockService.SetBadge(label)
}
