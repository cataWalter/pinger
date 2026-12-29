import type { Member } from '../bindings/mychat/desktop/models.js'
import {
  MANUAL_MXID_PATTERN,
  ROOM_MENTION_ID,
  ROOM_MENTION_PATTERN,
  SERVER_NAME_PATTERN,
  isEndBoundary,
  isStartBoundary,
  normalizeMentionBindings,
  type MentionBinding,
  type PreparedMentionSend,
} from './mentions'

type Range = { start: number; end: number }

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

  const activeSpans: MentionBinding[] = normalizeMentionBindings(text, bindings)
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

  return normalizeMentionBindings(body, bindings)
}
