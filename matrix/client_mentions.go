package matrix

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

const roomMentionTarget = "@room"

func isMentionableUserID(raw string) (id.UserID, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.EqualFold(trimmed, roomMentionTarget) {
		return "", false
	}
	uid := id.UserID(trimmed)
	if _, _, err := uid.ParseAndValidateStrict(); err == nil {
		return uid, true
	}
	localpart, _, err := uid.ParseAndValidateRelaxed()
	if err != nil || localpart == "" {
		return "", false
	}
	for _, r := range localpart {
		if unicode.IsSpace(r) || unicode.IsControl(r) {
			return "", false
		}
	}
	return uid, true
}

// mentionsForTargets accepts valid Matrix user IDs (strict or historical localparts without whitespace)
// as well as the special "@room" target, deduplicating repeated IDs.
func mentionsForTargets(targets []string) *event.Mentions {
	mentions := &event.Mentions{}
	seen := make(map[id.UserID]struct{}, len(targets))
	for _, raw := range targets {
		trimmed := strings.TrimSpace(raw)
		if strings.EqualFold(trimmed, roomMentionTarget) {
			mentions.Room = true
			continue
		}
		uid, ok := isMentionableUserID(trimmed)
		if !ok {
			continue
		}
		if _, dup := seen[uid]; dup {
			continue
		}
		seen[uid] = struct{}{}
		mentions.UserIDs = append(mentions.UserIDs, uid)
	}
	if !mentions.Room && len(mentions.UserIDs) == 0 {
		return nil
	}
	return mentions
}

func safeMatrixToURL(uid id.UserID) string {
	raw := uid.URI().MatrixToURL()
	raw = strings.ReplaceAll(raw, "(", "%28")
	raw = strings.ReplaceAll(raw, ")", "%29")
	return raw
}

func escapeMarkdownMentionLabel(label string) string {
	var b strings.Builder
	b.Grow(len(label))
	for _, r := range label {
		switch r {
		case '\\', '`', '*', '_', '[', ']', '(', ')', '~', '|', '$':
			b.WriteByte('\\')
			b.WriteRune(r)
		case '<':
			b.WriteString("&lt;")
		case '>':
			b.WriteString("&gt;")
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

func markdownMentionLink(label string, uid id.UserID) string {
	return fmt.Sprintf("[%s](%s)", escapeMarkdownMentionLabel(label), safeMatrixToURL(uid))
}

func hasRawFormatCommand(text string) bool {
	rest := text
	for strings.HasPrefix(rest, "/") {
		spaceIdx := strings.IndexByte(rest, ' ')
		if spaceIdx == -1 {
			break
		}
		cmd := strings.ToLower(rest[:spaceIdx])
		switch cmd {
		case "/plain", "/html", "/rawinputbody":
			return true
		case "/timestamp":
			parts := strings.SplitN(rest, " ", 3)
			if len(parts) != 3 {
				return false
			}
			rest = parts[2]
		case "/unencrypted", "/me", "/notice":
			rest = rest[spaceIdx+1:]
		default:
			return false
		}
	}
	return false
}

func textLinksUserID(text string, uid id.UserID) bool {
	if strings.Contains(text, safeMatrixToURL(uid)) {
		return true
	}
	if url := uid.URI().MatrixToURL(); strings.Contains(text, url) {
		return true
	}
	return strings.Contains(text, "https://matrix.to/#/"+string(uid))
}

type mentionCandidate struct {
	token      string
	lowerToken string
	uid        id.UserID
}

func (c *Client) linkifyUnlinkedMentions(ctx context.Context, roomID, text string, mentions *event.Mentions) string {
	if mentions == nil || len(mentions.UserIDs) == 0 || hasRawFormatCommand(text) {
		return text
	}
	unlinked := make([]id.UserID, 0, len(mentions.UserIDs))
	for _, uid := range mentions.UserIDs {
		if !textLinksUserID(text, uid) {
			unlinked = append(unlinked, uid)
		}
	}
	if len(unlinked) == 0 {
		return text
	}
	memberNames := c.cachedMemberDisplayNames(ctx, roomID, unlinked)
	return linkifyMentions(text, unlinked, memberNames)
}

func (c *Client) cachedMemberDisplayNames(ctx context.Context, roomID string, targets []id.UserID) map[id.UserID]string {
	names := make(map[id.UserID]string, len(targets))
	if c.engine == nil || c.engine.DB == nil || c.engine.DB.CurrentState == nil {
		return names
	}
	wanted := make(map[id.UserID]struct{}, len(targets))
	for _, uid := range targets {
		wanted[uid] = struct{}{}
	}
	events, err := c.engine.DB.CurrentState.GetMembers(ctx, id.RoomID(roomID))
	if err != nil {
		return names
	}
	for _, evt := range events {
		if evt == nil || evt.StateKey == nil {
			continue
		}
		uid := id.UserID(*evt.StateKey)
		if _, ok := wanted[uid]; !ok {
			continue
		}
		var profile event.MemberEventContent
		if err := json.Unmarshal(evt.GetContent(), &profile); err != nil {
			continue
		}
		if name := strings.TrimSpace(profile.Displayname); name != "" {
			names[uid] = name
		}
	}
	return names
}

func linkifyMentions(text string, userIDs []id.UserID, memberNames map[id.UserID]string) string {
	if len(userIDs) == 0 || text == "" || hasRawFormatCommand(text) {
		return text
	}
	seenToken := make(map[string]struct{}, len(userIDs)*3)
	candidates := make([]mentionCandidate, 0, len(userIDs)*3)
	addCandidate := func(token string, uid id.UserID) {
		token = strings.TrimSpace(token)
		if token == "" {
			return
		}
		lower := strings.ToLower(token)
		if _, exists := seenToken[lower]; exists {
			return
		}
		seenToken[lower] = struct{}{}
		candidates = append(candidates, mentionCandidate{token: token, lowerToken: lower, uid: uid})
	}
	for _, uid := range userIDs {
		if textLinksUserID(text, uid) {
			continue
		}
		if name := strings.TrimSpace(memberNames[uid]); name != "" {
			token := name
			if !strings.HasPrefix(token, "@") {
				token = "@" + token
			}
			addCandidate(token, uid)
		}
		addCandidate(string(uid), uid)
		if localpart, _, err := uid.ParseAndValidateRelaxed(); err == nil && localpart != "" {
			addCandidate("@"+localpart, uid)
		}
	}
	if len(candidates) == 0 {
		return text
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		return len(candidates[i].token) > len(candidates[j].token)
	})

	var out strings.Builder
	out.Grow(len(text) + len(userIDs)*32)
	i := 0
	for i < len(text) {
		// Preserve fenced code blocks (``` or ~~~) at start of line.
		if (i == 0 || text[i-1] == '\n') && (strings.HasPrefix(text[i:], "```") || strings.HasPrefix(text[i:], "~~~")) {
			fenceChar := text[i]
			fenceLen := 0
			for i+fenceLen < len(text) && text[i+fenceLen] == fenceChar {
				fenceLen++
			}
			end := findClosingFence(text, i+fenceLen, fenceChar, fenceLen)
			out.WriteString(text[i:end])
			i = end
			continue
		}
		// Preserve inline code spans (`...`).
		if text[i] == '`' {
			ticks := 0
			for i+ticks < len(text) && text[i+ticks] == '`' {
				ticks++
			}
			end := findClosingBackticks(text, i+ticks, ticks)
			out.WriteString(text[i:end])
			i = end
			continue
		}
		// Preserve existing markdown links ([...](...)).
		if text[i] == '[' {
			if end, ok := skipMarkdownLink(text, i); ok {
				out.WriteString(text[i:end])
				i = end
				continue
			}
		}
		if text[i] == '@' && isMentionStartBoundary(text, i) {
			if matchedLen, uid, ok := matchMentionCandidate(text[i:], candidates); ok {
				out.WriteString(markdownMentionLink(text[i:i+matchedLen], uid))
				i += matchedLen
				continue
			}
		}
		_, size := utf8.DecodeRuneInString(text[i:])
		out.WriteString(text[i : i+size])
		i += size
	}
	return out.String()
}

func findClosingFence(text string, start int, fenceChar byte, fenceLen int) int {
	nl := strings.IndexByte(text[start:], '\n')
	if nl == -1 {
		return len(text)
	}
	pos := start + nl + 1
	for pos < len(text) {
		lineEnd := strings.IndexByte(text[pos:], '\n')
		var nextPos int
		var line string
		if lineEnd == -1 {
			line = text[pos:]
			nextPos = len(text)
		} else {
			line = text[pos : pos+lineEnd]
			nextPos = pos + lineEnd + 1
		}
		trimmed := strings.TrimLeft(line, " \t")
		count := 0
		for count < len(trimmed) && trimmed[count] == fenceChar {
			count++
		}
		if count >= fenceLen && strings.TrimSpace(trimmed[count:]) == "" {
			return nextPos
		}
		pos = nextPos
	}
	return len(text)
}

func findClosingBackticks(text string, start int, ticks int) int {
	pos := start
	for pos < len(text) {
		if text[pos] == '`' {
			count := 0
			for pos+count < len(text) && text[pos+count] == '`' {
				count++
			}
			if count == ticks {
				return pos + count
			}
			pos += count
			continue
		}
		pos++
	}
	return start
}

func skipMarkdownLink(text string, start int) (int, bool) {
	pos := start + 1
	depth := 1
	for pos < len(text) && depth > 0 {
		if text[pos] == '\\' && pos+1 < len(text) {
			pos += 2
			continue
		}
		if text[pos] == '[' {
			depth++
		} else if text[pos] == ']' {
			depth--
		} else if text[pos] == '\n' {
			return 0, false
		}
		pos++
	}
	if depth != 0 || pos >= len(text) || text[pos] != '(' {
		return 0, false
	}
	pos++
	parenDepth := 1
	for pos < len(text) && parenDepth > 0 {
		if text[pos] == '\\' && pos+1 < len(text) {
			pos += 2
			continue
		}
		if text[pos] == '(' {
			parenDepth++
		} else if text[pos] == ')' {
			parenDepth--
		} else if text[pos] == '\n' {
			return 0, false
		}
		pos++
	}
	if parenDepth != 0 {
		return 0, false
	}
	return pos, true
}

func isMentionStartBoundary(text string, idx int) bool {
	if idx == 0 {
		return true
	}
	r, _ := utf8.DecodeLastRuneInString(text[:idx])
	if unicode.IsSpace(r) {
		return true
	}
	switch r {
	case '(', '[', '{', '"', '\'', '“', '‘', '—', '-':
		return true
	}
	return false
}

func isMentionWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_'
}

func matchMentionCandidate(rest string, candidates []mentionCandidate) (int, id.UserID, bool) {
	for _, cand := range candidates {
		if len(rest) < len(cand.token) {
			continue
		}
		if !strings.EqualFold(rest[:len(cand.token)], cand.token) {
			continue
		}
		if len(rest) > len(cand.token) {
			nextRune, _ := utf8.DecodeRuneInString(rest[len(cand.token):])
			if isMentionWordRune(nextRune) {
				continue
			}
		}
		return len(cand.token), cand.uid, true
	}
	return 0, "", false
}
