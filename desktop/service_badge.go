package desktop

import "strconv"

// badgeCountLabel returns the dock/taskbar badge text for a count, capped at 99+.
// An empty label means the badge should be removed.
func badgeCountLabel(count int) string {
	switch {
	case count <= 0:
		return ""
	case count > 99:
		return "99+"
	default:
		return strconv.Itoa(count)
	}
}

// SetNeedsReplyBadge updates the dock/taskbar badge with the number of chats in Needs reply.
func (s *AppService) SetNeedsReplyBadge(count int) error {
	if s.dockService == nil {
		return nil
	}
	label := badgeCountLabel(count)
	if label == "" {
		return s.dockService.RemoveBadge()
	}
	return s.dockService.SetBadge(label)
}
