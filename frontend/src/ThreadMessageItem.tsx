import { Suspense, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Message } from '../bindings/mychat/desktop/models.js'
import { Avatar, MarkdownMessage, MessageMedia, displayMessageBody, formatTime, preferenceBoolean, preferenceString, replySenderColorStyle, senderAvatarStyle, senderColorStyle, type PreferenceValues } from './appShared'
import { roomTranscriptionLanguage } from './aiLanguages'
import { LOW_SPEC_PREFERENCE } from './preferences'
import MatrixFormattedBody from './MatrixFormattedBody'
import { MessageReactionPicker } from './MessageReactionPicker'
import type { ThemeMode } from './themes'

function ThreadMessageEditForm({
  initialBody,
  spellCheck,
  onCancelEdit,
  onSaveEdit,
}: {
  initialBody: string
  spellCheck: boolean
  onCancelEdit: () => void
  onSaveEdit: (nextText: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [editDraft, setEditDraft] = useState(initialBody)
  const [savingEdit, setSavingEdit] = useState(false)

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = editDraft.trim()
    if (!next || savingEdit) return
    setSavingEdit(true)
    const ok = await onSaveEdit(next)
    setSavingEdit(false)
    if (ok) onCancelEdit()
  }

  return (
    <form className="thread-message-edit" onSubmit={(event) => void submitEdit(event)}>
      <textarea
        autoFocus
        rows={2}
        value={editDraft}
        spellCheck={spellCheck}
        placeholder={t('uiPolish.thread.editPlaceholder')}
        onChange={(event) => setEditDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onCancelEdit()
          }
        }}
      />
      <div className="thread-message-edit-actions">
        <button type="button" onClick={onCancelEdit} disabled={savingEdit}>{t('uiPolish.thread.editCancel')}</button>
        <button className="is-primary" type="submit" disabled={savingEdit || !editDraft.trim()}>{t('uiPolish.thread.editSave')}</button>
      </div>
    </form>
  )
}

export function ThreadMessageItem({
  roomID,
  message,
  own,
  use24Hour,
  preferences,
  editing,
  spellCheck,
  replySenderID,
  reacting = false,
  reactionColorScheme,
  onCancelEdit,
  onSaveEdit,
  onToggleReaction,
  onSelectReaction,
  onOpenContextMenu,
  onOpenMediaViewer,
}: {
  roomID: string
  message: Message
  own: boolean
  use24Hour: boolean
  preferences: PreferenceValues
  editing: boolean
  spellCheck: boolean
  replySenderID?: string
  reacting?: boolean
  reactionColorScheme?: ThemeMode
  onCancelEdit: () => void
  onSaveEdit: (nextText: string) => Promise<boolean>
  onToggleReaction: (emoji: string) => void
  onSelectReaction?: (emoji: string) => void
  onOpenContextMenu: (message: Message, x: number, y: number) => void
  onOpenMediaViewer: (message: Message, startTime?: number) => void
}) {
  const { t } = useTranslation()
  const name = message.senderName || message.sender
  const senderKey = message.sender || name
  const replySenderKey = replySenderID || message.replyToSender
  const body = displayMessageBody(message)
  const lowSpec = preferenceBoolean(preferences, LOW_SPEC_PREFERENCE)
  const isAudioAttachment = Boolean(message.mediaUri && (message.mediaMime.startsWith('audio/') || message.mediaType === 'm.audio'))
  const isFileAttachment = Boolean(message.mediaUri && message.mediaType === 'm.file' && !message.redacted && !message.decryptionError)
  const hasReactions = Object.keys(message.reactions ?? {}).length > 0

  return (
    <article
      className={`thread-message ${own ? 'is-own' : ''}`}
      style={!own ? senderColorStyle(senderKey) : undefined}
      data-event-id={message.id || message.transactionId}
      tabIndex={message.id || message.transactionId ? -1 : undefined}
      onContextMenu={(event) => {
        if (editing) return
        event.preventDefault()
        onOpenContextMenu(message, event.clientX, event.clientY)
      }}
      onKeyDown={(event) => {
        if (editing) return
        if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
        event.preventDefault()
        const bounds = event.currentTarget.getBoundingClientRect()
        onOpenContextMenu(message, bounds.left + 8, bounds.bottom)
      }}
    >
      <Avatar uri={message.avatar} label={name} className="thread-message-avatar" style={senderAvatarStyle(senderKey)} deferLoad />
      <div className="thread-message-body">
        <div className="thread-message-meta">
          <strong>{own ? t('thread.you') : name}</strong>
          {message.timestamp > 0 && <time>{formatTime(message.timestamp, use24Hour)}</time>}
          {message.edited && <span className="edited-mark">{t('workspace.timeline.edited')}</span>}
        </div>
        {message.replyToEventId && message.replyToPreview && (
          <p className="thread-message-quote" style={replySenderKey ? replySenderColorStyle(replySenderKey) : undefined}>{message.replyToSender ? `${message.replyToSender}: ` : ''}{message.replyToPreview}</p>
        )}
        {editing ? (
          <ThreadMessageEditForm
            initialBody={message.body}
            spellCheck={spellCheck}
            onCancelEdit={onCancelEdit}
            onSaveEdit={onSaveEdit}
          />
        ) : (
          <>
            {!isAudioAttachment && !isFileAttachment && (
              !message.redacted && !message.decryptionError && message.formattedBody?.trim()
                ? <MatrixFormattedBody html={message.formattedBody} fallbackBody={body} />
                : <Suspense fallback={<div className="message-body">{body}</div>}>
                  <MarkdownMessage body={body} lowSpec={lowSpec} />
                </Suspense>
            )}
            {message.mediaUri && !message.redacted && !message.decryptionError && (
              <MessageMedia
                roomID={roomID}
                message={message}
                loadImageOnDemand={lowSpec}
                aiEnabled={Boolean(preferenceString(preferences, 'ai.endpoint', '').trim())}
                chatLanguage={roomTranscriptionLanguage(preferences, roomID)}
                canUseDraft={false}
                onUseDraft={() => {}}
                onOpenViewer={onOpenMediaViewer}
              />
            )}
            {hasReactions && (
              <div className="message-reactions">
                {Object.entries(message.reactions ?? {}).map(([emoji, count]) => (
                  <button
                    key={emoji}
                    type="button"
                    className={`reaction-chip ${message.reacted?.[emoji] ? 'is-reacted' : ''}`}
                    title={t(message.reacted?.[emoji] ? 'workspaceAccessible.removeReaction' : 'workspaceAccessible.addReaction', { emoji })}
                    aria-pressed={message.reacted?.[emoji] ?? false}
                    onClick={() => onToggleReaction(emoji)}
                  >
                    {emoji} {typeof count === 'number' ? count : 0}
                  </button>
                ))}
              </div>
            )}
            {message.sending && !message.sendError && <span className="message-pending">{t('workspace.timeline.sending')}</span>}
            {message.sendError && message.sendError !== 'not sent' && <span className="message-error">{message.sendError}</span>}
            {reacting && onSelectReaction && (
              <MessageReactionPicker preferences={preferences} colorScheme={reactionColorScheme} onSendReaction={onSelectReaction} />
            )}
          </>
        )}
      </div>
    </article>
  )
}
