import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Clipboard } from '@wailsio/runtime'
import { Copy, MessagesSquare, Paperclip, Pencil, Send, Trash2, X } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import type { Member, Message } from '../bindings/mychat/desktop/models.js'
import { RedactDialog } from './appLazyDialogs'
import { ContextMenu } from './ContextMenu'
import { DialogScrim, DialogSurface } from './DialogSurface'
import { Avatar, avatarStyle, describeError, displayMessageBody, isOwnMessage, maxAttachmentBytes, preferenceBoolean, requestLocalAsset, type PreferenceValues } from './appShared'
import { adjustMentionBindings, filterMentionSuggestions, insertMention, mentionQueryAt, prepareMentionSend, type MentionBinding, type MentionQuery, type MentionSuggestion } from './mentions'
import { filterViewerMediaItems, hasGalleryMedia, mediaGalleryMessageKey } from './mediaGallery'
import { adjacentMediaIndex, type MediaNavigation } from './mediaViewer'
import { MediaViewerDialog } from './MediaViewerDialog'
import { observeScrollChildren, syncPinnedScroll } from './dom'
import { ErrorNotice } from './ErrorNotice'
import type { RoomDrafts } from './roomDrafts'
import { ThreadMessageItem } from './ThreadMessageItem'

export function ThreadPanel({ roomID, rootID, rootMessage, revision, currentUserID, preferences, members = [], membersLoading = false, isDirectRoom = false, roomDrafts, onClose }: {
  roomID: string
  rootID: string
  rootMessage?: Message
  revision: number
  currentUserID: string
  preferences: PreferenceValues
  members?: Member[]
  membersLoading?: boolean
  isDirectRoom?: boolean
  roomDrafts?: RoomDrafts
  onClose: () => void
}) {
  const { t } = useTranslation()
  const threadDraftKey = `thread:${roomID}:${rootID}`
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [draft, setDraft] = useState(() => roomDrafts?.get(threadDraftKey) ?? '')
  const [mentionBindings, setMentionBindings] = useState<MentionBinding[]>([])
  const [mentionMatch, setMentionMatch] = useState<MentionQuery | null>(null)
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0)
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [sendError, setSendError] = useState('')
  const [contextMenu, setContextMenu] = useState<{ message: Message; x: number; y: number } | null>(null)
  const [editingMessageID, setEditingMessageID] = useState('')
  const [redactTarget, setRedactTarget] = useState<Message | null>(null)
  const [redacting, setRedacting] = useState(false)
  const [viewer, setViewer] = useState<{ key: string; message: Message; startTime: number } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const pendingMentionCaretRef = useRef<{ text: string; caret: number } | null>(null)
  const stickToBottomRef = useRef(true)
  const pinnedScrollTopRef = useRef<number | null>(null)
  const ctrlEnterToSend = preferenceBoolean(preferences, 'composer.ctrl_enter')
  const spellCheckEnabled = preferenceBoolean(preferences, 'composer.spellcheck')

  const updateDraft = (next: string) => {
    setDraft(next)
    if (next) roomDrafts?.set(threadDraftKey, next)
    else roomDrafts?.delete(threadDraftKey)
  }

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
    updateDraft(inserted.text)
    setMentionBindings(inserted.bindings)
    setMentionMatch(null)
    setMentionActiveIndex(0)
  }

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || sending || uploading) return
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
      updateDraft('')
      setMentionBindings([])
      setMentionMatch(null)
      setReload((value) => value + 1)
    } catch (error) {
      setSendError(describeError(error))
    } finally {
      setSending(false)
    }
  }

  async function uploadThreadFiles(files: File[]) {
    if (files.length === 0 || uploading || sending) return
    setUploading(true)
    setSendError('')
    try {
      let uploadedAny = false
      for (const file of files) {
        if (file.size > maxAttachmentBytes) {
          setSendError(t('errors.attachmentTooLarge', { name: file.name || 'Attachments' }))
          continue
        }
        const query = new URLSearchParams({ filename: file.name || 'attachment', threadRootId: rootID })
        const bytes = new Uint8Array(await file.arrayBuffer())
        await requestLocalAsset(`/media/ipc/attachment/${encodeURIComponent(roomID)}?${query}`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: bytes,
        })
        uploadedAny = true
      }
      if (uploadedAny) setReload((value) => value + 1)
    } catch (uploadError) {
      setSendError(describeError(uploadError))
    } finally {
      setUploading(false)
    }
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    void uploadThreadFiles(files)
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData?.files ?? [])
    if (files.length === 0) return
    event.preventDefault()
    void uploadThreadFiles(files)
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    void uploadThreadFiles(files)
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer?.types?.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
  }

  async function toggleReaction(message: Message, emoji: string) {
    if (!message.id || message.id.startsWith('~')) return
    setSendError('')
    try {
      if (message.reacted?.[emoji]) await AppService.RemoveReaction(roomID, message.id, emoji)
      else await AppService.React(roomID, message.id, emoji)
      setReload((value) => value + 1)
    } catch (reactionError) {
      setSendError(describeError(reactionError))
    }
  }

  async function saveMessageEdit(message: Message, nextText: string) {
    setSendError('')
    try {
      await AppService.EditMessage(roomID, nextText, message.id)
      setReload((value) => value + 1)
      return true
    } catch (editError) {
      setSendError(describeError(editError))
      return false
    }
  }

  async function confirmDeleteMessage() {
    if (!redactTarget || !redactTarget.id || redactTarget.id.startsWith('~') || redacting) return
    const target = redactTarget
    setRedacting(true)
    setSendError('')
    try {
      await AppService.RedactMessage(roomID, target.id)
      setRedactTarget(null)
      setReload((value) => value + 1)
    } catch (deleteError) {
      setRedactTarget(null)
      setSendError(describeError(deleteError))
    } finally {
      setRedacting(false)
    }
  }

  async function copyMessage(message: Message) {
    const body = displayMessageBody(message).trim()
    if (!body) return
    try {
      await Clipboard.SetText(body)
    } catch (copyError) {
      setSendError(describeError(copyError))
    }
  }

  const threadAllMessages = useMemo(() => (root ? [root, ...replies] : replies), [root, replies])
  const mediaItems = useMemo(() => filterViewerMediaItems(threadAllMessages.filter(hasGalleryMedia)), [threadAllMessages])
  const viewedIndex = viewer ? mediaItems.findIndex((item) => mediaGalleryMessageKey(item) === viewer.key) : -1

  function navigateViewer(target: MediaNavigation) {
    if (mediaItems.length === 0) return
    if (target === 'first' || target === 'last') {
      const edge = mediaItems[target === 'first' ? 0 : mediaItems.length - 1]
      if (edge) setViewer({ key: mediaGalleryMessageKey(edge), message: edge, startTime: 0 })
      return
    }
    const next = adjacentMediaIndex(viewedIndex, mediaItems.length, target === 'previous' ? -1 : 1)
    if (next !== null) setViewer({ key: mediaGalleryMessageKey(mediaItems[next]), message: mediaItems[next], startTime: 0 })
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
    if (event.key !== 'Enter') return
    if (ctrlEnterToSend) {
      if (!(event.ctrlKey || event.metaKey)) return
    } else if (event.shiftKey) {
      return
    }
    event.preventDefault()
    void send()
  }

  const menuMessage = contextMenu?.message ?? null
  const menuManageable = Boolean(menuMessage && menuMessage.id && !menuMessage.id.startsWith('~') && !menuMessage.redacted)
  const menuOwn = Boolean(menuMessage && isOwnMessage(menuMessage, currentUserID))
  const menuIsText = Boolean(menuMessage && (!menuMessage.mediaType || menuMessage.mediaType === 'm.text') && !menuMessage.mediaUri && !menuMessage.mediaMime)

  return (
    <>
    <DialogScrim variant="drawer" className="room-info-scrim" onDismiss={onClose}>
      <DialogSurface className="room-info-dialog thread-panel" labelledBy="thread-title" onClose={onClose} onDragOver={handleDragOver} onDrop={handleDrop}>
        <header className="room-info-header">
          <div><span className="eyebrow">{t('thread.eyebrow')}</span><h2 id="thread-title">{t('thread.replyCount', { count: replyCount })}</h2></div>
          <button className="icon-button" type="button" aria-label={t('thread.close')} title={t('thread.close')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="thread-panel-messages" ref={listRef} role="log" aria-label={t('thread.messages')} aria-busy={messages === null && !loadError} onScroll={(event) => {
          const element = event.currentTarget
          syncPinnedScroll(element, stickToBottomRef, pinnedScrollTopRef, element.scrollHeight - element.scrollTop - element.clientHeight <= 48)
        }}>
          {root
            ? <div className="thread-root"><ThreadMessageItem
              roomID={roomID}
              message={root}
              own={isOwnMessage(root, currentUserID)}
              use24Hour={use24Hour}
              preferences={preferences}
              editing={Boolean(root.id && editingMessageID === root.id)}
              spellCheck={spellCheckEnabled}
              onCancelEdit={() => setEditingMessageID('')}
              onSaveEdit={(text) => saveMessageEdit(root, text)}
              onToggleReaction={(emoji) => void toggleReaction(root, emoji)}
              onOpenContextMenu={(message, x, y) => setContextMenu({ message, x, y })}
              onOpenMediaViewer={(message, startTime = 0) => setViewer({ key: mediaGalleryMessageKey(message), message, startTime })}
            /></div>
            : messages !== null && <p className="thread-panel-note">{t('thread.originalUnavailable')}</p>}
          {messages === null && !loadError && <p className="thread-panel-note"><span className="loading-mark" />{t('thread.loading')}</p>}
          {loadError && <ErrorNotice message={`${t('thread.couldNotLoad')}: ${loadError}`} />}
          {messages !== null && replyCount === 0 && <p className="thread-panel-note"><MessagesSquare size={14} aria-hidden="true" />{t('thread.noReplies')}</p>}
          {replies.map((message) => (
            <ThreadMessageItem
              key={message.id || message.transactionId}
              roomID={roomID}
              message={message}
              own={isOwnMessage(message, currentUserID)}
              use24Hour={use24Hour}
              preferences={preferences}
              editing={Boolean(message.id && editingMessageID === message.id)}
              spellCheck={spellCheckEnabled}
              onCancelEdit={() => setEditingMessageID('')}
              onSaveEdit={(text) => saveMessageEdit(message, text)}
              onToggleReaction={(emoji) => void toggleReaction(message, emoji)}
              onOpenContextMenu={(target, x, y) => setContextMenu({ message: target, x, y })}
              onOpenMediaViewer={(target, startTime = 0) => setViewer({ key: mediaGalleryMessageKey(target), message: target, startTime })}
            />
          ))}
        </div>
        <form className="thread-panel-composer" onSubmit={(event) => void send(event)}>
          <input ref={fileInputRef} className="visually-hidden" type="file" aria-hidden="true" tabIndex={-1} multiple onChange={handleFileInput} />
          {mentionMenuVisible && <div id="thread-mention-suggestions" ref={mentionMenuRef} className="mention-menu" role="listbox" aria-label={t('composer.mentionSomeone')}>
            {mentionOptions.map((suggestion, index) => <button key={suggestion.id} id={`thread-mention-option-${index}`} className={`mention-option ${index === activeMentionIndex ? 'is-active' : ''}`} type="button" role="option" aria-selected={index === activeMentionIndex} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setMentionActiveIndex(index)} onClick={() => applyThreadMention(suggestion)}>
              {suggestion.isRoom
                ? <span className="room-member-avatar is-room-mention" aria-hidden="true">@</span>
                : <Avatar uri={suggestion.avatar} label={suggestion.displayName} className="room-member-avatar" style={avatarStyle(suggestion.displayName)} />}
              <span><strong>{suggestion.displayName}</strong>{suggestion.subtitle && <small>{suggestion.subtitle}</small>}</span>
            </button>)}
            {membersLoading && !mentionOptions.some((option) => !option.isRoom) && <div className="mention-menu-status" role="status"><span className="loading-mark" />{t('composer.loadingMembers')}</div>}
          </div>}
          <button
            className="icon-button thread-attach-button"
            type="button"
            aria-label={t('uiPolish.thread.attachFile')}
            title={t('uiPolish.thread.attachFile')}
            disabled={uploading || sending}
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip size={15} />
          </button>
          <textarea
            ref={composerRef}
            aria-label={t('thread.replyPlaceholder')}
            aria-controls={mentionMenuVisible ? 'thread-mention-suggestions' : undefined}
            aria-activedescendant={mentionOptions.length > 0 ? `thread-mention-option-${activeMentionIndex}` : undefined}
            aria-expanded={mentionMenuVisible ? true : undefined}
            placeholder={t('thread.replyPlaceholder')}
            spellCheck={spellCheckEnabled}
            autoCorrect={spellCheckEnabled ? 'on' : 'off'}
            autoCapitalize={spellCheckEnabled ? 'sentences' : 'off'}
            rows={2}
            value={draft}
            onChange={(event) => {
              const nextValue = event.currentTarget.value
              const cursor = event.currentTarget.selectionStart
              setMentionBindings((current) => current.length === 0 ? current : adjustMentionBindings(draft, nextValue, current))
              updateDraft(nextValue)
              updateThreadMention(nextValue, cursor)
            }}
            onPaste={handlePaste}
            onClick={(event) => updateThreadMention(event.currentTarget.value, event.currentTarget.selectionStart)}
            onKeyUp={(event) => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                updateThreadMention(event.currentTarget.value, event.currentTarget.selectionStart)
              }
            }}
            onBlur={() => setMentionMatch(null)}
            onKeyDown={handleKeyDown}
          />
          <button className="is-primary" type="submit" aria-label={t('thread.sendReply')} title={t('thread.sendReply')} disabled={sending || uploading || !draft.trim()}><Send size={15} /></button>
        </form>
        {uploading && <p className="thread-panel-note thread-panel-status" role="status">{t('uiPolish.thread.uploading')}</p>}
        {sendError && <ErrorNotice className="thread-panel-error" message={`${t('thread.couldNotSend')}: ${sendError}`} onDismiss={() => setSendError('')} />}
      </DialogSurface>
    </DialogScrim>
    {contextMenu && menuMessage && (
      <ContextMenu x={contextMenu.x} y={contextMenu.y} label={t('uiPolish.thread.messageActions')} onClose={() => setContextMenu(null)}>
        <button type="button" role="menuitem" disabled={!displayMessageBody(menuMessage).trim()} onClick={() => { setContextMenu(null); void copyMessage(menuMessage) }}>
          <Copy size={14} /><span>{t('workspace.messageMenu.copy')}</span>
        </button>
        {menuOwn && menuManageable && menuIsText && (
          <button type="button" role="menuitem" onClick={() => { setContextMenu(null); setEditingMessageID(menuMessage.id) }}>
            <Pencil size={13} /><span>{t('workspace.messageMenu.edit')}</span>
          </button>
        )}
        {menuOwn && menuManageable && (
          <>
            <div className="context-menu-separator" role="separator" />
            <button type="button" role="menuitem" className="is-danger" onClick={() => { setContextMenu(null); setRedactTarget(menuMessage) }}>
              <Trash2 size={13} /><span>{t('workspace.messageMenu.delete')}</span>
            </button>
          </>
        )}
      </ContextMenu>
    )}
    {redactTarget && (
      <Suspense fallback={null}>
        <RedactDialog
          busy={redacting}
          onCancel={() => { if (!redacting) setRedactTarget(null) }}
          onConfirm={() => void confirmDeleteMessage()}
        />
      </Suspense>
    )}
    {viewer && (
      <MediaViewerDialog
        roomID={roomID}
        message={viewer.message}
        startTime={viewer.startTime}
        position={viewedIndex >= 0 ? { current: viewedIndex + 1, total: mediaItems.length } : undefined}
        canNavigatePrevious={viewedIndex > 0}
        canNavigateNext={viewedIndex >= 0 && viewedIndex < mediaItems.length - 1}
        onClose={() => setViewer(null)}
        onNavigate={navigateViewer}
        singleKeyShortcuts={preferenceBoolean(preferences, 'shortcuts.single_keys', true)}
      />
    )}
    </>
  )
}
