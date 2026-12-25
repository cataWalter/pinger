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
const SERVER_NAME_PATTERN = /^(?:localhost|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)(?::\d{1,5})?$/
const MANUAL_MXID_PATTERN = /@[a-zA-Z0-9._=+\-/]+:[a-zA-Z0-9.-]+(?::\d{1,5})?/g
const ROOM_MENTION_PATTERN = /@room\b/gi

function isStartBoundary(text: string, index: number): boolean {
  if (index <= 0) return true
  const prev = text[index - 1]
  return /\s/.test(prev) || MENTION_OPENING_PUNCTUATION.has(prev)
}

function isEndBoundary(text: string, endIndex: number): boolean {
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

function normalizeBindings(text: string, bindings: MentionBinding[]): MentionBinding[] {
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

  return normalizeBindings(nextText, updated)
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
    bindings: normalizeBindings(nextText, [...adjusted, inserted]),
  }
}

export function matrixToUserURL(userID: string): string {
  const encoded = encodeURIComponent(userID)
    .replace(/%40/gi, '@')
    .replace(/%3A/gi, ':')
    .replace(/%2B/gi, '+')
    .replace(/%3D/gi, '=')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
  return `https://matrix.to/#/${encoded}`
}

export function escapeMarkdownMentionLabel(label: string): string {
  return label
    .replace(/([\\`*_[\]()~|$])/g, '\\$1')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function markdownMentionLink(label: string, userID: string): string {
  return `[${escapeMarkdownMentionLabel(label)}](${matrixToUserURL(userID)})`
}

export function hasRawFormatCommand(text: string): boolean {
  let rest = text
  while (rest.startsWith('/')) {
    const spaceIdx = rest.indexOf(' ')
    if (spaceIdx === -1) break
    const cmd = rest.slice(0, spaceIdx).toLowerCase()
    if (cmd === '/plain' || cmd === '/html' || cmd === '/rawinputbody') return true
    if (cmd === '/timestamp') {
      const nextSpace = rest.indexOf(' ', spaceIdx + 1)
      if (nextSpace === -1) return false
      rest = rest.slice(nextSpace + 1)
      continue
    }
    if (cmd === '/unencrypted' || cmd === '/me' || cmd === '/notice') {
      rest = rest.slice(spaceIdx + 1)
      continue
    }
    return false
  }
  return false
}

type Range = { start: number; end: number }

function findClosingFence(text: string, start: number, fenceChar: string, fenceLen: number): number {
  const nl = text.indexOf('\n', start)
  if (nl === -1) return text.length
  let pos = nl + 1
  while (pos < text.length) {
    const lineEnd = text.indexOf('\n', pos)
    const nextPos = lineEnd === -1 ? text.length : lineEnd + 1
    const line = (lineEnd === -1 ? text.slice(pos) : text.slice(pos, lineEnd)).replace(/^[ \t]+/, '')
    let count = 0
    while (count < line.length && line[count] === fenceChar) count++
    if (count >= fenceLen && line.slice(count).trim() === '') return nextPos
    pos = nextPos
  }
  return text.length
}

function findClosingBackticks(text: string, start: number, ticks: number): number {
  let pos = start
  while (pos < text.length) {
    if (text[pos] === '`') {
      let count = 0
      while (pos + count < text.length && text[pos + count] === '`') count++
      if (count === ticks) return pos + count
      pos += count
      continue
    }
    pos++
  }
  return -1
}

function skipMarkdownLink(text: string, start: number): number {
  let pos = start + 1
  let depth = 1
  while (pos < text.length && depth > 0) {
    if (text[pos] === '\\' && pos + 1 < text.length) {
      pos += 2
      continue
    }
    if (text[pos] === '[') depth++
    else if (text[pos] === ']') depth--
    else if (text[pos] === '\n') return -1
    pos++
  }
  if (depth !== 0 || pos >= text.length || text[pos] !== '(') return -1
  pos++
  let parenDepth = 1
  while (pos < text.length && parenDepth > 0) {
    if (text[pos] === '\\' && pos + 1 < text.length) {
      pos += 2
      continue
    }
    if (text[pos] === '(') parenDepth++
    else if (text[pos] === ')') parenDepth--
    else if (text[pos] === '\n') return -1
    pos++
  }
  return parenDepth === 0 ? pos : -1
}

function findProtectedMarkdownRanges(text: string): Range[] {
  const ranges: Range[] = []
  let i = 0
  while (i < text.length) {
    if ((i === 0 || text[i - 1] === '\n') && (text.startsWith('```', i) || text.startsWith('~~~', i))) {
      const fenceChar = text[i]
      let fenceLen = 0
      while (i + fenceLen < text.length && text[i + fenceLen] === fenceChar) fenceLen++
      const end = findClosingFence(text, i + fenceLen, fenceChar, fenceLen)
      ranges.push({ start: i, end })
      i = end
      continue
    }
    if (text[i] === '`') {
      let ticks = 0
      while (i + ticks < text.length && text[i + ticks] === '`') ticks++
      const end = findClosingBackticks(text, i + ticks, ticks)
      if (end !== -1) {
        ranges.push({ start: i, end })
        i = end
        continue
      }
      i += ticks
      continue
    }
    if (text[i] === '[') {
      const end = skipMarkdownLink(text, i)
      if (end !== -1) {
        ranges.push({ start: i, end })
        i = end
        continue
      }
    }
    i++
  }
  return ranges
}

function overlapsRange(start: number, end: number, ranges: Range[]): boolean {
  return ranges.some((range) => start < range.end && end > range.start)
}

function escapeHTML(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function hasMarkdownFormattingSyntax(text: string): boolean {
  return /[*_`~|[\]#>$\n]|https?:\/\//i.test(text) || /^[-+]\s/m.test(text) || /^\d+\.\s/m.test(text)
}

function buildOptimisticFormattedBody(text: string, spans: MentionBinding[]): string {
  const userSpans = spans.filter((span) => span.userID !== ROOM_MENTION_ID)
  if (userSpans.length === 0) return ''
  let html = ''
  let cursor = 0
  for (const span of userSpans) {
    const plain = text.slice(cursor, span.start)
    if (hasMarkdownFormattingSyntax(plain)) return ''
    html += escapeHTML(plain)
    html += `<a href="${escapeHTML(matrixToUserURL(span.userID))}">${escapeHTML(span.token)}</a>`
    cursor = span.end
  }
  const tail = text.slice(cursor)
  if (hasMarkdownFormattingSyntax(tail)) return ''
  html += escapeHTML(tail)
  return html
}

export function prepareMentionSend(
  text: string,
  bindings: MentionBinding[],
  options: {
    members?: Member[]
    allowRoomMention?: boolean
  } = {},
): PreparedMentionSend {
  if (!text || hasRawFormatCommand(text)) {
    return { bodyText: text, wireText: text, formattedBody: '', mentionUserIDs: [] }
  }
  const { members = [], allowRoomMention = false } = options
  const protectedRanges = findProtectedMarkdownRanges(text)
  const knownMemberIDs = new Set(members.map((member) => member.id))

  const activeSpans: MentionBinding[] = normalizeBindings(text, bindings)
    .filter((binding) => (allowRoomMention || binding.userID !== ROOM_MENTION_ID) && !overlapsRange(binding.start, binding.end, protectedRanges))
  const claimedRanges: Range[] = activeSpans.map((span) => ({ start: span.start, end: span.end }))

  // Also resolve manually typed full Matrix user IDs outside code blocks/links.
  MANUAL_MXID_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MANUAL_MXID_PATTERN.exec(text)) !== null) {
    const token = match[0]
    const start = match.index
    const end = start + token.length
    if (!isStartBoundary(text, start) || !isEndBoundary(text, end)) continue
    if (overlapsRange(start, end, protectedRanges) || overlapsRange(start, end, claimedRanges)) continue
    const colon = token.indexOf(':')
    const server = colon >= 0 ? token.slice(colon + 1) : ''
    if (!knownMemberIDs.has(token) && !SERVER_NAME_PATTERN.test(server)) continue
    activeSpans.push({ start, end, token, userID: token })
    claimedRanges.push({ start, end })
  }

  // Detect manually typed @room in group rooms outside code blocks/links.
  if (allowRoomMention) {
    ROOM_MENTION_PATTERN.lastIndex = 0
    while ((match = ROOM_MENTION_PATTERN.exec(text)) !== null) {
      const token = match[0]
      const start = match.index
      const end = start + token.length
      if (!isStartBoundary(text, start) || !isEndBoundary(text, end)) continue
      if (overlapsRange(start, end, protectedRanges) || overlapsRange(start, end, claimedRanges)) continue
      activeSpans.push({ start, end, token, userID: ROOM_MENTION_ID })
      claimedRanges.push({ start, end })
    }
  }

  if (activeSpans.length === 0) {
    return { bodyText: text, wireText: text, formattedBody: '', mentionUserIDs: [] }
  }

  activeSpans.sort((a, b) => a.start - b.start)
  let wireText = ''
  let cursor = 0
  const mentionUserIDs: string[] = []
  const seenIDs = new Set<string>()

  for (const span of activeSpans) {
    wireText += text.slice(cursor, span.start)
    if (span.userID === ROOM_MENTION_ID) {
      wireText += span.token
    } else {
      wireText += markdownMentionLink(span.token, span.userID)
    }
    if (!seenIDs.has(span.userID)) {
      seenIDs.add(span.userID)
      mentionUserIDs.push(span.userID)
    }
    cursor = span.end
  }
  wireText += text.slice(cursor)

  return {
    bodyText: text,
    wireText,
    formattedBody: buildOptimisticFormattedBody(text, activeSpans),
    mentionUserIDs,
  }
}

function parseMatrixUserIDFromHref(href: string): string | null {
  const trimmed = href.trim()
  const matrixToPrefix = /^https?:\/\/matrix\.to\/#\/([^?]+)$/i.exec(trimmed)
  if (matrixToPrefix) {
    try {
      const decoded = decodeURIComponent(matrixToPrefix[1])
      if (decoded.startsWith('@') && decoded.includes(':')) return decoded
    } catch {
      return null
    }
  }
  const matrixURIPrefix = /^matrix:u\/([^/?#]+):([^/?#]+)/i.exec(trimmed)
  if (matrixURIPrefix) {
    try {
      return `@${decodeURIComponent(matrixURIPrefix[1])}:${decodeURIComponent(matrixURIPrefix[2])}`
    } catch {
      return null
    }
  }
  return null
}

export function extractMentionBindingsFromMessage(body: string, formattedBody?: string): MentionBinding[] {
  if (!body) return []
  const extracted: Array<{ token: string; userID: string }> = []

  if (formattedBody && typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(formattedBody, 'text/html')
    const anchors = doc.body.querySelectorAll('a[href]')
    for (const anchor of anchors) {
      if (anchor.closest('mx-reply')) continue
      const href = anchor.getAttribute('href') ?? ''
      const userID = parseMatrixUserIDFromHref(href)
      const label = anchor.textContent ?? ''
      if (userID && label) extracted.push({ token: label, userID })
    }
  }

  const bindings: MentionBinding[] = []
  let searchFrom = 0
  for (const item of extracted) {
    const idx = body.indexOf(item.token, searchFrom)
    if (idx === -1) continue
    bindings.push({ start: idx, end: idx + item.token.length, token: item.token, userID: item.userID })
    searchFrom = idx + item.token.length
  }

  const protectedRanges = findProtectedMarkdownRanges(body)
  ROOM_MENTION_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ROOM_MENTION_PATTERN.exec(body)) !== null) {
    const start = match.index
    const end = start + match[0].length
    if (!isStartBoundary(body, start) || !isEndBoundary(body, end)) continue
    if (overlapsRange(start, end, protectedRanges)) continue
    bindings.push({ start, end, token: match[0], userID: ROOM_MENTION_ID })
  }

  return normalizeBindings(body, bindings)
}
