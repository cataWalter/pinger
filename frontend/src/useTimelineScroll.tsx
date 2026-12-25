import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { preferredScrollBehavior } from './appShared'
import { firstUnreadMessageID, preferenceBoolean, timelineMessageID, isNeedsReplyRoom } from './appShared'
import { refreshMediaVisibility } from './avatar'
import { announce } from './announcer'
import { i18n } from './i18n'
import type { useInboxState } from './useInboxState'

export function useTimelineScroll(app: ReturnType<typeof useInboxState>) {
  const { activeThread, activeUnreadMarker, answeredShortcut, leaveConfirmOpen, markRoomAnsweredRef, messagesRef, pinnedScrollTopRef, preferencesRef, reactingMessageID, redactTarget, roomInfoOpen, roomsByID, selectedRoomID, selectedRoomRef, setMessageContextMenu, setOpenThread, setPreferenceRef, setReactingMessageID, setRoomContextMenu, setUnreadMarker, settingsStore, singleKeyShortcuts, stickToBottomRef, timelineListRef, timelineRef, uiOverlayStore, visibleMessages } = app
  const { currentUserIDRef, hasOlder, historyRoomIDRef, loadOlderMessages, loadingHistory, loadingOlder, olderCursor } = app
  const [unreadRequest, setUnreadRequest] = useState<{ scope: string } | null>(null)
  const unreadJumpPending = Boolean(unreadRequest && unreadRequest.scope === activeUnreadMarker?.scope)

  useEffect(() => {
    selectedRoomRef.current = selectedRoomID
    void AppService.SetActiveRoom(selectedRoomID)
  }, [selectedRoomID, selectedRoomRef])

  useEffect(() => {
    const handleContentBlurShortcut = (event: globalThis.KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) return
      if (!event.shiftKey || event.altKey || event.repeat || event.isComposing || event.key.toLowerCase() !== 'p') return
      event.preventDefault()
      event.stopPropagation()
      void setPreferenceRef.current('privacy.incognito', !preferenceBoolean(preferencesRef.current, 'privacy.incognito'))
    }
    const handleHideImagesShortcut = (event: globalThis.KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) return
      if (!event.shiftKey || event.altKey || event.repeat || event.isComposing || event.key.toLowerCase() !== 'i') return
      event.preventDefault()
      event.stopPropagation()
      void setPreferenceRef.current('appearance.hide_images_and_videos', !preferenceBoolean(preferencesRef.current, 'appearance.hide_images_and_videos'))
    }

    window.addEventListener('keydown', handleContentBlurShortcut)
    window.addEventListener('keydown', handleHideImagesShortcut)
    return () => {
      window.removeEventListener('keydown', handleContentBlurShortcut)
      window.removeEventListener('keydown', handleHideImagesShortcut)
    }
  }, [preferencesRef, setPreferenceRef])

  useEffect(() => {
    const handleGlobalAnsweredShortcut = (event: globalThis.KeyboardEvent) => {
      if (!singleKeyShortcuts || event.repeat || event.altKey || event.metaKey || event.ctrlKey || event.key.toUpperCase() !== answeredShortcut) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]'))) return
      const { settingsOpen } = settingsStore.getSnapshot()
      const { quickSwitcherOpen, roomContextMenu } = uiOverlayStore.getSnapshot()
      if (settingsOpen || roomInfoOpen || activeThread || leaveConfirmOpen || redactTarget || quickSwitcherOpen) return
      const roomID = roomContextMenu?.roomID ?? selectedRoomID
      const room = roomsByID.get(roomID)
      if (!room || !isNeedsReplyRoom(room)) return
      event.preventDefault()
      void markRoomAnsweredRef.current(roomID)
    }
    window.addEventListener('keydown', handleGlobalAnsweredShortcut)
    return () => window.removeEventListener('keydown', handleGlobalAnsweredShortcut)
  }, [activeThread, answeredShortcut, singleKeyShortcuts, leaveConfirmOpen, roomInfoOpen, redactTarget, selectedRoomID, markRoomAnsweredRef, roomsByID, settingsStore, uiOverlayStore])

  useEffect(() => {
    let activeCleanup: (() => void) | null = null
    let lastRoomMenu = uiOverlayStore.getSnapshot().roomContextMenu
    let lastMsgMenu = uiOverlayStore.getSnapshot().messageContextMenu

    const syncListeners = () => {
      const { roomContextMenu, messageContextMenu } = uiOverlayStore.getSnapshot()
      if (roomContextMenu === lastRoomMenu && messageContextMenu === lastMsgMenu && activeCleanup) return
      lastRoomMenu = roomContextMenu
      lastMsgMenu = messageContextMenu
      activeCleanup?.()
      activeCleanup = null
      if (!roomContextMenu && !messageContextMenu) return
      const dismissOnOutsideClick = (event: globalThis.PointerEvent) => {
        if (event.target instanceof Element && event.target.closest('.context-menu')) return
        setRoomContextMenu(null)
        setMessageContextMenu(null)
      }
      const dismissOnEscape = (event: globalThis.KeyboardEvent) => {
        if (event.key !== 'Escape') return
        setRoomContextMenu(null)
        setMessageContextMenu(null)
      }
      const frame = window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.context-menu button')?.focus())
      document.addEventListener('pointerdown', dismissOnOutsideClick)
      window.addEventListener('keydown', dismissOnEscape)
      activeCleanup = () => {
        window.cancelAnimationFrame(frame)
        document.removeEventListener('pointerdown', dismissOnOutsideClick)
        window.removeEventListener('keydown', dismissOnEscape)
      }
    }

    syncListeners()
    const unsubscribe = uiOverlayStore.subscribe(syncListeners)
    return () => {
      unsubscribe()
      activeCleanup?.()
    }
  }, [setMessageContextMenu, setRoomContextMenu, uiOverlayStore])

  // The reaction picker used to be toggled off by its own toolbar button, which
  // now lives in the right-click menu. Give it a dismissal path of its own.
  useEffect(() => {
    if (!reactingMessageID) return
    const dismissOnOutsideClick = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.reaction-picker')) return
      setReactingMessageID('')
    }
    const dismissOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setReactingMessageID('')
    }
    document.addEventListener('pointerdown', dismissOnOutsideClick)
    window.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOnOutsideClick)
      window.removeEventListener('keydown', dismissOnEscape)
    }
  }, [reactingMessageID, setReactingMessageID])

  function isNearBottom(element: HTMLElement, tolerance = 140) {
    return element.scrollHeight - element.scrollTop - element.clientHeight <= tolerance
  }

  function isNearTop(element: HTMLElement, tolerance = 240) {
    return element.scrollTop <= tolerance
  }

  const pinTimelineToBottom = useCallback((timeline: HTMLElement) => {
    timeline.scrollTop = timeline.scrollHeight
    pinnedScrollTopRef.current = timeline.scrollTop
    refreshMediaVisibility(timeline)
  }, [pinnedScrollTopRef])

  function scrollTimelineToBottom(behavior: ScrollBehavior = 'auto') {
    const timeline = timelineRef.current
    if (!timeline) return
    const resolved = preferredScrollBehavior(behavior)
    pinnedScrollTopRef.current = resolved === 'auto' ? timeline.scrollHeight : timeline.scrollTop
    if (resolved === 'auto') timeline.scrollTop = timeline.scrollHeight
    else if (typeof timeline.scrollTo === 'function') timeline.scrollTo({ top: timeline.scrollHeight, behavior: resolved })
    else timeline.scrollTop = timeline.scrollHeight
    if (resolved === 'auto') {
      pinnedScrollTopRef.current = timeline.scrollTop
      refreshMediaVisibility(timeline)
    }
    timelineListRef.current?.scrollToLatest?.(resolved)
  }

  function jumpToLatest() {
    stickToBottomRef.current = true
    scrollTimelineToBottom('smooth')
  }

  function openThreadPanel(rootID: string) {
    const roomID = selectedRoomRef.current
    if (roomID && rootID.startsWith('$')) setOpenThread({ roomID, rootID })
  }

  const focusTimelineMessage = useCallback((eventID: string) => {
    const timeline = timelineRef.current
    if (!timeline || !eventID) return
    // Replies shown under a loaded thread root open their thread instead.
    const loaded = messagesRef.current
    const threadReply = loaded.find((message) => message.id === eventID && message.threadRootId)
    if (threadReply && loaded.some((message) => message.id === threadReply.threadRootId)) {
      if (selectedRoomRef.current) setOpenThread({ roomID: selectedRoomRef.current, rootID: threadReply.threadRootId })
      return
    }
    stickToBottomRef.current = false
    const target = Array.from(timeline.querySelectorAll<HTMLElement>('[data-event-id]'))
      .find((element) => element.dataset.eventId === eventID)
    if (!target || timelineListRef.current?.virtualized) {
      if (timelineListRef.current?.focusMessage(eventID)) return
    }
    if (!target) return
    target.scrollIntoView?.({ behavior: preferredScrollBehavior(), block: 'center' })
    target.focus({ preventScroll: true })
  }, [messagesRef, selectedRoomRef, setOpenThread, stickToBottomRef, timelineListRef, timelineRef])

  function jumpToUnread() {
    if (!activeUnreadMarker) return false
    if (activeUnreadMarker.messageID) {
      setUnreadMarker((current) => current?.scope === activeUnreadMarker.scope ? { ...current, seen: true, offscreen: false } : current)
      focusTimelineMessage(activeUnreadMarker.messageID)
      return true
    }
    if (!unreadJumpPending) {
      stickToBottomRef.current = false
      setUnreadRequest({ scope: activeUnreadMarker.scope })
    }
    return true
  }

  const resolveUnreadJump = useEffectEvent(() => {
    const request = unreadRequest
    const marker = activeUnreadMarker
    const finish = () => setUnreadRequest((current) => current === request ? null : current)
    if (request && request.scope !== marker?.scope) finish()
    if (!marker || loadingHistory || historyRoomIDRef.current !== selectedRoomID) return
    const messageID = marker.messageID || firstUnreadMessageID(visibleMessages, marker.count, currentUserIDRef.current, !hasOlder)
    if (messageID) {
      if (!marker.messageID || unreadJumpPending) {
        setUnreadMarker((current) => current?.scope === marker.scope ? {
          ...current, messageID, seen: current.seen || unreadJumpPending, offscreen: unreadJumpPending ? false : current.offscreen,
        } : current)
      }
      if (unreadJumpPending) {
        focusTimelineMessage(messageID)
        finish()
      }
    } else if (unreadJumpPending && !loadingOlder) {
      if (hasOlder) {
        void loadOlderMessages().then((loaded) => { if (!loaded) finish() })
      } else {
        announce(i18n.t('workspace.timeline.unreadPositionUnavailable', { defaultValue: 'Could not find the first unread message' }))
        finish()
      }
    }
  })

  useEffect(() => {
    const frame = requestAnimationFrame(() => resolveUnreadJump())
    return () => cancelAnimationFrame(frame)
  }, [activeUnreadMarker, hasOlder, loadingHistory, loadingOlder, olderCursor, selectedRoomID, unreadRequest, visibleMessages])

  function focusTimelineItem(index: number) {
    const message = visibleMessages[index]
    if (message) focusTimelineMessage(timelineMessageID(message))
  }

  function moveTimelineFocus(direction: number, boundary?: 'first' | 'last') {
    const timeline = timelineRef.current
    if (!timeline) return
    const items = visibleMessages
    if (items.length === 0) return
    if (boundary) {
      focusTimelineItem(boundary === 'first' ? 0 : items.length - 1)
      return
    }
    const activeItem = document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>('[data-event-id]')
      : null
    const currentIndex = activeItem ? items.findIndex((message) => timelineMessageID(message) === activeItem.dataset.eventId) : -1
    const nextIndex = currentIndex < 0
      ? direction > 0 ? 0 : items.length - 1
      : currentIndex + direction
    if (nextIndex >= 0 && nextIndex < items.length) focusTimelineItem(nextIndex)
  }
  return { ...app, isNearBottom, isNearTop, pinTimelineToBottom, scrollTimelineToBottom, jumpToLatest, jumpToUnread, unreadJumpPending, openThreadPanel, focusTimelineMessage, focusTimelineItem, moveTimelineFocus }
}
