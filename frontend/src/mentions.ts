import type { Member } from '../bindings/mychat/desktop/models.js'

export const ROOM_MENTION_ID = '@room'

export type MentionBinding = {
  start: number
  end: number
  token: string
  userID: string
}

export type MentionQuery = {
  start: number
  end: number
  query: string
}

export type MentionSuggestion = {
  id: string
  displayName: string
  subtitle: string
  token: string
  avatar?: string
  isRoom?: boolean
}

export type PreparedMentionSend = {
  bodyText: string
  wireText: string
  formattedBody: string
  mentionUserIDs: string[]
}

const MENTION_OPENING_PUNCTUATION = new Set(['(', '[', '{', '"', '\'', '“', '‘', '—', '-'])
const MAX_MENTION_QUERY_LENGTH = 64
const MAX_MENTION_QUERY_SPACES = 2
const WORD_CHAR_PATTERN = /[\p{L}\p{N}_]/u
export const SERVER_NAME_PATTERN = /^(?:localhost|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)(?::\d{1,5})?$/
export const MANUAL_MXID_PATTERN = /@[a-zA-Z0-9._=+\-/]+:[a-zA-Z0-9.-]+(?::\d{1,5})?/g
export const ROOM_MENTION_PATTERN = /@room\b/gi

export function isStartBoundary(text: string, index: number): boolean {
  if (index <= 0) return true
  const prev = text[index - 1]
  return /\s/.test(prev) || MENTION_OPENING_PUNCTUATION.has(prev)
}

export function isEndBoundary(text: string, endIndex: number): boolean {
  if (endIndex >= text.length) return true
  return !WORD_CHAR_PATTERN.test(text[endIndex])
}

export function memberLocalpart(userID: string): string {
  const withoutSigil = userID.startsWith('@') ? userID.slice(1) : userID
  const colon = withoutSigil.indexOf(':')
  return colon >= 0 ? withoutSigil.slice(0, colon) : withoutSigil
}

export function memberPrimaryLabel(member: Pick<Member, 'id' | 'displayName'>): string {
  const display = (member.displayName || '').trim()
  if (display && display !== member.id) return display
  return member.id
}

export function memberSubtitle(member: Pick<Member, 'id' | 'displayName'>): string {
  const primary = memberPrimaryLabel(member)
  return primary !== member.id ? member.id : ''
}

export function mentionTokenForMember(member: Pick<Member, 'id' | 'displayName'>): string {
  if (member.id === ROOM_MENTION_ID) return ROOM_MENTION_ID
  const display = (member.displayName || '').trim()
  if (!display || display === member.id) {
    return member.id.startsWith('@') ? member.id : `@${member.id}`
  }
  return display.startsWith('@') ? display : `@${display}`
}

export function mentionQueryAt(text: string, cursor: number): MentionQuery | null {
  const clamped = Math.max(0, Math.min(cursor, text.length))
  const minStart = Math.max(0, clamped - MAX_MENTION_QUERY_LENGTH - 1)
  let spaces = 0

  for (let i = clamped - 1; i >= minStart; i--) {
    const ch = text[i]
    if (ch === '\n' || ch === '\r') return null
    if (ch === '@') {
      if (!isStartBoundary(text, i)) return null
      const query = text.slice(i + 1, clamped)
      if (query.startsWith(' ')) return null
      return { start: i, end: clamped, query }
    }
    if (ch === ' ' || ch === '\t') {
      spaces++
      if (spaces > MAX_MENTION_QUERY_SPACES) return null
    }
  }
  return null
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function scoreMemberMatch(member: Member, query: string, hasColon: boolean, currentUserID: string): number | null {
  const display = (member.displayName || '').trim()
  const hasRealDisplay = Boolean(display && display !== member.id)
  const displayLower = hasRealDisplay ? display.toLowerCase() : ''
  const displayNoAt = displayLower.startsWith('@') ? displayLower.slice(1) : displayLower
  const localLower = memberLocalpart(member.id).toLowerCase()
  const idLower = member.id.toLowerCase()
  const idNoAt = idLower.startsWith('@') ? idLower.slice(1) : idLower
  const selfPenalty = currentUserID && member.id === currentUserID ? 50 : 0

  if (!query) return 10 + selfPenalty

  let tier: number | null = null
  if (displayNoAt === query || localLower === query || idNoAt === query) {
    tier = 0
  } else if (displayNoAt.startsWith(query)) {
    tier = 1
  } else if (displayNoAt && new RegExp(`(?:^|[\\s._-])${escapeRegExp(query)}`).test(displayNoAt)) {
    tier = 2
  } else if (localLower.startsWith(query)) {
    tier = 3
  } else if (displayNoAt.includes(query)) {
    tier = 4
  } else if (localLower.includes(query)) {
    tier = 5
  } else if (hasColon && idNoAt.includes(query)) {
    tier = 6
  }

  return tier === null ? null : tier + selfPenalty
}

export function filterMentionSuggestions(
  members: Member[],
  rawQuery: string,
  options: {
    currentUserID?: string
    allowRoomMention?: boolean
    roomMentionSubtitle?: string
    limit?: number
  } = {},
): MentionSuggestion[] {
  const {
    currentUserID = '',
    allowRoomMention = false,
    roomMentionSubtitle = 'Notify everyone in this room',
    limit = 8,
  } = options
  const query = rawQuery.trim().toLowerCase()
  const hasColon = query.includes(':')
  const seen = new Set<string>()
  const scored: Array<{ score: number; label: string; suggestion: MentionSuggestion }> = []

  for (const member of members) {
    if (!member?.id || seen.has(member.id)) continue
    seen.add(member.id)
    const score = scoreMemberMatch(member, query, hasColon, currentUserID)
    if (score === null) continue
    const displayName = memberPrimaryLabel(member)
    scored.push({
      score,
      label: displayName.toLowerCase(),
      suggestion: {
        id: member.id,
        displayName,
        subtitle: memberSubtitle(member),
        token: mentionTokenForMember(member),
        avatar: member.avatar,
      },
    })
  }

  if (allowRoomMention && !hasColon) {
    let roomScore: number | null = null
    if (!query) roomScore = 20
    else if (query === 'room') roomScore = 0
    else if ('room'.startsWith(query)) roomScore = 1
    else if ('everyone'.startsWith(query) || 'all'.startsWith(query)) roomScore = 4

    if (roomScore !== null) {
      scored.push({
        score: roomScore,
        label: 'room',
        suggestion: {
          id: ROOM_MENTION_ID,
          displayName: ROOM_MENTION_ID,
          subtitle: roomMentionSubtitle,
          token: ROOM_MENTION_ID,
          isRoom: true,
        },
      })
    }
  }

  scored.sort((left, right) => left.score - right.score || left.label.localeCompare(right.label))
  return scored.slice(0, limit).map((entry) => entry.suggestion)
}

export function normalizeMentionBindings(text: string, bindings: MentionBinding[]): MentionBinding[] {
  const valid = bindings
    .filter((b) => b.start >= 0 && b.end > b.start && b.end <= text.length && text.slice(b.start, b.end) === b.token)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const deduped: MentionBinding[] = []
  let lastEnd = -1
  for (const binding of valid) {
    if (binding.start < lastEnd) continue
    deduped.push(binding)
    lastEnd = binding.end
  }
  return deduped
}

export function adjustMentionBindings(prevText: string, nextText: string, bindings: MentionBinding[]): MentionBinding[] {
  if (bindings.length === 0 || prevText === nextText) return bindings

  let prefix = 0
  const minLen = Math.min(prevText.length, nextText.length)
  while (prefix < minLen && prevText[prefix] === nextText[prefix]) prefix++

  let suffix = 0
  while (
    suffix < prevText.length - prefix
    && suffix < nextText.length - prefix
    && prevText[prevText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) {
    suffix++
  }

  const prevEditEnd = prevText.length - suffix
  const nextEditEnd = nextText.length - suffix
  const delta = nextEditEnd - prevEditEnd
  const updated: MentionBinding[] = []
  let searchFrom = prefix

  for (const binding of bindings) {
    if (binding.end <= prefix) {
      if (nextText.slice(binding.start, binding.end) === binding.token) {
        updated.push(binding)
      }
      continue
    }
    if (binding.start >= prevEditEnd) {
      const shiftedStart = binding.start + delta
      const shiftedEnd = binding.end + delta
      if (nextText.slice(shiftedStart, shiftedEnd) === binding.token) {
        updated.push({ ...binding, start: shiftedStart, end: shiftedEnd })
      }
      continue
    }
    // Preserve bindings whose exact token survived a wrapping edit (e.g. **@Alice**).
    const found = nextText.indexOf(binding.token, Math.max(prefix, searchFrom))
    if (found >= prefix && found + binding.token.length <= nextEditEnd) {
      updated.push({ ...binding, start: found, end: found + binding.token.length })
      searchFrom = found + binding.token.length
    }
  }

  return normalizeMentionBindings(nextText, updated)
}

export function insertMention(
  text: string,
  start: number,
  end: number,
  suggestion: Pick<MentionSuggestion, 'id' | 'token'>,
  bindings: MentionBinding[],
): { text: string; caret: number; bindings: MentionBinding[] } {
  const safeStart = Math.max(0, Math.min(start, text.length))
  const safeEnd = Math.max(safeStart, Math.min(end, text.length))
  const suffix = text.slice(safeEnd)
  const separator = suffix.startsWith(' ') || suffix.startsWith('\n') ? '' : ' '
  const nextText = text.slice(0, safeStart) + suggestion.token + separator + suffix
  const adjusted = adjustMentionBindings(text, nextText, bindings)
    .filter((binding) => binding.end <= safeStart || binding.start >= safeStart + suggestion.token.length)
  const inserted: MentionBinding = {
    start: safeStart,
    end: safeStart + suggestion.token.length,
    token: suggestion.token,
    userID: suggestion.id,
  }
  return {
    text: nextText,
    caret: safeStart + suggestion.token.length + separator.length,
    bindings: normalizeMentionBindings(nextText, [...adjusted, inserted]),
  }
}

export {
  escapeMarkdownMentionLabel,
  extractMentionBindingsFromMessage,
  hasRawFormatCommand,
  markdownMentionLink,
  matrixToUserURL,
  prepareMentionSend,
} from './mentionsFormat'
