import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { useMediaGallery } from './hooks/useMediaGallery'
import { useMatrixBatch } from './useMatrixBatch'
import { applyEditedMessages, applyReactionDeltas, applyRedactedEvents, preserveMessageKey } from './messages'
import { adjustMentionBindings } from './mentions'
import { type MatrixUpdate, describeError, isTextEntryTarget, mergeTimelineMessages, preferenceBoolean } from './appShared'
import { observeScrollChildren } from './dom'
import { refreshMediaVisibility } from './avatar'
import { announce } from './announcer'
import { i18n } from './i18n'
import { getVolatileAIDraft } from './volatileAIDrafts'
import type { useTimelineScroll } from './useTimelineScroll'

export function useMediaGalleryState(app: ReturnType<typeof useTimelineScroll>) {
  const { activeAccountID, activeUnreadMarker, composeDraftStore, composerEmojiControlRef, composerInputRef, emojiPickerOpen, focusTimelineMessage, historyRoomIDRef, jumpToUnread, loadingHistory, messageSearchStore, messages, moveTimelineFocus, pendingSearchJumpRef, pinTimelineToBottom, preferences, quickSwitcherInputRef, roomDraftMentionsRef, roomDrafts, roomSwitchRef, roomsRef, selectedRoomID, selectedRoomRef, setAgentEditor, setAgentSettingsError, setComposeText, setEditTarget, setEmojiPickerOpen, setError, setHistoryRevision, setLeaveConfirmOpen, setMentionBindings, setMentionStart, setMessages, setReplyTarget, setRoomInfoOpen, setRoomMembers, setRoomMembersError, setRoomMembersLoading, setSearchOpen, setTypingUsers, setUnreadMarker, singleKeyShortcuts, snapshot, stickToBottomRef, timelineHeightBeforePrepend, timelineListRef, timelineRef, timelineResizeObserverRef, uiOverlayStore, unreadMarkerID, volatileAIDrafts } = app
  const volatileAIDraftsRef = useRef(volatileAIDrafts)
  volatileAIDraftsRef.current = volatileAIDrafts
  const [roomMembersReload, setRoomMembersReload] = useState(0)
  const membersLoadedRoomKeyRef = useRef('')
  const membersFetchedReadyKeyRef = useRef('')
  const lastHandledReloadRef = useRef(0)
  const retryRoomMembers = useCallback(() => setRoomMembersReload((value) => value + 1), [])

  function handleTimelineKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || isTextEntryTarget(event.target)) return
    const target = event.target instanceof HTMLElement ? event.target : null
    const row = target?.closest<HTMLElement>('[data-event-id]')
    if (!row && target !== event.currentTarget) return

    if (!singleKeyShortcuts && event.key.length === 1) return

    if (event.key === 'ArrowDown' || event.key === 'j' || event.key === 'J') {
      if (event.key.startsWith('Arrow') && target !== row && target !== event.currentTarget) return
      event.preventDefault()
      moveTimelineFocus(1)
    } else if (event.key === 'ArrowUp' || event.key === 'k' || event.key === 'K') {
      if (event.key.startsWith('Arrow') && target !== row && target !== event.currentTarget) return
      event.preventDefault()
      moveTimelineFocus(-1)
    } else if (event.key === 'Home' && (target === row || target === event.currentTarget)) {
      event.preventDefault()
      moveTimelineFocus(1, 'first')
    } else if (event.key === 'End' && (target === row || target === event.currentTarget)) {
      event.preventDefault()
      moveTimelineFocus(-1, 'last')
    } else if (event.key.toLowerCase() === 'u') {
      if (jumpToUnread()) event.preventDefault()
      else if (!activeUnreadMarker && !loadingHistory) announce(i18n.t('workspace.timeline.noUnreadMessages'))
    } else if (event.key.toLowerCase() === 'r' && row) {
      const message = messages.find((item) => item.id === row.dataset.eventId || item.transactionId === row.dataset.eventId)
      if (!message?.id || message.id.startsWith('~')) return
      event.preventDefault()
      setEditTarget(null)
      setReplyTarget(message)
      requestAnimationFrame(() => composerInputRef.current?.focus())
    }
  }

  useLayoutEffect(() => {
    const timeline = timelineRef.current
    if (!timeline) return
    const previousHeight = timelineHeightBeforePrepend.current
    if (previousHeight !== null) {
      if (!timelineListRef.current?.virtualized && !stickToBottomRef.current) {
        timeline.scrollTop += timeline.scrollHeight - previousHeight
        refreshMediaVisibility(timeline)
      }
      timelineHeightBeforePrepend.current = null
      if (!stickToBottomRef.current) return
    }
    if (pendingSearchJumpRef.current?.roomID === selectedRoomID) {
      roomSwitchRef.current = false
      return
    }
    if (roomSwitchRef.current || stickToBottomRef.current) {
      pinTimelineToBottom(timeline)
      if (!roomSwitchRef.current || historyRoomIDRef.current === selectedRoomID) roomSwitchRef.current = false
    }
  }, [historyRoomIDRef, messages, pendingSearchJumpRef, pinTimelineToBottom, selectedRoomID, unreadMarkerID, roomSwitchRef, stickToBottomRef, timelineHeightBeforePrepend, timelineListRef, timelineRef])

  // Media, fonts, and composer or banner changes resize the timeline without changing `messages`.
  // Re-pin to the newest message after each resize while the reader is following the conversation.
  useLayoutEffect(() => {
    const timeline = timelineRef.current
    if (!timeline) return
    return observeScrollChildren(
      timeline,
      () => {
        const current = timelineRef.current
        if (current && stickToBottomRef.current) pinTimelineToBottom(current)
      },
      '[data-virtuoso-scroller], [data-viewport-type="window"], [data-testid="virtuoso-item-list"]',
      timelineResizeObserverRef,
    )
  }, [messages, pinTimelineToBottom, selectedRoomID, stickToBottomRef, timelineRef, timelineResizeObserverRef])

  useEffect(() => {
    return () => {
      timelineResizeObserverRef.current?.disconnect()
      timelineResizeObserverRef.current = null
    }
  }, [timelineResizeObserverRef])

  useEffect(() => {
    setSearchOpen(false)
    messageSearchStore.reset()
    setRoomInfoOpen(false)
    setAgentEditor(null)
    setAgentSettingsError('')
    setLeaveConfirmOpen(false)
    const restoredDraft = getVolatileAIDraft(volatileAIDraftsRef.current, activeAccountID, selectedRoomID)?.text ?? roomDrafts.get(selectedRoomID) ?? ''
    const savedMentions = roomDraftMentionsRef.current.get(`${activeAccountID}:${selectedRoomID}`) ?? []
    setMentionBindings(savedMentions.length > 0 && restoredDraft ? adjustMentionBindings(restoredDraft, restoredDraft, savedMentions).filter((b) => restoredDraft.slice(b.start, b.end) === b.token) : [])
    setMentionStart(-1)
    setEmojiPickerOpen(false)
    setTypingUsers([])
    setComposeText(restoredDraft)
    const openedRoom = roomsRef.current.find((room) => room.id === selectedRoomID)
    setUnreadMarker(openedRoom && openedRoom.unread > 0
      ? { scope: `${activeAccountID}:${selectedRoomID}`, count: openedRoom.unread, messageID: '', seen: false, offscreen: false }
      : null)
    stickToBottomRef.current = true
    setReplyTarget(null)
    setEditTarget(null)
  }, [selectedRoomID, activeAccountID, roomDraftMentionsRef, roomDrafts, messageSearchStore, roomsRef, stickToBottomRef, setAgentEditor, setAgentSettingsError, setComposeText, setEditTarget, setEmojiPickerOpen, setLeaveConfirmOpen, setMentionBindings, setMentionStart, setReplyTarget, setRoomInfoOpen, setSearchOpen, setTypingUsers, setUnreadMarker])

  useEffect(() => {
    if (!emojiPickerOpen) return
    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && composerEmojiControlRef.current?.contains(event.target)) return
      setEmojiPickerOpen(false)
    }
    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setEmojiPickerOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [emojiPickerOpen, composerEmojiControlRef, setEmojiPickerOpen])

  useEffect(() => {
    let wasOpen = uiOverlayStore.getSnapshot().quickSwitcherOpen
    let frame: number | null = null
    const focusIfOpened = () => {
      const isOpen = uiOverlayStore.getSnapshot().quickSwitcherOpen
      if (isOpen && !wasOpen) {
        frame = window.requestAnimationFrame(() => quickSwitcherInputRef.current?.focus())
      }
      wasOpen = isOpen
    }
    if (wasOpen) frame = window.requestAnimationFrame(() => quickSwitcherInputRef.current?.focus())
    const unsubscribe = uiOverlayStore.subscribe(focusIfOpened)
    return () => {
      unsubscribe()
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [quickSwitcherInputRef, uiOverlayStore])

  const membersSyncReady = Boolean(snapshot?.syncReady && snapshot?.connectionState === 'connected')

  useEffect(() => {
    if (!selectedRoomID) {
      membersLoadedRoomKeyRef.current = ''
      membersFetchedReadyKeyRef.current = ''
      setRoomMembers([])
      setRoomMembersLoading(false)
      setRoomMembersError('')
      return
    }
    const roomKey = `${activeAccountID}:${selectedRoomID}`
    const roomChanged = membersLoadedRoomKeyRef.current !== roomKey
    const explicitRetry = roomMembersReload !== lastHandledReloadRef.current
    lastHandledReloadRef.current = roomMembersReload
    // Only re-fetch without a room change or explicit retry when sync becomes ready after a cold-cache load.
    if (!roomChanged && !explicitRetry && (!membersSyncReady || membersFetchedReadyKeyRef.current === roomKey)) {
      return
    }
    let active = true
    if (roomChanged) {
      membersLoadedRoomKeyRef.current = roomKey
      setRoomMembers([])
    }
    setRoomMembersLoading(true)
    setRoomMembersError('')
    AppService.RoomMembers(selectedRoomID)
      .then((members) => {
        if (!active) return
        setRoomMembers(members ?? [])
        if (membersSyncReady) membersFetchedReadyKeyRef.current = roomKey
      })
      .catch((membersError: unknown) => {
        if (active) setRoomMembersError(describeError(membersError))
      })
      .finally(() => {
        if (active) setRoomMembersLoading(false)
      })
    return () => { active = false }
  }, [selectedRoomID, activeAccountID, membersSyncReady, roomMembersReload, setRoomMembers, setRoomMembersError, setRoomMembersLoading])

  useEffect(() => {
    const roomID = selectedRoomID
    if (!roomID || !preferenceBoolean(preferences, 'privacy.send_typing', true)) return
    let timeout: number | null = null
    let typingSent = false
    const scheduleTyping = () => {
      if (timeout !== null) window.clearTimeout(timeout)
      timeout = window.setTimeout(() => {
        timeout = null
        const hasDraft = Boolean(composeDraftStore.getText().trim())
        if (!hasDraft && !typingSent) return
        const timeoutMilliseconds = hasDraft ? 5000 : 0
        typingSent = hasDraft
        void AppService.SetTyping(roomID, timeoutMilliseconds).catch(() => undefined)
      }, 350)
    }
    scheduleTyping()
    const unsubscribe = composeDraftStore.subscribe(scheduleTyping)
    return () => {
      unsubscribe()
      if (timeout !== null) window.clearTimeout(timeout)
      if (typingSent) {
        typingSent = false
        void AppService.SetTyping(roomID, 0).catch(() => undefined)
      }
    }
  }, [composeDraftStore, selectedRoomID, preferences, setError])

  const matrixUpdateHandlerRef = useRef<((update: MatrixUpdate, options?: { skipHistoryFallback?: boolean; deliveredMessageIDs?: Set<string> }) => void) | null>(null)

  useMatrixBatch<MatrixUpdate>((batch) => {
    const selectedRoomID = selectedRoomRef.current
    const incomingForSelected = selectedRoomID
      ? (batch.new_messages ?? []).filter((item) => item.roomId === selectedRoomID).map((item) => item.message)
      : []
    const deliveredMessageIDs = new Set<string>()
    for (const msg of incomingForSelected) {
      if (msg.id) deliveredMessageIDs.add(msg.id)
    }

    const handledMessagesInPlace = incomingForSelected.length > 0 && historyRoomIDRef.current === selectedRoomID
    if (incomingForSelected.length > 0) {
      if (handledMessagesInPlace) {
        setMessages((current) => mergeTimelineMessages(current, incomingForSelected))
      } else {
        setHistoryRevision((revision) => revision + 1)
      }
    }

    const editedForSelected = selectedRoomID
      ? (batch.edited_messages ?? []).filter((item) => item.roomId === selectedRoomID).map((item) => item.message)
      : []
    const handledEditInPlace = editedForSelected.length > 0 && historyRoomIDRef.current === selectedRoomID
    if (editedForSelected.length > 0) {
      if (handledEditInPlace) {
        setMessages((current) => applyEditedMessages(current, editedForSelected))
      } else {
        setHistoryRevision((revision) => revision + 1)
      }
    }

    const redactedForSelected = selectedRoomID
      ? (batch.redacted_event_ids ?? []).filter((item) => item.roomId === selectedRoomID).map((item) => item.eventId)
      : []
    const handledRedactionInPlace = redactedForSelected.length > 0 && historyRoomIDRef.current === selectedRoomID
    if (redactedForSelected.length > 0) {
      if (handledRedactionInPlace) {
        setMessages((current) => applyRedactedEvents(current, redactedForSelected))
      } else {
        setHistoryRevision((revision) => revision + 1)
      }
    }

    const reactionsForSelected = selectedRoomID
      ? (batch.reaction_deltas ?? []).filter((item) => item.roomId === selectedRoomID)
      : []
    const handledReactionInPlace = reactionsForSelected.length > 0 && historyRoomIDRef.current === selectedRoomID
    if (reactionsForSelected.length > 0) {
      if (handledReactionInPlace) {
        setMessages((current) => applyReactionDeltas(current, reactionsForSelected))
      } else {
        setHistoryRevision((revision) => revision + 1)
      }
    }

    const receiptsForSelected = selectedRoomID
      ? (batch.read_receipts ?? []).filter((receipt) => receipt.roomId === selectedRoomID)
      : []
    const handledReceiptInPlace = receiptsForSelected.some((receipt) => receipt.timestamp > 0 && Boolean(receipt.eventId))
    if (receiptsForSelected.length > 0) {
      const latestReceipt = receiptsForSelected[receiptsForSelected.length - 1]
      if (latestReceipt.timestamp > 0 && latestReceipt.eventId) {
        setMessages((current) => current.map((msg) => (
          msg.own && msg.id === latestReceipt.eventId && msg.seenAt !== latestReceipt.timestamp
            ? preserveMessageKey(msg, { ...msg, seenAt: latestReceipt.timestamp })
            : msg
        )))
      } else {
        setHistoryRevision((revision) => revision + 1)
      }
    }

    for (const delta of batch.room_deltas ?? []) {
      matrixUpdateHandlerRef.current?.(delta.update, {
        skipHistoryFallback: handledMessagesInPlace || handledEditInPlace || handledRedactionInPlace || handledReactionInPlace || handledReceiptInPlace,
        deliveredMessageIDs,
      })
    }

    for (const typing of batch.typing_updates ?? []) {
      if (typing.roomId === selectedRoomID) {
        const nextUsers = typing.userIds ?? []
        setTypingUsers((current) => current.length === nextUsers.length && current.every((user, index) => user === nextUsers[index])
          ? current
          : nextUsers)
      }
    }
  })

  const {
    open: mediaGalleryOpen,
    filter: mediaGalleryFilter,
    setFilter: setMediaGalleryFilter,
    items: mediaGalleryItems,
    loading: mediaGalleryLoading,
    scanned: mediaGalleryScanned,
    error: mediaGalleryError,
    close: closeMediaGallery,
    openGallery: openMediaGallery,
  } = useMediaGallery({ selectedRoomID, activeAccountID, loadingHistory, historyRoomIDRef, messages, selectedRoomRef })

  useEffect(() => {
    const searchJump = pendingSearchJumpRef.current
    if (!searchJump || searchJump.roomID !== selectedRoomID || loadingHistory || historyRoomIDRef.current !== selectedRoomID) return
    if (!messages.some((message) => message.id === searchJump.eventID)) return
    pendingSearchJumpRef.current = null
    stickToBottomRef.current = false
    requestAnimationFrame(() => focusTimelineMessage(searchJump.eventID))
  }, [focusTimelineMessage, historyRoomIDRef, loadingHistory, messages, selectedRoomID, pendingSearchJumpRef, stickToBottomRef])
  return { ...app, handleTimelineKeyDown, matrixUpdateHandlerRef, mediaGalleryOpen, mediaGalleryFilter, setMediaGalleryFilter, mediaGalleryItems, mediaGalleryLoading, mediaGalleryScanned, mediaGalleryError, closeMediaGallery, openMediaGallery, retryRoomMembers }
}
