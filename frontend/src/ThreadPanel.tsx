import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Clipboard } from '@wailsio/runtime'
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleAlert, Clock3, Copy, FileText, Loader2, MessagesSquare, Paperclip, Pencil, RotateCcw, Send, Smile, Trash2, X } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import type { Member, Message } from '../bindings/mychat/desktop/models.js'
import { announce } from './announcer'
import { RedactDialog } from './appLazyDialogs'
import { ContextMenu } from './ContextMenu'
import { DialogScrim, DialogSurface } from './DialogSurface'
import { DialogHeader } from './DialogHeader'
import { Avatar, describeError, displayMessageBody, formatBytes, isOwnMessage, maxAttachmentBytes, preferenceBoolean, preferenceString, requestLocalAsset, senderAvatarStyle, type PreferenceValues } from './appShared'
import { refreshMediaVisibility } from './avatar'
import { activeLocale } from './i18n'
import { adjustMentionBindings, filterMentionSuggestions, insertMention, mentionQueryAt, prepareMentionSend, type MentionBinding, type MentionQuery, type MentionSuggestion } from './mentions'
import { filterViewerMediaItems, hasGalleryMedia, mediaGalleryMessageKey } from './mediaGallery'
import { adjacentMediaIndex, type MediaNavigation } from './mediaViewer'
import { MediaViewerDialog } from './MediaViewerDialog'
import { observeScrollChildren, syncPinnedScroll } from './dom'
import { ErrorNotice } from './ErrorNotice'
import type { RoomDrafts } from './roomDrafts'
import { SYSTEM_THEME_NAME, themeModeForPreference } from './themes'
import { ThreadMessageItem } from './ThreadMessageItem'

type ThreadStagedAttachment = {
  id: string
  file: File
  previewURL: string
  status?: 'sending' | 'failed' | 'sent'
  error?: string
}

type StagedDrop = { token: string; name: string; type: string }

// Native drops arrive as staged tokens; read each one into a File so it is sent like any other thread attachment.
async function readStagedDrop(entry: StagedDrop): Promise<File> {
  const path = `/media/ipc/staged/${encodeURIComponent(entry.token)}`
  const response = await fetch(path)
  if (!response.ok) throw new Error(`staged drop ${entry.name} unavailable: ${response.status}`)
  const file = new File([await response.blob()], entry.name, { type: entry.type })
  void fetch(path, { method: 'DELETE' }).catch(() => undefined)
  return file
}

export function ThreadPanel({ roomID, rootID, rootMessage, revision, currentUserID, preferences, members = [], membersLoading = false, isDirectRoom = false, roomDrafts, canForward = false, onForwardMessage, onClose, docked = false, dropHandlerRef }: {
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
  canForward?: boolean
  onForwardMessage?: (message: Message) => void
  onClose: () => void
  docked?: boolean
  /** Global (Go WindowFilesDropped) drops delegate here while the thread is open. */
  dropHandlerRef?: { current: ((files: (File | { token?: string; name: string; type: string; size?: number; previewUrl?: string; data?: string })[]) => void) | null }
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
  const [stagedFiles, setStagedFiles] = useState<ThreadStagedAttachment[]>([])
  const stagedFilesRef = useRef<ThreadStagedAttachment[]>([])
  stagedFilesRef.current = stagedFiles
  const [sendError, setSendError] = useState('')
  const [contextMenu, setContextMenu] = useState<{ message: Message; x: number; y: number } | null>(null)
  const [reactingMessageID, setReactingMessageID] = useState('')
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
  // Register while mounted so global drops (Go WindowFilesDropped) land in the
  // thread composer instead of the main room composer.
  useEffect(() => {
    if (!dropHandlerRef) return
    dropHandlerRef.current = (entries) => {
      stageThreadFiles(entries.filter((entry): entry is File => entry instanceof File))
      const tokens = entries.filter((entry): entry is StagedDrop => !(entry instanceof File) && typeof entry.token === 'string' && entry.token !== '')
      if (tokens.length === 0) return
      void Promise.allSettled(tokens.map((entry) => readStagedDrop(entry))).then((results) => {
        stageThreadFiles(results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])))
        const failed = results.flatMap((result, index) => (result.status === 'rejected' ? [tokens[index].name] : []))
        if (failed.length > 0) setSendError(t('errors.droppedFileUnavailable', { name: failed.join(', ') }))
      })
    }
    return () => { if (dropHandlerRef.current) dropHandlerRef.current = null }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- stageThreadFiles closes over current staged state; re-registering it is cheap.
  }, [dropHandlerRef, roomID, rootID])

  const ctrlEnterToSend = preferenceBoolean(preferences, 'composer.ctrl_enter')
  const spellCheckEnabled = preferenceBoolean(preferences, 'composer.spellcheck')
  const systemPrefersDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
  const reactionColorScheme = themeModeForPreference(preferenceString(preferences, 'appearance.theme', SYSTEM_THEME_NAME), systemPrefersDark)

  useEffect(() => () => {
    for (const item of stagedFilesRef.current) {
      if (item.previewURL.startsWith('blob:')) URL.revokeObjectURL(item.previewURL)
    }
  }, [])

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
      refreshMediaVisibility(list)
    }
  }, [replyCount])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    return observeScrollChildren(list, () => {
      if (stickToBottomRef.current) {
        list.scrollTop = list.scrollHeight
        pinnedScrollTopRef.current = list.scrollTop
        refreshMediaVisibility(list)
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

  function stageThreadFiles(files: File[]) {
    if (files.length === 0) return
    setSendError('')
    const staged: ThreadStagedAttachment[] = []
    for (const file of files) {
      if (file.size > maxAttachmentBytes) {
        setSendError(t('errors.attachmentTooLarge', { name: file.name || t('composer.attachmentFallback') }))
        continue
      }
      staged.push({
        id: globalThis.crypto?.randomUUID?.() ?? `thread-staged-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewURL: file.type.startsWith('image/') && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '',
      })
    }
    if (staged.length > 0) setStagedFiles((current) => [...current, ...staged])
  }

  function removeStagedFile(item: ThreadStagedAttachment) {
    if (item.previewURL.startsWith('blob:')) URL.revokeObjectURL(item.previewURL)
    setStagedFiles((current) => current.filter((candidate) => candidate.id !== item.id))
  }

  function moveStagedFile(index: number, delta: number) {
    const target = index + delta
    setStagedFiles((current) => {
      if (index < 0 || index >= current.length || target < 0 || target >= current.length) return current
      const next = current.slice()
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
    const item = stagedFiles[index]
    if (item) {
      announce(t('composer.attachmentMoved', {
        name: item.file.name || t('composer.attachmentFallback'),
        position: target + 1,
        total: stagedFiles.length,
      }))
    }
  }

  async function uploadOneStagedFile(item: ThreadStagedAttachment) {
    const name = item.file.name || t('composer.attachmentFallback')
    setStagedFiles((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: 'sending', error: undefined } : candidate))
    try {
      const query = new URLSearchParams({ filename: item.file.name || 'attachment', threadRootId: rootID })
      const bytes = new Uint8Array(await item.file.arrayBuffer())
      await requestLocalAsset(`/media/ipc/attachment/${encodeURIComponent(roomID)}?${query}`, {
        method: 'POST',
        headers: { 'Content-Type': item.file.type || 'application/octet-stream' },
        body: bytes,
      })
      setStagedFiles((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: 'sent' } : candidate))
      announce(t('composer.attachmentSent', { name }))
    } catch (uploadError) {
      const message = describeError(uploadError)
      setStagedFiles((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: 'failed', error: message } : candidate))
      throw uploadError
    }
  }

  async function retryStagedFile(item: ThreadStagedAttachment) {
    if (sending || uploading) return
    setUploading(true)
    setSendError('')
    try {
      await uploadOneStagedFile(item)
      removeStagedFile(item)
      setReload((value) => value + 1)
    } catch (uploadError) {
      setSendError(describeError(uploadError))
    } finally {
      setUploading(false)
    }
  }

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const text = draft.trim()
    const pendingFiles = stagedFilesRef.current.slice()
    if ((!text && pendingFiles.length === 0) || sending || uploading) return
    setSending(true)
    setSendError('')
    let uploadedAny = false
    try {
      if (pendingFiles.length > 0) {
        setUploading(true)
        for (const item of pendingFiles) {
          await uploadOneStagedFile(item)
          removeStagedFile(item)
          uploadedAny = true
        }
        setUploading(false)
      }
      if (text) {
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
      }
      setReload((value) => value + 1)
    } catch (error) {
      if (uploadedAny) setReload((value) => value + 1)
      setSendError(describeError(error))
    } finally {
      setUploading(false)
      setSending(false)
    }
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    stageThreadFiles(files)
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData?.files ?? [])
    if (files.length === 0) return
    event.preventDefault()
    stageThreadFiles(files)
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    stageThreadFiles(files)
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

  async function copyMessage(message: Message, includeTimestamp = preferenceBoolean(preferences, 'clipboard.copy_timestamp')) {
    const body = displayMessageBody(message).trim()
    if (!body) return
    const prefix = includeTimestamp && message.timestamp > 0
      ? `[${new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(message.timestamp))}] ${message.senderName || message.sender}: `
      : ''
    try {
      await Clipboard.SetText(`${prefix}${body}`)
    } catch (copyError) {
      setSendError(describeError(copyError))
    }
  }

  function startReaction(message: Message) {
    if (!message.id || message.id.startsWith('~') || message.redacted || message.sending) return
    if (preferenceBoolean(preferences, 'reactions.quick_enabled', true)) {
      setReactingMessageID(message.id)
      return
    }
    void toggleReaction(message, preferenceString(preferences, 'reactions.default_emoji', '') || '👍')
  }

  const threadAllMessages = useMemo(() => (root ? [root, ...replies] : replies), [root, replies])
  const senderByEventID = useMemo(() => {
    const senders = new Map<string, string>()
    for (const message of threadAllMessages) {
      if (message.id) senders.set(message.id, message.sender || message.senderName)
    }
    return senders
  }, [threadAllMessages])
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
  const menuBody = menuMessage ? displayMessageBody(menuMessage).trim() : ''
  const menuForwardableMedia = Boolean(menuMessage && menuMessage.mediaUri && !menuMessage.decryptionError)

  return (
    <>
    <DialogScrim variant={docked ? 'docked' : 'drawer'} className={docked ? undefined : 'room-info-scrim'} onDismiss={docked ? undefined : onClose}>
      <DialogSurface className={`room-info-dialog thread-panel${docked ? ' dock-panel' : ''}`} labelledBy="thread-title" onClose={onClose} onDragOver={handleDragOver} onDrop={handleDrop}>
        <DialogHeader titleID="thread-title" eyebrow={t('thread.eyebrow')} title={t('thread.replyCount', { count: replyCount })} onClose={onClose} closeLabel={t('thread.close')} />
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
              replySenderID={root.replyToEventId ? senderByEventID.get(root.replyToEventId) : undefined}
              reacting={Boolean(root.id && reactingMessageID === root.id)}
              reactionColorScheme={reactionColorScheme}
              onCancelEdit={() => setEditingMessageID('')}
              onSaveEdit={(text) => saveMessageEdit(root, text)}
              onToggleReaction={(emoji) => void toggleReaction(root, emoji)}
              onSelectReaction={(emoji) => { setReactingMessageID(''); void toggleReaction(root, emoji) }}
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
              replySenderID={message.replyToEventId ? senderByEventID.get(message.replyToEventId) : undefined}
              reacting={Boolean(message.id && reactingMessageID === message.id)}
              reactionColorScheme={reactionColorScheme}
              onCancelEdit={() => setEditingMessageID('')}
              onSaveEdit={(text) => saveMessageEdit(message, text)}
              onToggleReaction={(emoji) => void toggleReaction(message, emoji)}
              onSelectReaction={(emoji) => { setReactingMessageID(''); void toggleReaction(message, emoji) }}
              onOpenContextMenu={(target, x, y) => setContextMenu({ message: target, x, y })}
              onOpenMediaViewer={(target, startTime = 0) => setViewer({ key: mediaGalleryMessageKey(target), message: target, startTime })}
            />
          ))}
        </div>
        {stagedFiles.length > 0 && (
          <ul className="composer-staged-attachments thread-staged-attachments" aria-label={t('composer.attachmentsToSend')}>
            {stagedFiles.map((item, index) => {
              const fallbackName = item.file.name || t('composer.attachmentFallback')
              const sizeLabel = formatBytes(item.file.size)
              const retryLabel = t('composer.retryAttachmentNamed', { name: fallbackName })
              return (
                <li key={item.id} className={item.status ? `is-${item.status}` : undefined} aria-busy={item.status === 'sending' || undefined}>
                  <span className="attachment-thumbnail">{item.previewURL ? <img src={item.previewURL} alt={t('composer.imagePreviewAlt')} /> : <FileText size={19} aria-hidden="true" />}</span>
                  <span className="attachment-copy">{!item.previewURL && <strong title={fallbackName}>{fallbackName}</strong>}<small>{sizeLabel}</small></span>
                  <button className="icon-button attachment-remove" type="button" aria-label={t('composer.removeAttachmentNamed', { name: item.file.name || t('composer.attachmentFallback').toLowerCase() })} title={t('composer.removeAttachment')} disabled={sending || uploading} onClick={() => removeStagedFile(item)}><X size={14} /></button>
                  <span className="attachment-footer">
                    <span className="attachment-status">
                      {item.status === 'sending' && <><Loader2 size={12} aria-hidden="true" /><span>{t('composer.attachmentSending')}</span></>}
                      {item.status === 'failed' && <><CircleAlert size={12} aria-hidden="true" /><span title={item.error} aria-description={item.error}>{t('composer.attachmentFailed')}</span></>}
                      {item.status === 'sent' && <Check size={14} role="img" aria-label={t('composer.attachmentSent', { name: fallbackName })} />}
                    </span>
                    {item.status === 'failed' && <button className="icon-button attachment-retry" type="button" disabled={sending || uploading} aria-label={retryLabel} title={retryLabel} onClick={() => void retryStagedFile(item)}><RotateCcw size={14} /></button>}
                    {stagedFiles.length > 1 && <span className="attachment-order">
                      <button className="icon-button" type="button" aria-label={t('composer.moveAttachmentEarlier', { name: fallbackName })} title={t('composer.moveAttachmentEarlier', { name: fallbackName })} disabled={sending || uploading || index === 0} onClick={() => moveStagedFile(index, -1)}><ChevronLeft size={14} /></button>
                      <button className="icon-button" type="button" aria-label={t('composer.moveAttachmentLater', { name: fallbackName })} title={t('composer.moveAttachmentLater', { name: fallbackName })} disabled={sending || uploading || index === stagedFiles.length - 1} onClick={() => moveStagedFile(index, 1)}><ChevronRight size={14} /></button>
                    </span>}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        <form className="thread-panel-composer" onSubmit={(event) => void send(event)}>
          <input ref={fileInputRef} className="visually-hidden" type="file" aria-hidden="true" tabIndex={-1} multiple onChange={handleFileInput} />
          {mentionMenuVisible && <div id="thread-mention-suggestions" ref={mentionMenuRef} className="mention-menu" role="listbox" aria-label={t('composer.mentionSomeone')}>
            {mentionOptions.map((suggestion, index) => <button key={suggestion.id} id={`thread-mention-option-${index}`} className={`mention-option ${index === activeMentionIndex ? 'is-active' : ''}`} type="button" role="option" aria-selected={index === activeMentionIndex} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setMentionActiveIndex(index)} onClick={() => applyThreadMention(suggestion)}>
              {suggestion.isRoom
                ? <span className="room-member-avatar is-room-mention" aria-hidden="true">@</span>
                : <Avatar uri={suggestion.avatar} label={suggestion.displayName} className="room-member-avatar" style={senderAvatarStyle(suggestion.id || suggestion.displayName)} />}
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
          <button className="is-primary" type="submit" aria-label={t('thread.sendReply')} title={t('thread.sendReply')} disabled={sending || uploading || (!draft.trim() && stagedFiles.length === 0)}><Send size={15} /></button>
        </form>
        {uploading && <p className="thread-panel-note thread-panel-status" role="status">{t('uiPolish.thread.uploading')}</p>}
        {sendError && <ErrorNotice className="thread-panel-error" message={`${t('thread.couldNotSend')}: ${sendError}`} onDismiss={() => setSendError('')} />}
      </DialogSurface>
    </DialogScrim>
    {contextMenu && menuMessage && (
      <ContextMenu x={contextMenu.x} y={contextMenu.y} label={t('uiPolish.thread.messageActions')} onClose={() => setContextMenu(null)}>
        <button type="button" role="menuitem" aria-label={t('workspace.messageMenu.addReaction')} disabled={!menuManageable || menuMessage.sending} onClick={() => { setContextMenu(null); startReaction(menuMessage) }}>
          <Smile size={14} /><span>{t('workspace.messageMenu.react')}</span>
        </button>
        <button type="button" role="menuitem" disabled={!menuBody} onClick={() => { setContextMenu(null); void copyMessage(menuMessage) }}>
          <Copy size={14} /><span>{t('workspace.messageMenu.copy')}</span>
        </button>
        <button type="button" role="menuitem" aria-label={t('workspaceAccessible.copyMessageWithTimestamp')} disabled={!menuBody} onClick={() => { setContextMenu(null); void copyMessage(menuMessage, true) }}>
          <Clock3 size={14} /><span>{t('workspace.messageMenu.copyTimestamp')}</span>
        </button>
        {onForwardMessage && (
          <button type="button" role="menuitem" aria-label={t('workspaceAccessible.forwardMessage')} disabled={!menuManageable || !canForward || (!menuBody && !menuForwardableMedia) || Boolean(menuMessage.decryptionError)} onClick={() => { setContextMenu(null); onForwardMessage(menuMessage) }}>
            <ArrowUpRight size={14} /><span>{t('workspace.messageMenu.forward')}</span>
          </button>
        )}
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
