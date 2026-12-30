import { Fragment, lazy, Suspense, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, CheckCheck, MessagesSquare } from 'lucide-react'
import { type Message } from '../bindings/mychat/desktop/models.js'
import { firstPreviewableURL, LinkPreviewCard } from './LinkPreview'
import { type ThreadSummary } from './threads'
import { type PreferenceValues, type ChatTranslationState, type TimelineMessageActions } from './appTypes'
import { Avatar, replySenderColorStyle, senderAvatarStyle, senderColorStyle } from './avatar'
import { displayMessageBody, hiddenMediaFileNameLabel, imageFileNameBodyPattern, messageRenderKey, timelineMessageID, isOwnMessage } from './messages'
import { isSameDay, formatDayLabel, formatTime } from './format'
import { preferenceBoolean, preferenceString, linkPreviewsEnabled } from './preferences'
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

export function TimelineMessageRow({
  message,
  previous,
  next,
  isFirstRow,
  firstRowRef,
  lowSpec,
  preferences,
  currentUserID,
  selectedRoomID,
  lastEventID,
  lastEventSeenAt,
  groupChat,
  replySenderID,
  chatTranslation,
  contextMessageID,
  reactingMessageID,
  reactionColorScheme,
  autoPlayNextMessageId,
  canUseTranscriptAsDraft,
  actionsRef,
  unreadMarkerID,
  unreadDividerRef,
  threadSummaries,
  formatTimestamp,
  onOpenMediaViewer,
}: {
  message: Message
  previous: Message | null
  next: Message | null
  isFirstRow: boolean
  firstRowRef: RefObject<HTMLElement | null>
  lowSpec: boolean
  preferences: PreferenceValues
  currentUserID: string
  selectedRoomID: string
  lastEventID?: string
  lastEventSeenAt?: number
  replySenderID?: string
  groupChat: boolean
  chatTranslation: ChatTranslationState | null
  contextMessageID: string
  reactingMessageID: string
  reactionColorScheme?: ThemeMode
  autoPlayNextMessageId: string | null
  canUseTranscriptAsDraft: boolean
  actionsRef: { current: TimelineMessageActions }
  unreadMarkerID: string
  unreadDividerRef?: (element: HTMLDivElement | null) => void
  threadSummaries?: Map<string, ThreadSummary>
  formatTimestamp: (timestamp: number) => string
  onOpenMediaViewer?: (message: Message, startTime?: number) => void
}) {
  const { t } = useTranslation()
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
  const grouped = Boolean(previous && !previous.redacted && previous.sender === message.sender && message.timestamp - previous.timestamp < 5 * 60_000 && isSameDay(previous.timestamp, message.timestamp))
  const nextIsGrouped = Boolean(next && !message.redacted && !next.redacted && next.sender === message.sender && next.timestamp - message.timestamp < 5 * 60_000 && isSameDay(message.timestamp, next.timestamp))
  const lastInGroup = !nextIsGrouped
  const showDayDivider = !previous || !isSameDay(previous.timestamp, message.timestamp)
  const displayBody = displayMessageBody(message)
  const showsImageAttachment = Boolean(message.mediaUri && !message.redacted && !message.decryptionError && !hideImagesAndVideos && (message.mediaMime.startsWith('image/') || message.mediaType === 'm.image'))
  const hideFileNameBody = showsImageAttachment && imageFileNameBodyPattern.test(displayBody.trim())
  const hiddenMediaLabel = hideImagesAndVideos && isImageOrVideoAttachment && message.mediaUri && !message.redacted && !message.decryptionError ? hiddenMediaFileNameLabel(displayBody) : ''
  const visibleBody = hiddenMediaLabel || displayBody
  const isContextTarget = (message.id || message.transactionId) === contextMessageID
  const isGroupIncoming = groupChat && !ownMessage
  const showSender = isGroupIncoming && !grouped
  const senderName = message.senderName || message.sender
  const senderKey = message.sender || senderName
  const replySenderKey = replySenderID || message.replyToSender
  const previewURL = linkPreviewsEnabled(preferences, message) ? firstPreviewableURL(displayBody) : ''
  const thread = message.id ? threadSummaries?.get(message.id) : undefined

  return (
    <Fragment key={messageRenderKey(message)}>
      {showDayDivider && message.timestamp > 0 && <div className="day-divider" aria-label={formatDayLabel(message.timestamp)}><span>{formatDayLabel(message.timestamp)}</span></div>}
      {unreadMarkerID && messageID === unreadMarkerID && <div ref={unreadDividerRef} className="unread-divider" role="separator" aria-label={t('workspaceStatus.newMessages')}><span>{t('workspaceStatus.newMessages')}</span></div>}
      <article ref={isFirstRow ? firstRowRef : undefined} style={isGroupIncoming ? senderColorStyle(senderKey) : undefined} className={`message-row ${ownMessage ? 'is-own' : ''} ${grouped ? 'is-grouped' : 'is-first'} ${lastInGroup ? 'is-last' : ''} ${ownMessage && lastInGroup ? 'is-tail' : ''} ${showTranslation ? 'has-translation' : ''} ${isContextTarget ? 'is-context-target' : ''} ${isGroupIncoming ? 'is-group-incoming' : ''}`} data-event-id={messageID} tabIndex={messageID ? -1 : undefined} onAnimationEnd={(event) => { if (event.target === event.currentTarget) delete event.currentTarget.dataset.liveMessage }} onContextMenu={(event) => {
        if (!selectedRoomID) return
        event.preventDefault()
        actionsRef.current.onOpenContextMenu(message, event.clientX, event.clientY)
      }} onKeyDown={(event) => {
        if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
        event.preventDefault()
        const bounds = event.currentTarget.getBoundingClientRect()
        actionsRef.current.onOpenContextMenu(message, bounds.left + 8, bounds.bottom)
      }}>
        {showSender && <Avatar uri={message.avatar} label={senderName} className="message-sender-avatar" style={senderAvatarStyle(senderKey)} deferLoad />}
        <div className="message-body-wrap">
          {!grouped && <div className="message-meta">
            {showSender && <button className="message-sender-name" type="button" title={t('workspace.timeline.startDirectChat', { sender: senderName })} aria-label={t('workspace.timeline.startDirectChat', { sender: senderName })} onClick={() => actionsRef.current.onStartDirectChat(message)}>{senderName}</button>}
            {message.timestamp > 0 && preferenceBoolean(preferences, 'appearance.show_timestamps', true) && <time>{formatTimestamp(message.timestamp)}</time>}
            {message.edited && <span className="edited-mark" title={message.editHistory?.length ? message.editHistory.join('\n') : t('workspace.timeline.edited')}>{(message.editHistory?.length ?? 0) > 0 ? t('workspace.timeline.editedPrior', { count: message.editHistory?.length }) : t('workspace.timeline.edited')}</span>}
          </div>}
          {message.replyToEventId && <button className="reply-preview" type="button" style={groupChat && replySenderKey ? replySenderColorStyle(replySenderKey) : undefined} title={t('workspace.timeline.jumpQuoted')} onClick={() => actionsRef.current.onFocusMessage(message.replyToEventId)}>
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
