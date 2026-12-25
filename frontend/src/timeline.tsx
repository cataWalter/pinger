import { forwardRef, Fragment, lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Virtuoso, type ContextProp, type IndexLocationWithAlign, type ListItem, type ListProps, type VirtuosoHandle } from 'react-virtuoso'
import { ArrowUpRight, CheckCheck, MessagesSquare } from 'lucide-react'
import { type Message } from '../bindings/mychat/desktop/models.js'
import { firstPreviewableURL, LinkPreviewCard } from './LinkPreview'
import { type ThreadSummary } from './threads'
import { type PreferenceValues, type ChatTranslationState, type TimelineMessageActions, type TimelineListHandle } from './appTypes'
import { DISK_CACHE_VIRTUAL_TIMELINE_THRESHOLD, LOW_SPEC_VIRTUAL_TIMELINE_THRESHOLD, VIRTUAL_TIMELINE_THRESHOLD } from './appConstants'
import { Avatar } from './avatar'
import { displayMessageBody, hiddenMediaFileNameLabel, imageFileNameBodyPattern, messageRenderKey, timelineMessageID, isOwnMessage, appendedTimelineMessageIDs, timelineFirstItemIndex } from './messages'
import { isSameDay, formatDayLabel, formatTime, createTimelineTimeFormatter } from './format'
import { DISK_CACHE_PREFERENCE, LOW_SPEC_PREFERENCE, preferenceBoolean, preferenceString, linkPreviewsEnabled } from './preferences'
import { preferredScrollBehavior } from './dom'
import { MessageMedia } from './messageMedia'
import MatrixFormattedBody from './MatrixFormattedBody'
import { roomTranscriptionLanguage } from './aiLanguages'
import { MessageReactionPicker } from './MessageReactionPicker'
import { type ThemeMode } from './themes'

export const MarkdownMessage = lazy(() => import('./MarkdownMessage'))

const markdownOrLinkPattern = /[*_`[\]#>~$\\<|]|https?:\/\/|www\.|\S+@\S+\.\S+|\n/i
const listPrefixPattern = /^\s*(?:[-+]|\d+\.)\s/

function isPlainTextMessage(body: string) {
  return !markdownOrLinkPattern.test(body) && !listPrefixPattern.test(body)
}

type TimelineTopRow = { scope: string; eventID: string; offset: number }

// Virtuoso skips its prepend compensation when scrollTop is exactly 0, so the reading position is restored from the DOM.
function captureTopRow(scrollParent: HTMLElement, scope: string): TimelineTopRow | null {
  const parentTop = scrollParent.getBoundingClientRect().top
  const row = Array.from(scrollParent.querySelectorAll<HTMLElement>('[data-event-id]'))
    .find((candidate) => candidate.dataset.eventId && candidate.getBoundingClientRect().bottom > parentTop)
  if (!row?.dataset.eventId) return null
  return { scope, eventID: row.dataset.eventId, offset: row.getBoundingClientRect().top - parentTop }
}

type VirtualTimelineContext = {
  header?: ReactNode
  pinToBottom?: () => void
}

const VirtualTimelineList = forwardRef<HTMLDivElement, ListProps<HTMLDivElement> & ContextProp<VirtualTimelineContext>>(
  function VirtualTimelineList({ context, ...props }, ref) {
    useLayoutEffect(() => {
      context?.pinToBottom?.()
    })
    return <div ref={ref} {...props} />
  },
)

export const virtualTimelineComponents = {
  Header: ({ context }: { context?: VirtualTimelineContext }) => <div style={{ display: 'flex', flexDirection: 'column' }}>{context?.header}</div>,
  List: VirtualTimelineList,
  Footer: () => <div style={{ height: 24 }} aria-hidden="true" />,
}

function measureTimelineItem(element: HTMLElement, field: 'offsetHeight' | 'offsetWidth') {
  return element[field]
}

export const TimelineMessageList = memo(function TimelineMessageList({
  messages,
  header,
  hideDeleted,
  preferences,
  currentUserID,
  accountID,
  selectedRoomID,
  lastEventID,
  lastEventSeenAt,
  groupChat,
  chatTranslation,
  contextMessageID,
  reactingMessageID,
  reactionColorScheme,
  autoPlayNextMessageId,
  canUseTranscriptAsDraft,
  actionsRef,
  scrollParentRef,
  listHandleRef,
  stickToBottomRef,
  pinnedScrollTopRef,
  unreadMarkerID = '',
  unreadDividerRef,
  threadSummaries,
  onAnalysesUnloaded,
  onOpenMediaViewer,
}: {
  messages: Message[]
  header?: ReactNode
  hideDeleted: boolean
  preferences: PreferenceValues
  currentUserID: string
  accountID: string
  selectedRoomID: string
  lastEventID?: string
  lastEventSeenAt?: number
  groupChat: boolean
  chatTranslation: ChatTranslationState | null
  contextMessageID: string
  reactingMessageID: string
  reactionColorScheme?: ThemeMode
  autoPlayNextMessageId: string | null
  canUseTranscriptAsDraft: boolean
  actionsRef: { current: TimelineMessageActions }
  scrollParentRef?: RefObject<HTMLDivElement | null>
  listHandleRef?: RefObject<TimelineListHandle | null>
  stickToBottomRef?: { current: boolean }
  pinnedScrollTopRef?: { current: number | null }
  unreadMarkerID?: string
  unreadDividerRef?: (element: HTMLDivElement | null) => void
  threadSummaries?: Map<string, ThreadSummary>
  onAnalysesUnloaded?: (messageIDs: string[]) => void
  onOpenMediaViewer?: (message: Message, startTime?: number) => void
}) {
  const { t } = useTranslation()
  const visibleMessages = hideDeleted ? messages.filter((message) => !message.redacted) : messages
  const scope = `${accountID}:${selectedRoomID}`
  const lowSpec = preferenceBoolean(preferences, LOW_SPEC_PREFERENCE)
  const diskCache = preferenceBoolean(preferences, DISK_CACHE_PREFERENCE)
  const timelineThreshold = diskCache
    ? DISK_CACHE_VIRTUAL_TIMELINE_THRESHOLD
    : lowSpec
      ? LOW_SPEC_VIRTUAL_TIMELINE_THRESHOLD
      : VIRTUAL_TIMELINE_THRESHOLD
  const virtualized = Boolean(scrollParentRef && visibleMessages.length > timelineThreshold)
  const visibleMessagesRef = useRef(visibleMessages)
  visibleMessagesRef.current = visibleMessages
  const firstRowRef = useRef<HTMLElement>(null)
  const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(() => scrollParentRef?.current ?? null)
  const virtualRef = useRef<VirtuosoHandle>(null)
  const renderedReportRef = useRef<{ scope: string; messageIDs: Set<string> } | null>(null)
  const latestReportRef = useRef({ scope, onAnalysesUnloaded })
  latestReportRef.current = { scope, onAnalysesUnloaded }
  const focusFrameRef = useRef<number | null>(null)
  const [anchor, setAnchor] = useState({ scope, source: messages, visible: visibleMessages, hideDeleted, firstIndex: 1000000 })
  const previousRef = useRef<{ scope: string; messages: Message[] } | null>(null)
  const topRowRef = useRef<TimelineTopRow | null>(null)
  const previousFirstIndexRef = useRef(anchor.firstIndex)
  const settlingBottomRef = useRef(false)
  const smoothScrollingBottomRef = useRef(false)
  const preVirtualRef = useRef<{ scope: string; height: number; avgHeight: number } | null>(null)
  const mountSpecRef = useRef<{ key: string; index: IndexLocationWithAlign | undefined; defaultHeight: number }>({ key: '', index: undefined, defaultHeight: 48 })
  const [mountMinHeight, setMountMinHeight] = useState(0)
  const animateMessages = !lowSpec && preferenceBoolean(preferences, 'appearance.message_animations', true)
  const formatTimestamp = createTimelineTimeFormatter(preferences)

  const anchorMatches = anchor.scope === scope && anchor.source === messages && anchor.hideDeleted === hideDeleted
  const computedFirstIndex = anchor.scope === scope
    ? timelineFirstItemIndex(anchor.visible, visibleMessages, anchor.firstIndex)
    : 1000000
  // react-virtuoso's shiftWith (triggered when firstItemIndex increases on top-trim) updates
  // its sizes stream without updating its internal scan accumulator, causing the next item
  // measurement to resurrect stale pre-trim sizes as phantom bottom padding. Keep firstItemIndex
  // stable while following the bottom so Virtuoso trims through totalCount instead.
  const currentFirstIndex = anchorMatches
    ? anchor.firstIndex
    : (stickToBottomRef?.current && anchor.scope === scope && computedFirstIndex > anchor.firstIndex
      ? anchor.firstIndex
      : computedFirstIndex)

  // Compute the latest index synchronously in state via React's supported
  // "adjusting state when props change" pattern, or in an effect when only
  // `messages` changed. Here `messages` is unchanged while typing, so checking
  // `anchorMatches` avoids any state update during composer typing.
  if (!anchorMatches) {
    setAnchor({
      scope,
      source: messages,
      visible: visibleMessages,
      hideDeleted,
      firstIndex: currentFirstIndex,
    })
  }

  const mountKey = virtualized && scrollParent ? `${scope}:v` : ''
  if (mountKey && mountSpecRef.current.key !== mountKey) {
    // When following the bottom, omit initialTopMostItemIndex so react-virtuoso does not arm its
    // 150ms listRefresh retry timer (which can yank the user back to the bottom if they scroll up
    // right after mount). VirtualTimelineList pins scrollTop synchronously before paint instead.
    let index: IndexLocationWithAlign | undefined
    const follow = stickToBottomRef?.current !== false
    if (!follow) {
      const snapshot = topRowRef.current?.scope === scope ? topRowRef.current : (scrollParent ? captureTopRow(scrollParent, scope) : null)
      const matched = snapshot ? visibleMessages.findIndex((message) => timelineMessageID(message) === snapshot.eventID) : -1
      index = matched >= 0
        ? { index: matched, align: 'start', offset: Math.round(-snapshot!.offset) }
        : { index: 0, align: 'start' }
    }
    const pre = preVirtualRef.current?.scope === scope ? preVirtualRef.current : null
    mountSpecRef.current = { key: mountKey, index, defaultHeight: pre?.avgHeight ?? 48 }
    if (follow && pre?.height && mountMinHeight !== pre.height) setMountMinHeight(pre.height)
    settlingBottomRef.current = follow
    smoothScrollingBottomRef.current = false
  } else if (!mountKey && mountSpecRef.current.key !== '') {
    mountSpecRef.current = { key: '', index: undefined, defaultHeight: 48 }
    if (mountMinHeight !== 0) setMountMinHeight(0)
    settlingBottomRef.current = false
    smoothScrollingBottomRef.current = false
  }

  useLayoutEffect(() => {
    if (!virtualized && scrollParentRef?.current && visibleMessages.length > 0) {
      const height = scrollParentRef.current.scrollHeight
      preVirtualRef.current = { scope, height, avgHeight: Math.max(48, Math.round(height / visibleMessages.length)) }
    } else if (visibleMessages.length === 0) {
      preVirtualRef.current = null
    }
  }, [scope, scrollParentRef, virtualized, visibleMessages.length])

  useLayoutEffect(() => {
    if (!virtualized) return
    const next = scrollParentRef?.current ?? null
    setScrollParent((current) => (current === next ? current : next))
  }, [scrollParentRef, selectedRoomID, virtualized])

  useEffect(() => {
    const next = scrollParentRef?.current ?? null
    setScrollParent((current) => (current === next ? current : next))
  }, [scrollParentRef, selectedRoomID])

  useEffect(() => {
    if (!scrollParent) return
    let frame: number | null = null
    const capture = () => {
      frame = null
      topRowRef.current = captureTopRow(scrollParent, scope)
    }
    const onScroll = () => {
      if (!virtualized || scrollParent.scrollTop <= 240) {
        if (frame !== null) {
          cancelAnimationFrame(frame)
          frame = null
        }
        topRowRef.current = captureTopRow(scrollParent, scope)
        return
      }
      if (frame === null) frame = requestAnimationFrame(capture)
    }
    scrollParent.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scrollParent.removeEventListener('scroll', onScroll)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [scope, scrollParent, virtualized])

  useLayoutEffect(() => {
    const previous = previousFirstIndexRef.current
    previousFirstIndexRef.current = anchor.firstIndex
    const snapshot = topRowRef.current
    if (!virtualized || !scrollParent) return
    if (stickToBottomRef?.current) {
      if (anchor.firstIndex !== previous && visibleMessagesRef.current.length > 0) {
        settlingBottomRef.current = true
        if (anchor.firstIndex > previous) {
          scrollParent.scrollTop = scrollParent.scrollHeight
          if (pinnedScrollTopRef) pinnedScrollTopRef.current = scrollParent.scrollTop
        } else if (virtualRef.current) {
          virtualRef.current.scrollToIndex({ index: 'LAST', align: 'end', behavior: 'auto' })
        }
      }
      return
    }
    if (anchor.firstIndex >= previous || !snapshot || snapshot.scope !== scope) return
    let frames = 0
    let settledFrames = 0
    let scrolledToIndex = false
    const settle = () => {
      frames += 1
      const row = Array.from(scrollParent.querySelectorAll<HTMLElement>('[data-event-id]'))
        .find((candidate) => candidate.dataset.eventId === snapshot.eventID)
      if (row) {
        const delta = row.getBoundingClientRect().top - scrollParent.getBoundingClientRect().top - snapshot.offset
        if (Math.abs(delta) > 0.5) {
          scrollParent.scrollTop += delta
          settledFrames = 0
        } else {
          settledFrames += 1
        }
      } else {
        settledFrames = 0
        const index = visibleMessagesRef.current.findIndex((message) => message.id === snapshot.eventID || message.transactionId === snapshot.eventID)
        if (!scrolledToIndex && index >= 0 && virtualRef.current) {
          scrolledToIndex = true
          virtualRef.current.scrollToIndex({ index, align: 'start', behavior: 'auto' })
        }
      }
      if (settledFrames < 2 && frames < 12) requestAnimationFrame(settle)
    }
    requestAnimationFrame(settle)
  }, [anchor.firstIndex, pinnedScrollTopRef, scope, scrollParent, stickToBottomRef, virtualized, visibleMessages])

  useLayoutEffect(() => {
    if (!listHandleRef) return
    listHandleRef.current = {
      virtualized,
      isSettlingBottom: () => settlingBottomRef.current && Boolean(scrollParentRef?.current && scrollParentRef.current.clientHeight > 0),
      clearSettlingBottom: () => {
        settlingBottomRef.current = false
        smoothScrollingBottomRef.current = false
      },
      scrollToLatest: (behavior = 'auto') => {
        if (!virtualized || !virtualRef.current || visibleMessagesRef.current.length === 0) return
        const resolved = preferredScrollBehavior(behavior) === 'smooth' ? 'smooth' : 'auto'
        settlingBottomRef.current = true
        smoothScrollingBottomRef.current = resolved === 'smooth'
        virtualRef.current.scrollToIndex({ index: 'LAST', align: 'end', behavior: resolved })
      },
      focusMessage: (eventID) => {
        settlingBottomRef.current = false
        smoothScrollingBottomRef.current = false
        const index = visibleMessages.findIndex((message) => message.id === eventID || message.transactionId === eventID)
        if (index < 0 || !virtualRef.current) return false
        let initialRowOffset: number | null = null
        virtualRef.current.scrollToIndex({
          get index() {
            return Math.max(0, visibleMessagesRef.current.findIndex((message) => message.id === eventID || message.transactionId === eventID))
          },
          get offset() {
            const row = Array.from(scrollParentRef?.current?.querySelectorAll<HTMLElement>('[data-event-id]') ?? [])
              .find((row) => row.dataset.eventId === eventID)
            const item = row?.closest<HTMLElement>('[data-index]')
            const currentOffset = row && item ? row.getBoundingClientRect().top - item.getBoundingClientRect().top : 0
            return initialRowOffset === null ? 0 : currentOffset - initialRowOffset
          },
          align: index === 0 ? 'start' : 'center', behavior: 'auto',
        })
        if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current)
        let remainingFrames = 60
        const focus = () => {
          const target = Array.from(scrollParentRef?.current?.querySelectorAll<HTMLElement>('[data-event-id]') ?? [])
            .find((row) => row.dataset.eventId === eventID)
          target?.focus({ preventScroll: true })
          if (target && document.activeElement === target) {
            const item = target.closest<HTMLElement>('[data-index]')
            if (item) initialRowOffset = target.getBoundingClientRect().top - item.getBoundingClientRect().top
            focusFrameRef.current = null
          } else if (--remainingFrames > 0) {
            focusFrameRef.current = requestAnimationFrame(focus)
          } else {
            focusFrameRef.current = null
          }
        }
        focusFrameRef.current = requestAnimationFrame(focus)
        return true
      },
    }
    return () => {
      listHandleRef.current = null
    }
  }, [listHandleRef, virtualized, visibleMessages, anchor.firstIndex, scrollParentRef])

  useEffect(() => () => {
    if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current)
    focusFrameRef.current = null
  }, [scope])

  useEffect(() => {
    const previous = previousRef.current
    const motionEnabled = animateMessages && preferredScrollBehavior() !== 'auto'
    previousRef.current = motionEnabled ? { scope, messages } : null
    if (!motionEnabled && !previous) return

    const timeline = scrollParentRef?.current ?? firstRowRef.current?.closest('.timeline')
    if (!timeline) return
    if (!motionEnabled || previous?.scope !== scope) {
      for (const row of timeline.querySelectorAll<HTMLElement>('[data-live-message]')) delete row.dataset.liveMessage
      return
    }

    const additions = appendedTimelineMessageIDs(previous.messages, messages)
    if (additions.size === 0) return
    const viewport = timeline.getBoundingClientRect()
    for (const row of timeline.querySelectorAll<HTMLElement>('.message-row')) {
      if (!additions.has(row.dataset.eventId ?? '')) continue
      const bounds = row.getBoundingClientRect()
      if (bounds.bottom > viewport.top && bounds.top < viewport.bottom) row.dataset.liveMessage = 'true'
    }
  }, [messages, scope, animateMessages, scrollParentRef])

  function renderMessage(index: number, message: Message) {
    const ownMessage = isOwnMessage(message, currentUserID)
    const messageID = timelineMessageID(message)
    const isLatestEvent = Boolean(message.id && message.id === lastEventID)
    const seenAt = isLatestEvent ? Math.max(message.seenAt, lastEventSeenAt ?? 0) : message.seenAt
    const translatedAnalysis = !ownMessage ? chatTranslation?.analyses[messageID] : undefined
    const translationPending = Boolean(!ownMessage && chatTranslation?.busy && chatTranslation.targetMessageIDs.includes(messageID))
    const showTranslation = Boolean(translatedAnalysis || translationPending)
    const isAudioAttachment = Boolean(message.mediaUri && (message.mediaMime.startsWith('audio/') || message.mediaType === 'm.audio'))
    const isFileAttachment = Boolean(message.mediaUri && message.mediaType === 'm.file' && !message.redacted && !message.decryptionError)
    const isImageOrVideoAttachment = !isAudioAttachment && (
      message.mediaMime.startsWith('image/') || message.mediaMime.startsWith('video/') || message.mediaType === 'm.image' || message.mediaType === 'm.video'
    )
    const hideImagesAndVideos = preferenceBoolean(preferences, 'appearance.hide_images_and_videos')
    const previous = index > 0 ? visibleMessages[index - 1] : null
    const grouped = Boolean(previous && !previous.redacted && previous.sender === message.sender && message.timestamp - previous.timestamp < 5 * 60_000 && isSameDay(previous.timestamp, message.timestamp))
    const next = index + 1 < visibleMessages.length ? visibleMessages[index + 1] : null
    const nextIsGrouped = Boolean(next && !message.redacted && !next.redacted && next.sender === message.sender && next.timestamp - message.timestamp < 5 * 60_000 && isSameDay(message.timestamp, next.timestamp))
    const lastInGroup = !nextIsGrouped
    const showDayDivider = !previous || !isSameDay(previous.timestamp, message.timestamp)
    const displayBody = displayMessageBody(message)
    const showsImageAttachment = Boolean(message.mediaUri && !message.redacted && !message.decryptionError && !hideImagesAndVideos && (message.mediaMime.startsWith('image/') || message.mediaType === 'm.image'))
    const hideFileNameBody = showsImageAttachment && imageFileNameBodyPattern.test(displayBody.trim())
    const hiddenMediaLabel = hideImagesAndVideos && isImageOrVideoAttachment && message.mediaUri && !message.redacted && !message.decryptionError ? hiddenMediaFileNameLabel(displayBody) : ''
    const visibleBody = hiddenMediaLabel || displayBody
    const isContextTarget = (message.id || message.transactionId) === contextMessageID
    const showSender = groupChat && !ownMessage && !grouped
    const senderName = message.senderName || message.sender
    const previewURL = linkPreviewsEnabled(preferences, message) ? firstPreviewableURL(displayBody) : ''
    const thread = message.id ? threadSummaries?.get(message.id) : undefined
    return (
      <Fragment key={messageRenderKey(message)}>
        {showDayDivider && message.timestamp > 0 && <div className="day-divider" aria-label={formatDayLabel(message.timestamp)}><span>{formatDayLabel(message.timestamp)}</span></div>}
        {unreadMarkerID && messageID === unreadMarkerID && <div ref={unreadDividerRef} className="unread-divider" role="separator" aria-label={t('workspaceStatus.newMessages')}><span>{t('workspaceStatus.newMessages')}</span></div>}
        <article ref={index === 0 ? firstRowRef : undefined} className={`message-row ${ownMessage ? 'is-own' : ''} ${grouped ? 'is-grouped' : 'is-first'} ${lastInGroup ? 'is-last' : ''} ${ownMessage && lastInGroup ? 'is-tail' : ''} ${showTranslation ? 'has-translation' : ''} ${isContextTarget ? 'is-context-target' : ''} ${groupChat && !ownMessage ? 'is-group-incoming' : ''}`} data-event-id={messageID} tabIndex={messageID ? -1 : undefined} onAnimationEnd={(event) => { if (event.target === event.currentTarget) delete event.currentTarget.dataset.liveMessage }} onContextMenu={(event) => {
          if (!selectedRoomID) return
          event.preventDefault()
          actionsRef.current.onOpenContextMenu(message, event.clientX, event.clientY)
        }} onKeyDown={(event) => {
          if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
          event.preventDefault()
          const bounds = event.currentTarget.getBoundingClientRect()
          actionsRef.current.onOpenContextMenu(message, bounds.left + 8, bounds.bottom)
        }}>
          {showSender && <Avatar uri={message.avatar} label={senderName} className="message-sender-avatar" deferLoad />}
          <div className="message-body-wrap">
            {!grouped && <div className="message-meta">
              {showSender && <button className="message-sender-name" type="button" title={t('workspace.timeline.startDirectChat', { sender: senderName })} aria-label={t('workspace.timeline.startDirectChat', { sender: senderName })} onClick={() => actionsRef.current.onStartDirectChat(message)}>{senderName}</button>}
              {message.timestamp > 0 && preferenceBoolean(preferences, 'appearance.show_timestamps', true) && <time>{formatTimestamp(message.timestamp)}</time>}
              {message.edited && <span className="edited-mark" title={message.editHistory?.length ? message.editHistory.join('\n') : t('workspace.timeline.edited')}>{(message.editHistory?.length ?? 0) > 0 ? t('workspace.timeline.editedPrior', { count: message.editHistory?.length }) : t('workspace.timeline.edited')}</span>}
            </div>}
            {message.replyToEventId && <button className="reply-preview" type="button" title={t('workspace.timeline.jumpQuoted')} onClick={() => actionsRef.current.onFocusMessage(message.replyToEventId)}>
              <span className="reply-preview-sender">{message.replyToSender || t('workspace.messageMenu.reply')}</span>
              <span className="reply-preview-text">{message.replyToPreview || t('workspace.timeline.originalUnavailable')}</span>
            </button>}
            {!isAudioAttachment && !isFileAttachment && !hideFileNameBody && (
              !message.redacted && !message.decryptionError && !hiddenMediaLabel && message.formattedBody?.trim()
                ? <MatrixFormattedBody html={message.formattedBody} fallbackBody={visibleBody} />
                : lowSpec && isPlainTextMessage(visibleBody)
                  ? <div className="markdown-message message-body"><p>{visibleBody}</p></div>
                  : <Suspense fallback={<div className="message-body">{visibleBody}</div>}>
                    <MarkdownMessage body={visibleBody} lowSpec={lowSpec} />
                  </Suspense>
            )}
            {previewURL && <LinkPreviewCard url={previewURL} showImage={!hideImagesAndVideos} />}
            {message.mediaUri && !message.redacted && !message.decryptionError && !(hideImagesAndVideos && isImageOrVideoAttachment) && (
              <MessageMedia
                roomID={selectedRoomID}
                message={message}
                loadImageOnDemand={lowSpec}
                autoPlayNext={autoPlayNextMessageId === message.id}
                aiEnabled={Boolean(preferenceString(preferences, 'ai.endpoint', '').trim())}
                chatLanguage={roomTranscriptionLanguage(preferences, selectedRoomID)}
                canUseDraft={canUseTranscriptAsDraft}
                onUseDraft={(text) => actionsRef.current.onUseTranscript(text)}
                onAudioEnded={() => actionsRef.current.onAudioEnded(message.id)}
                onOpenViewer={onOpenMediaViewer}
              />
            )}
            {ownMessage && (seenAt > 0 ? <time className="message-seen-status" dateTime={new Date(seenAt).toISOString()}>
              <CheckCheck size={12} aria-hidden="true" />
              {t('workspace.timeline.seenAt', { time: formatTime(seenAt, preferenceBoolean(preferences, 'appearance.time_24_hour')) })}
            </time> : isLatestEvent && !message.sending && !message.sendError && !message.redacted && <span className="message-seen-status is-sent" role="img" aria-label={t('roomRow.sentByYou')} title={t('roomRow.sentByYou')}><ArrowUpRight size={12} aria-hidden="true" /></span>)}
            {Object.keys(message.reactions ?? {}).length > 0 && <div className="message-reactions">
              {Object.entries(message.reactions ?? {}).map(([emoji, count]) => (
                <button key={emoji} type="button" className={`reaction-chip ${message.reacted?.[emoji] ? 'is-reacted' : ''}`} title={t(message.reacted?.[emoji] ? 'workspaceAccessible.removeReaction' : 'workspaceAccessible.addReaction', { emoji })} aria-pressed={message.reacted?.[emoji] ?? false} onClick={() => message.reacted?.[emoji] ? actionsRef.current.onRemoveReaction(message, emoji) : actionsRef.current.onSendReaction(message, emoji)}>{emoji} {typeof count === 'number' ? count : 0}</button>
              ))}
            </div>}
            {thread && <button className="thread-summary" type="button" aria-label={t('workspaceAccessible.threadOpenCount', { count: thread.count })} onClick={() => actionsRef.current.onOpenThread(message.id)}>
              <MessagesSquare size={13} aria-hidden="true" />
              <span className="thread-summary-count">{t('thread.replyCount', { count: thread.count })}</span>
              <span className="thread-summary-latest">{thread.latest.senderName || thread.latest.sender}: {displayMessageBody(thread.latest)}</span>
            </button>}
            {message.threadRootId && <button className="thread-summary is-reply" type="button" onClick={() => actionsRef.current.onOpenThread(message.threadRootId)}>
              <MessagesSquare size={13} aria-hidden="true" />
              <span className="thread-summary-count">{t('workspaceStatus.viewThread')}</span>
            </button>}
            {message.sendError && message.sendError !== 'not sent' && <span className="message-error">{message.sendError}</span>}
            {message.sending && !message.sendError && <span className="message-pending">{t('workspace.timeline.sending')}</span>}
            {Boolean(reactingMessageID && message.id && !message.id.startsWith('~') && !message.sending && !message.redacted && reactingMessageID === message.id) && <MessageReactionPicker preferences={preferences} colorScheme={reactionColorScheme} onSendReaction={(emoji) => actionsRef.current.onSendReaction(message, emoji)} />}
          </div>
          {showTranslation && <aside className={translatedAnalysis ? 'message-translation' : 'message-translation is-pending'} role="note" aria-label={t('workspace.timeline.translation', { language: chatTranslation?.targetLanguage || 'Translation' })} aria-live="polite">
            <span className="message-translation-label">{chatTranslation?.targetLanguage || 'Translation'}</span>
            {translatedAnalysis ? <p>{translatedAnalysis.translation}</p> : <>
              <div className="message-translation-skeleton" aria-hidden="true"><span /><span /></div>
              <span className="visually-hidden">{t('workspace.timeline.translating')}</span>
            </>}
          </aside>}
        </article>
      </Fragment>
    )
  }

  if (virtualized) {
    if (!scrollParent) return null
    // reportRenderedMessages compares each rendered set with the previous one. Rows that dropped out are unloaded by virtual loading.
    function reportRenderedMessages(items: ListItem<Message>[]) {
      const { scope: currentScope, onAnalysesUnloaded: notifyUnloaded } = latestReportRef.current
      const messageIDs = new Set<string>()
      for (const item of items) {
        if ('data' in item && item.data) messageIDs.add(timelineMessageID(item.data))
      }
      if (mountMinHeight > 0 && (items.length > 1 || visibleMessagesRef.current.length <= 1)) {
        setMountMinHeight(0)
      }
      const lastMessage = visibleMessagesRef.current[visibleMessagesRef.current.length - 1]
      if (stickToBottomRef?.current && lastMessage && messageIDs.has(timelineMessageID(lastMessage)) && scrollParent) {
        const gap = scrollParent.scrollHeight - scrollParent.scrollTop - scrollParent.clientHeight
        if (gap > 1) {
          scrollParent.scrollTop = scrollParent.scrollHeight
          if (pinnedScrollTopRef) pinnedScrollTopRef.current = scrollParent.scrollTop
        } else if (pinnedScrollTopRef && scrollParent.scrollTop > 0) {
          pinnedScrollTopRef.current = scrollParent.scrollTop
        }
        if (settlingBottomRef.current && scrollParent.scrollHeight - scrollParent.scrollTop - scrollParent.clientHeight <= 140 && (items.length > 1 || visibleMessagesRef.current.length <= 1 || scrollParent.scrollTop > 0)) {
          settlingBottomRef.current = false
          smoothScrollingBottomRef.current = false
        }
      }
      const previous = renderedReportRef.current
      renderedReportRef.current = { scope: currentScope, messageIDs }
      if (!previous || previous.scope !== currentScope || !notifyUnloaded) return
      const unloaded = Array.from(previous.messageIDs).filter((messageID) => !messageIDs.has(messageID))
      if (unloaded.length > 0) notifyUnloaded(unloaded)
    }
    const pinToBottom = () => {
      if (!stickToBottomRef?.current || smoothScrollingBottomRef.current || !scrollParent) return
      const gap = scrollParent.scrollHeight - scrollParent.scrollTop - scrollParent.clientHeight
      if (gap > 1) {
        scrollParent.scrollTop = scrollParent.scrollHeight
        if (pinnedScrollTopRef) pinnedScrollTopRef.current = scrollParent.scrollTop
      } else if (pinnedScrollTopRef && scrollParent.scrollTop > 0) {
        pinnedScrollTopRef.current = scrollParent.scrollTop
      }
    }
    return <Virtuoso<Message, VirtualTimelineContext>
      ref={virtualRef}
      className="virtual-timeline"
      style={mountMinHeight > 0 ? { minHeight: mountMinHeight } : undefined}
      components={virtualTimelineComponents}
      context={{ header, pinToBottom }}
      customScrollParent={scrollParent}
      data={visibleMessages}
      firstItemIndex={currentFirstIndex}
      computeItemKey={(_index, message) => messageRenderKey(message)}
      itemsRendered={reportRenderedMessages}
      itemSize={measureTimelineItem}
      defaultItemHeight={mountSpecRef.current.defaultHeight}
      increaseViewportBy={diskCache ? 20 : lowSpec ? 40 : 240}
      initialTopMostItemIndex={mountSpecRef.current.index}
      followOutput={false}
      atBottomThreshold={140}
      itemContent={(index, message) => <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>{renderMessage(index - anchor.firstIndex, message)}</div>}
    />
  }

  return <>{header}{visibleMessages.map((message, index) => renderMessage(index, message))}</>
})
