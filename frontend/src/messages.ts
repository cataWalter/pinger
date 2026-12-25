import { type Member, type Message } from '../bindings/mychat/desktop/models.js'
import { type ChatExportState } from './appTypes'
import { i18n } from './i18n'

export function newestPersistentMessage(messages: Message[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.id && !message.id.startsWith('~')) return message
  }
  return null
}

export function isMatrixUserID(value: string) {
  return /^@[^:\s]+:[^\s]+$/.test(value.trim())
}

export function formatTypingStatus(userIDs: string[], members: Member[], messages: Message[], directRoomName: string) {
  if (userIDs.length === 0) return ''
  const names = userIDs.map((userID) => {
    const memberName = members.find((member) => member.id === userID)?.displayName.trim()
    if (memberName && !isMatrixUserID(memberName)) return memberName
    const senderName = messages.find((message) => message.sender === userID && message.senderName.trim())?.senderName.trim()
    if (senderName && !isMatrixUserID(senderName)) return senderName
    const roomName = directRoomName.trim()
    return roomName && !isMatrixUserID(roomName) ? roomName : i18n.t('workspaceStatus.someone')
  })
  if (names.length === 1) return i18n.t('workspaceStatus.typingOne', { name: names[0] })
  const joinedNames = names.length === 2
    ? `${names[0]} ${i18n.t('workspaceStatus.conjunction')} ${names[1]}`
    : `${names.slice(0, -1).join(', ')} ${i18n.t('workspaceStatus.conjunction')} ${names[names.length - 1]}`
  return i18n.t('workspaceStatus.typingMany', { names: joinedNames })
}

export function newestOtherAvatar(messages: Message[], currentUserID: string) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!isOwnMessage(message, currentUserID) && message.avatar) return message.avatar
  }
  return ''
}

export function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function describeSendError(error: unknown) {
  return i18n.t('workspace.errors.sendFailed', { details: describeError(error) })
}

export function describeUploadError(error: unknown) {
  return i18n.t('workspace.errors.uploadFailed', { details: describeError(error) })
}

export function chatExportStatusText(state: ChatExportState) {
  if (state.stage === 'finishing') return i18n.t('workspaceStatus.writingTextFile')
  if (state.stage === 'history') return i18n.t('workspaceStatus.readingRoomHistory')
  return i18n.t('workspaceStatus.startingExport')
}

export function displayMessageBody(message: Message) {
  if (message.redacted) return i18n.t('workspaceStatus.messageRemoved')
  if (message.decryptionError || /^\s*Decrypting message from .+ failed, waiting for sender to re-send\b/i.test(message.body)) {
    return i18n.t('workspaceStatus.messageUnavailable')
  }
  return message.body
}

// Matrix uses the filename as the body of an uncaptioned image. The inline preview already shows it.
export const imageFileNameBodyPattern = /^\S+\.(avif|bmp|gif|heic|heif|jpe?g|png|svg|tiff?|webp)$/i
const videoFileNameBodyPattern = /^\S+\.(3gp|avi|m4v|mkv|mov|mp4|mpe?g|ogv|webm)$/i

// Hidden media keeps its filename as the body, so it is labeled by type instead of showing the filename.
export function hiddenMediaFileNameLabel(body: string) {
  const trimmed = body.trim()
  if (imageFileNameBodyPattern.test(trimmed)) return i18n.t('workspace.dialogs.mediaImage')
  if (videoFileNameBodyPattern.test(trimmed)) return i18n.t('workspace.dialogs.mediaVideo')
  return ''
}

// Applies edit-derived fields only, so reactions, seen state, and other loaded details are preserved.
export function applyEditedMessages(current: Message[], edits: Message[]) {
  if (edits.length === 0) return current
  const editsByID = new Map(edits.map((edit) => [edit.id, edit]))
  let changed = false
  const next = current.map((message) => {
    const edit = editsByID.get(message.id)
    if (!edit) return message
    changed = true
    return preserveMessageKey(message, {
      ...message,
      body: edit.body,
      formattedBody: edit.formattedBody,
      edited: edit.edited,
      editHistory: edit.editHistory,
    })
  })
  return changed ? next : current
}

export function applyRedactedEvents(current: Message[], eventIDs: string[]) {
  if (eventIDs.length === 0) return current
  const targets = new Set(eventIDs)
  let changed = false
  const next = current.map((message) => {
    if (!targets.has(message.id) || message.redacted) return message
    changed = true
    return preserveMessageKey(message, {
      ...message,
      redacted: true,
      body: '',
      formattedBody: '',
      mediaUri: '',
      mediaType: '',
      mediaName: '',
      mediaThumbnailUri: '',
      reactions: {},
      reacted: {},
      editHistory: [],
      urlPreviews: [],
      encrypted: false,
      decryptionError: '',
    })
  })
  return changed ? next : current
}

export function applyReactionDeltas(current: Message[], deltas: Array<{ eventId: string; reactions: Record<string, number>; reacted: Record<string, boolean> }>) {
  if (deltas.length === 0) return current
  const byID = new Map(deltas.map((delta) => [delta.eventId, delta]))
  let changed = false
  const next = current.map((message) => {
    const delta = byID.get(message.id)
    if (!delta) return message
    changed = true
    return preserveMessageKey(message, {
      ...message,
      reactions: delta.reactions ?? {},
      reacted: delta.reacted ?? {},
    })
  })
  return changed ? next : current
}

export function mergeTimelineMessages(current: Message[], incoming: Message[]) {
  const merged = [...current]
  const indexes = new Map<string, number>()
  const pendingIndexes: number[] = []
  const isPendingRow = (candidate: Message) =>
    candidate.transactionId.startsWith('~optimistic-') || candidate.sending || !candidate.id || candidate.id.startsWith('~')

  const indexMessage = (message: Message, index: number) => {
    if (message.id) indexes.set(message.id, index)
    if (message.transactionId) indexes.set(message.transactionId, index)
  }

  for (let index = 0; index < merged.length; index++) {
    const message = merged[index]
    indexMessage(message, index)
    if (isPendingRow(message)) pendingIndexes.push(index)
  }

  for (const message of incoming) {
    const existingIndex = (message.id ? indexes.get(message.id) : undefined)
      ?? (message.transactionId ? indexes.get(message.transactionId) : undefined)
    if (existingIndex !== undefined) {
      const updated = preserveMessageKey(merged[existingIndex], { ...merged[existingIndex], ...message })
      merged[existingIndex] = updated
      indexMessage(updated, existingIndex)
      continue
    }

    // Reconcile optimistic client-only messages (~optimistic-*) with incoming pending or confirmed copies,
    // and replace unconfirmed local rows when a confirmed server copy arrives without a matching key.
    if (pendingIndexes.length > 0) {
      const isConfirmed = !message.sending && Boolean(message.id) && !message.id.startsWith('~')
      let matchedPos = -1
      for (let pos = 0; pos < pendingIndexes.length; pos++) {
        const candidate = merged[pendingIndexes[pos]]
        const isOptimistic = candidate.transactionId.startsWith('~optimistic-')
        const isPending = isOptimistic || candidate.sending || !candidate.id || candidate.id.startsWith('~')
        if (!isOptimistic && !(isConfirmed && isPending)) continue
        if ((candidate.sender === message.sender || !candidate.sender)
          && candidate.body === message.body
          && !candidate.sendError) {
          matchedPos = pos
          break
        }
      }
      if (matchedPos >= 0) {
        const pendingIndex = pendingIndexes[matchedPos]
        const updated = preserveMessageKey(merged[pendingIndex], { ...merged[pendingIndex], ...message })
        merged[pendingIndex] = updated
        indexMessage(updated, pendingIndex)
        if (!isPendingRow(updated)) pendingIndexes.splice(matchedPos, 1)
        continue
      }
    }

    const index = merged.push(message) - 1
    indexMessage(message, index)
    if (isPendingRow(message)) pendingIndexes.push(index)
  }

  return merged.sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
}

export function createOptimisticMessage({
  sender,
  senderName,
  body,
  formattedBody = '',
  replyTo,
  minTimestamp = 0,
}: {
  sender: string
  senderName: string
  body: string
  formattedBody?: string
  replyTo: Message | null
  minTimestamp?: number
}): Message {
  const transactionId = `~optimistic-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
  return {
    id: '',
    transactionId,
    sender,
    senderName: senderName || sender,
    avatar: '',
    body,
    formattedBody,
    replyToEventId: replyTo?.id ?? '',
    replyToSender: replyTo ? (replyTo.senderName || replyTo.sender) : '',
    replyToPreview: replyTo?.body ?? '',
    threadRootId: '',
    timestamp: Math.max(Date.now(), minTimestamp),
    seenAt: 0,
    timelineCursor: 0,
    sending: true,
    sendError: '',
    own: true,
    reactions: {},
    reacted: {},
    mediaUri: '',
    mediaType: '',
    mediaMime: '',
    mediaSize: 0,
    mediaWidth: 0,
    mediaHeight: 0,
    mediaDurationMs: 0,
    encrypted: false,
    decryptionError: '',
    edited: false,
    editHistory: [],
    redacted: false,
  }
}

const renderKeys = new WeakMap<Message, string>()

export function timelineMessageID(message: Message) {
  return message.id || message.transactionId
}

export function messageRenderKey(message: Message) {
  return renderKeys.get(message) ?? timelineMessageID(message)
}

export function preserveMessageKey<T extends Message>(previous: Message, next: T): T {
  const key = messageRenderKey(previous)
  if (key) renderKeys.set(next, key)
  return next
}

export function isOwnMessage(message: Message, currentUserID: string) {
  return message.own || Boolean(message.sender && message.sender === currentUserID)
}

// firstUnreadMessageID returns the oldest of the newest `unread` messages from others,
// or the oldest loaded one when more messages are unread than loaded.
export function firstUnreadMessageID(timeline: Message[], unread: number, currentUserID: string, allowPartial = true) {
  let remaining = unread
  let firstID = ''
  for (let index = timeline.length - 1; index >= 0 && remaining > 0; index--) {
    const message = timeline[index]
    if (!message.id || isOwnMessage(message, currentUserID)) continue
    firstID = message.id
    remaining--
  }
  return remaining === 0 || allowPartial ? firstID : ''
}

// incomingSinceOwnMessage returns the text messages from others that follow the user's latest loaded message.
export function incomingSinceOwnMessage(timeline: Message[], currentUserID: string) {
  let lastOwnIndex = -1
  timeline.forEach((message, index) => {
    if (isOwnMessage(message, currentUserID)) lastOwnIndex = index
  })
  const incoming = timeline.slice(lastOwnIndex + 1).filter((message) =>
    Boolean(timelineMessageID(message)) && !message.redacted && Boolean(message.body.trim()),
  )
  return { foundOwnMessage: lastOwnIndex >= 0, incoming }
}

export function appendedTimelineMessageIDs(previous: Message[], next: Message[]): Set<string> {
  if (previous.length === 0) return new Set()
  const tail = previous[previous.length - 1]
  const tailKey = messageRenderKey(tail)
  const tailIndex = next.findIndex((message) =>
    messageRenderKey(message) === tailKey
    || timelineMessageID(message) === timelineMessageID(tail)
    || Boolean(tail.transactionId && message.transactionId === tail.transactionId))
  if (tailIndex < 0) return new Set()
  const known = new Set(previous.flatMap((message) => [messageRenderKey(message), message.id, message.transactionId].filter(Boolean)))
  return new Set(next.slice(tailIndex + 1).filter((message) => !known.has(messageRenderKey(message)) && !known.has(message.id) && !known.has(message.transactionId)).map(timelineMessageID))
}

export function timelineFirstItemIndex(previous: Message[], next: Message[], firstIndex: number) {
  if (previous.length === 0 || next.length === 0) return firstIndex
  const matches = (candidate: Message, reference: Message) => Boolean(
    messageRenderKey(candidate) === messageRenderKey(reference)
    || (candidate.id && candidate.id === reference.id)
    || (candidate.transactionId && candidate.transactionId === reference.transactionId),
  )
  const prepended = next.findIndex((message) => matches(message, previous[0]))
  if (prepended >= 0) return Math.max(1, firstIndex - prepended)
  const removed = previous.findIndex((message) => matches(message, next[0]))
  return removed >= 0 ? firstIndex + removed : firstIndex
}
