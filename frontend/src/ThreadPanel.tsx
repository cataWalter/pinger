import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MessagesSquare, Send, X } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import type { Member, Message } from '../bindings/mychat/desktop/models.js'
import { DialogScrim, DialogSurface } from './DialogSurface'
import { Avatar, avatarStyle, MarkdownMessage, describeError, displayMessageBody, formatTime, isOwnMessage, preferenceBoolean, type PreferenceValues } from './appShared'
import MatrixFormattedBody from './MatrixFormattedBody'
import { adjustMentionBindings, filterMentionSuggestions, insertMention, mentionQueryAt, prepareMentionSend, type MentionBinding, type MentionQuery, type MentionSuggestion } from './mentions'
import { observeScrollChildren, syncPinnedScroll } from './dom'
import { ErrorNotice } from './ErrorNotice'

function ThreadMessage({ message, own, use24Hour }: { message: Message; own: boolean; use24Hour: boolean }) {
  const { t } = useTranslation()
  const name = message.senderName || message.sender
  const body = displayMessageBody(message)
  return (
    <article className={`thread-message ${own ? 'is-own' : ''}`} data-event-id={message.id || message.transactionId}>
      <Avatar uri={message.avatar} label={name} className="thread-message-avatar" deferLoad />
      <div className="thread-message-body">
        <div className="thread-message-meta">
          <strong>{own ? t('thread.you') : name}</strong>
          {message.timestamp > 0 && <time>{formatTime(message.timestamp, use24Hour)}</time>}
        </div>
        {message.replyToEventId && message.replyToPreview && <p className="thread-message-quote">{message.replyToSender ? `${message.replyToSender}: ` : ''}{message.replyToPreview}</p>}
        {!message.redacted && !message.decryptionError && message.formattedBody?.trim()
          ? <MatrixFormattedBody html={message.formattedBody} fallbackBody={body} />
          : <Suspense fallback={<div className="message-body">{body}</div>}>
            <MarkdownMessage body={body} />
          </Suspense>}
        {message.sending && !message.sendError && <span className="message-pending">{t('workspace.timeline.sending')}</span>}
        {message.sendError && message.sendError !== 'not sent' && <span className="message-error">{message.sendError}</span>}
      </div>
    </article>
  )
}

export function ThreadPanel({ roomID, rootID, rootMessage, revision, currentUserID, preferences, members = [], membersLoading = false, isDirectRoom = false, onClose }: {
  roomID: string
  rootID: string
  rootMessage?: Message
  revision: number
  currentUserID: string
  preferences: PreferenceValues
  members?: Member[]
  membersLoading?: boolean
  isDirectRoom?: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [draft, setDraft] = useState('')
  const [mentionBindings, setMentionBindings] = useState<MentionBinding[]>([])
  const [mentionMatch, setMentionMatch] = useState<MentionQuery | null>(null)
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const pendingMentionCaretRef = useRef<{ text: string; caret: number } | null>(null)
  const stickToBottomRef = useRef(true)
  const pinnedScrollTopRef = useRef<number | null>(null)

  const mentionOptions = useMemo(() => {
    if (!mentionMatch) return []
    return filterMentionSuggestions(members, mentionMatch.query, {
      currentUserID,
      allowRoomMention: !isDirectRoom,
      roomMentionSubtitle: t('composer.mentionRoomSubtitle'),
    })
  }, [mentionMatch, members, currentUserID, isDirectRoom, t])

  const activeMentionIndex = mentionOptions.length > 0 ? Math.min(mentionActiveIndex, mentionOptions.length - 1) : 0
  const mentionMenuVisible = Boolean(mentionMatch && (mentionOptions.length > 0 || membersLoading))

  // Runs after DialogSurface focuses its first button, so the composer wins.
  useEffect(() => composerRef.current?.focus(), [])

  useEffect(() => {
    stickToBottomRef.current = true
    pinnedScrollTopRef.current = null
    setMentionBindings([])
    setMentionMatch(null)
    setMentionActiveIndex(0)
  }, [roomID, rootID])

  useEffect(() => {
    if (mentionOptions.length === 0) {
      if (mentionActiveIndex !== 0) setMentionActiveIndex(0)
    } else if (mentionActiveIndex >= mentionOptions.length) {
      setMentionActiveIndex(mentionOptions.length - 1)
    }
  }, [mentionOptions.length, mentionActiveIndex])

  useEffect(() => {
    const active = mentionMenuRef.current?.querySelector<HTMLElement>('.mention-option.is-active')
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' })
  }, [activeMentionIndex, mentionOptions.length])

  useEffect(() => {
    let active = true
    AppService.ThreadMessages(roomID, rootID)
      .then((list) => {
        if (!active) return
        setMessages(list ?? [])
        setLoadError('')
      })
      .catch((error: unknown) => {
        if (active) setLoadError(describeError(error))
      })
    return () => { active = false }
  }, [roomID, rootID, revision, reload])

  const root = messages?.find((message) => message.id === rootID) ?? rootMessage
  const replies = (messages ?? []).filter((message) => message.id !== rootID)
  const replyCount = replies.length
  const use24Hour = preferenceBoolean(preferences, 'appearance.time_24_hour')

  useLayoutEffect(() => {
    const list = listRef.current
    if (list && stickToBottomRef.current) {
      list.scrollTop = list.scrollHeight
      pinnedScrollTopRef.current = list.scrollTop
    }
  }, [replyCount])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    return observeScrollChildren(list, () => {
      if (stickToBottomRef.current) {
        list.scrollTop = list.scrollHeight
        pinnedScrollTopRef.current = list.scrollTop
      }
    })
  }, [replyCount])

  function updateThreadMention(value: string, cursor: number) {
    setMentionMatch(mentionQueryAt(value, cursor))
    setMentionActiveIndex(0)
  }

  useLayoutEffect(() => {
    const pending = pendingMentionCaretRef.current
    if (!pending) return
    pendingMentionCaretRef.current = null
    const input = composerRef.current
    if (!input || input.value !== pending.text) return
    input.focus()
    input.setSelectionRange(pending.caret, pending.caret)
  }, [draft])

  function applyThreadMention(suggestion: MentionSuggestion) {
    if (!mentionMatch) return
    const inserted = insertMention(draft, mentionMatch.start, mentionMatch.end, suggestion, mentionBindings)
    pendingMentionCaretRef.current = { text: inserted.text, caret: inserted.caret }
    setDraft(inserted.text)
    setMentionBindings(inserted.bindings)
    setMentionMatch(null)
    setMentionActiveIndex(0)
  }

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    setSendError('')
    try {
      const adjusted = adjustMentionBindings(draft, text, mentionBindings)
      const prepared = prepareMentionSend(text, adjusted, {
        members,
        allowRoomMention: !isDirectRoom,
      })
      if (prepared.mentionUserIDs.length > 0 && typeof AppService.SendThreadReplyWithMentions === 'function') {
        await AppService.SendThreadReplyWithMentions(roomID, prepared.wireText, rootID, prepared.mentionUserIDs)
      } else {
        await AppService.SendThreadReply(roomID, prepared.wireText, rootID)
      }
      setDraft('')
      setMentionBindings([])
      setMentionMatch(null)
      setReload((value) => value + 1)
    } catch (error) {
      setSendError(describeError(error))
    } finally {
      setSending(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return
    if (mentionMatch && mentionOptions.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionActiveIndex((index) => (index + 1) % mentionOptions.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionActiveIndex((index) => (index - 1 + mentionOptions.length) % mentionOptions.length)
        return
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault()
        applyThreadMention(mentionOptions[activeMentionIndex] ?? mentionOptions[0])
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setMentionMatch(null)
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    void send()
  }

  return (
    <DialogScrim variant="drawer" className="room-info-scrim" onDismiss={onClose}>
      <DialogSurface className="room-info-dialog thread-panel" labelledBy="thread-title" onClose={onClose}>
        <header className="room-info-header">
          <div><span className="eyebrow">{t('thread.eyebrow')}</span><h2 id="thread-title">{t('thread.replyCount', { count: replyCount })}</h2></div>
          <button className="icon-button" type="button" aria-label={t('thread.close')} title={t('thread.close')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="thread-panel-messages" ref={listRef} role="log" aria-label={t('thread.messages')} aria-busy={messages === null && !loadError} onScroll={(event) => {
          const element = event.currentTarget
          syncPinnedScroll(element, stickToBottomRef, pinnedScrollTopRef, element.scrollHeight - element.scrollTop - element.clientHeight <= 48)
        }}>
          {root
            ? <div className="thread-root"><ThreadMessage message={root} own={isOwnMessage(root, currentUserID)} use24Hour={use24Hour} /></div>
            : messages !== null && <p className="thread-panel-note">{t('thread.originalUnavailable')}</p>}
          {messages === null && !loadError && <p className="thread-panel-note"><span className="loading-mark" />{t('thread.loading')}</p>}
          {loadError && <ErrorNotice message={`${t('thread.couldNotLoad')}: ${loadError}`} />}
          {messages !== null && replyCount === 0 && <p className="thread-panel-note"><MessagesSquare size={14} aria-hidden="true" />{t('thread.noReplies')}</p>}
          {replies.map((message) => <ThreadMessage key={message.id || message.transactionId} message={message} own={isOwnMessage(message, currentUserID)} use24Hour={use24Hour} />)}
        </div>
        <form className="thread-panel-composer" onSubmit={(event) => void send(event)}>
          {mentionMenuVisible && <div id="thread-mention-suggestions" ref={mentionMenuRef} className="mention-menu" role="listbox" aria-label={t('composer.mentionSomeone')}>
            {mentionOptions.map((suggestion, index) => <button key={suggestion.id} id={`thread-mention-option-${index}`} className={`mention-option ${index === activeMentionIndex ? 'is-active' : ''}`} type="button" role="option" aria-selected={index === activeMentionIndex} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setMentionActiveIndex(index)} onClick={() => applyThreadMention(suggestion)}>
              {suggestion.isRoom
                ? <span className="room-member-avatar is-room-mention" aria-hidden="true">@</span>
                : <Avatar uri={suggestion.avatar} label={suggestion.displayName} className="room-member-avatar" style={avatarStyle(suggestion.displayName)} />}
              <span><strong>{suggestion.displayName}</strong>{suggestion.subtitle && <small>{suggestion.subtitle}</small>}</span>
            </button>)}
            {membersLoading && !mentionOptions.some((option) => !option.isRoom) && <div className="mention-menu-status" role="status"><span className="loading-mark" />{t('composer.loadingMembers')}</div>}
          </div>}
          <textarea
            ref={composerRef}
            aria-label={t('thread.replyPlaceholder')}
            aria-controls={mentionMenuVisible ? 'thread-mention-suggestions' : undefined}
            aria-activedescendant={mentionOptions.length > 0 ? `thread-mention-option-${activeMentionIndex}` : undefined}
            aria-expanded={mentionMenuVisible ? true : undefined}
            placeholder={t('thread.replyPlaceholder')}
            rows={2}
            value={draft}
            onChange={(event) => {
              const nextValue = event.currentTarget.value
              const cursor = event.currentTarget.selectionStart
              setMentionBindings((current) => current.length === 0 ? current : adjustMentionBindings(draft, nextValue, current))
              setDraft(nextValue)
              updateThreadMention(nextValue, cursor)
            }}
            onClick={(event) => updateThreadMention(event.currentTarget.value, event.currentTarget.selectionStart)}
            onKeyUp={(event) => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                updateThreadMention(event.currentTarget.value, event.currentTarget.selectionStart)
              }
            }}
            onBlur={() => setMentionMatch(null)}
            onKeyDown={handleKeyDown}
          />
          <button className="is-primary" type="submit" aria-label={t('thread.sendReply')} title={t('thread.sendReply')} disabled={sending || !draft.trim()}><Send size={15} /></button>
        </form>
        {sendError && <ErrorNotice className="thread-panel-error" message={`${t('thread.couldNotSend')}: ${sendError}`} onDismiss={() => setSendError('')} />}
      </DialogSurface>
    </DialogScrim>
  )
}
