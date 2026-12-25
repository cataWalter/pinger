import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { AppService } from '../../bindings/mychat/desktop'
import type { Message } from '../../bindings/mychat/desktop/models.js'
import { describeError, mergeTimelineMessages, type TimelineListHandle } from '../appShared'
import { i18n } from '../i18n'
import {
  DISK_CACHE_TIMELINE_KEEP_COUNT,
  DISK_CACHE_TIMELINE_TRIM_THRESHOLD,
  LOW_SPEC_TIMELINE_KEEP_COUNT,
  LOW_SPEC_TIMELINE_TRIM_THRESHOLD,
  TIMELINE_KEEP_COUNT,
  TIMELINE_TRIM_THRESHOLD,
} from '../appConstants'

type SearchJump = { roomID: string; eventID: string; timelineCursor: number; context?: Message[] }
type MutableRef<T> = { current: T }

type RoomHistoryOptions = {
  selectedRoomID: string
  activeAccountID: string
  lowSpec?: boolean
  diskCache?: boolean
  selectedRoomRef: MutableRef<string>
  workspaceGenerationRef: MutableRef<number>
  messages: Message[]
  setMessages: Dispatch<SetStateAction<Message[]>>
  setError: Dispatch<SetStateAction<string>>
  pendingSearchJumpRef: MutableRef<SearchJump | null>
  timelineRef: MutableRef<HTMLDivElement | null>
  timelineListRef: MutableRef<TimelineListHandle | null>
  timelineHeightBeforePrepend: MutableRef<number | null>
  pinnedScrollTopRef?: MutableRef<number | null>
  roomSwitchRef: MutableRef<boolean>
  stickToBottomRef: MutableRef<boolean>
}

export function useRoomHistory({
  selectedRoomID,
  activeAccountID,
  lowSpec = false,
  diskCache = false,
  selectedRoomRef,
  workspaceGenerationRef,
  messages,
  setMessages,
  setError,
  pendingSearchJumpRef,
  timelineRef,
  timelineListRef,
  timelineHeightBeforePrepend,
  pinnedScrollTopRef,
  roomSwitchRef,
  stickToBottomRef,
}: RoomHistoryOptions) {
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [historyPageRevision, setHistoryPageRevision] = useState(0)
  const [olderCursor, setOlderCursor] = useState(0)
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const historyRoomIDRef = useRef('')
  const pendingHistoryRefreshRoomIDRef = useRef('')
  const lastObservedHistoryRevisionRef = useRef(0)
  const hasOlderRef = useRef(false)
  hasOlderRef.current = hasOlder
  // Scroll events can arrive before loadingOlder re-renders, so this closes the duplicate-fetch window.
  const loadingOlderRef = useRef(false)
  const trimmedMinCursorRef = useRef(0)
  const trimThreshold = diskCache
    ? DISK_CACHE_TIMELINE_TRIM_THRESHOLD
    : lowSpec
      ? LOW_SPEC_TIMELINE_TRIM_THRESHOLD
      : TIMELINE_TRIM_THRESHOLD
  const keepCount = diskCache
    ? DISK_CACHE_TIMELINE_KEEP_COUNT
    : lowSpec
      ? LOW_SPEC_TIMELINE_KEEP_COUNT
      : TIMELINE_KEEP_COUNT
  const trimThresholdRef = useRef(trimThreshold)
  trimThresholdRef.current = trimThreshold
  const keepCountRef = useRef(keepCount)
  keepCountRef.current = keepCount

  useEffect(() => {
    if (!selectedRoomID) {
      historyRoomIDRef.current = ''
      trimmedMinCursorRef.current = 0
      if (pinnedScrollTopRef) pinnedScrollTopRef.current = null
      setMessages([])
      setOlderCursor(0)
      setHasOlder(false)
      return
    }

    let active = true
    const generation = workspaceGenerationRef.current
    const searchJump = pendingSearchJumpRef.current?.roomID === selectedRoomID ? pendingSearchJumpRef.current : null
    if (pendingSearchJumpRef.current && !searchJump) pendingSearchJumpRef.current = null
    historyRoomIDRef.current = ''
    trimmedMinCursorRef.current = 0
    setLoadingHistory(true)
    setOlderCursor(0)
    setHasOlder(false)
    setLoadingOlder(false)
    timelineHeightBeforePrepend.current = null
    if (pinnedScrollTopRef) pinnedScrollTopRef.current = null
    roomSwitchRef.current = true
    stickToBottomRef.current = true
    void (async () => {
      try {
        let page = await AppService.History(selectedRoomID, 0)
        if (!active || workspaceGenerationRef.current !== generation) return
        let loadedMessages = page.messages ?? []
        let nextBefore = page.before
        let hasMore = page.hasMore
        let jumpPages = 0
        while (
          searchJump && searchJump.timelineCursor > 0 &&
          !loadedMessages.some((message) => message.id === searchJump.eventID) &&
          hasMore && nextBefore > searchJump.timelineCursor && jumpPages < 500
        ) {
          page = await AppService.History(selectedRoomID, nextBefore)
          if (!active || workspaceGenerationRef.current !== generation) return
          const olderMessages = page.messages ?? []
          if (olderMessages.length === 0 || page.before === nextBefore) {
            hasMore = false
            break
          }
          const loadedKeys = new Set(loadedMessages.map((message) => message.id || message.transactionId))
          loadedMessages = [...olderMessages.filter((message) => !loadedKeys.has(message.id || message.transactionId)), ...loadedMessages]
          nextBefore = page.before
          hasMore = page.hasMore
          jumpPages++
        }
        if (searchJump?.context?.length) loadedMessages = mergeTimelineMessages(loadedMessages, searchJump.context)
        historyRoomIDRef.current = selectedRoomID
        const matchedSearch = Boolean(searchJump && loadedMessages.some((message) => message.id === searchJump.eventID))
        if (matchedSearch) {
          stickToBottomRef.current = false
        } else if (loadedMessages.length > trimThresholdRef.current) {
          const kept = loadedMessages.slice(-keepCountRef.current)
          const boundary = kept[0]?.timelineCursor ?? 0
          if (boundary > 0) {
            loadedMessages = kept
            nextBefore = boundary
            hasMore = true
            trimmedMinCursorRef.current = boundary
          }
        }
        setMessages(loadedMessages)
        setOlderCursor(nextBefore)
        setHasOlder(hasMore)
        if (searchJump && !loadedMessages.some((message) => message.id === searchJump.eventID)) {
          pendingSearchJumpRef.current = null
          setError(i18n.t('workspace.errors.couldNotLoadSearchResult'))
        }
        if (pendingHistoryRefreshRoomIDRef.current === selectedRoomID) {
          pendingHistoryRefreshRoomIDRef.current = ''
          setHistoryRevision((revision) => revision + 1)
        }
      } catch (historyError) {
        if (active && workspaceGenerationRef.current === generation) setError(describeError(historyError))
      } finally {
        if (active && workspaceGenerationRef.current === generation) setLoadingHistory(false)
      }
    })()

    return () => { active = false }
  }, [activeAccountID, historyPageRevision, pendingSearchJumpRef, pinnedScrollTopRef, roomSwitchRef, selectedRoomID, setError, setMessages, stickToBottomRef, timelineHeightBeforePrepend, workspaceGenerationRef])

  useEffect(() => {
    const revisionChanged = historyRevision !== lastObservedHistoryRevisionRef.current
    lastObservedHistoryRevisionRef.current = historyRevision
    if (!selectedRoomID || historyRevision === 0) return
    const roomID = selectedRoomID
    if (historyRoomIDRef.current !== roomID) {
      if (revisionChanged) pendingHistoryRefreshRoomIDRef.current = roomID
      return
    }

    let active = true
    const generation = workspaceGenerationRef.current
    AppService.History(roomID, 0)
      .then((page) => {
        if (!active || selectedRoomRef.current !== roomID || workspaceGenerationRef.current !== generation) return
        setMessages((current) => {
          const minCursor = trimmedMinCursorRef.current
          const minTime = minCursor > 0 ? (current[0]?.timestamp ?? 0) : 0
          const refreshed = minCursor > 0
            ? (page.messages ?? []).filter((message) => (
              message.timelineCursor > 0 ? message.timelineCursor >= minCursor : message.timestamp >= minTime
            ))
            : (page.messages ?? [])
          return mergeTimelineMessages(current, refreshed)
        })
        if (!hasOlderRef.current) setOlderCursor(page.before)
        if (page.hasMore) setHasOlder(true)
      })
      .catch((historyError: unknown) => {
        if (active) setError(describeError(historyError))
      })

    return () => { active = false }
  }, [activeAccountID, historyRevision, selectedRoomID, selectedRoomRef, setError, setMessages, workspaceGenerationRef])

  async function loadOlderMessages() {
    if (!selectedRoomID || !hasOlder || loadingOlder || loadingOlderRef.current) return false
    const roomID = selectedRoomID
    const generation = workspaceGenerationRef.current
    timelineHeightBeforePrepend.current = timelineRef.current?.scrollHeight ?? null
    loadingOlderRef.current = true
    setLoadingOlder(true)
    try {
      const page = await AppService.History(roomID, olderCursor)
      if (selectedRoomRef.current !== roomID || workspaceGenerationRef.current !== generation) return false
      setMessages((current) => {
        const currentKeys = new Set(current.map((message) => message.id || message.transactionId))
        const olderMessages = (page.messages ?? []).filter((message) => !currentKeys.has(message.id || message.transactionId))
        if (olderMessages.length === 0) {
          timelineHeightBeforePrepend.current = null
          if (!page.hasMore) trimmedMinCursorRef.current = 0
          return current
        }
        const oldestCursor = olderMessages[0]?.timelineCursor ?? 0
        trimmedMinCursorRef.current = page.hasMore && oldestCursor > 0 ? oldestCursor : 0
        return [...olderMessages, ...current]
      })
      setOlderCursor(page.before)
      setHasOlder(page.hasMore && page.before !== olderCursor)
      return true
    } catch (historyError) {
      if (workspaceGenerationRef.current !== generation) return false
      setError(describeError(historyError))
      timelineHeightBeforePrepend.current = null
      return false
    } finally {
      if (workspaceGenerationRef.current === generation && timelineListRef.current?.virtualized) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      }
      if (workspaceGenerationRef.current === generation) {
        loadingOlderRef.current = false
        setLoadingOlder(false)
      }
    }
  }

  const loadOlderMessagesRef = useRef(loadOlderMessages)
  loadOlderMessagesRef.current = loadOlderMessages

  // Fill a viewport that cannot scroll yet; pagination stops when the cursor stops advancing.
  useEffect(() => {
    const timeline = timelineRef.current
    if (!selectedRoomID || loadingHistory || loadingOlder || !hasOlder) return
    if (!timeline || timeline.clientHeight <= 0 || timeline.scrollHeight > timeline.clientHeight) return
    if (timelineListRef.current?.virtualized || timeline.querySelector('.virtual-timeline')) return
    void loadOlderMessagesRef.current()
  }, [hasOlder, loadingHistory, loadingOlder, messages, selectedRoomID, timelineListRef, timelineRef])

  // Dropped messages are reloaded through olderCursor, so trimming only the oldest rows is lossless.
  useLayoutEffect(() => {
    if (!selectedRoomID || loadingHistory || loadingOlder || loadingOlderRef.current || pendingSearchJumpRef.current) return
    if (!stickToBottomRef.current || messages.length <= trimThreshold) return
    const kept = messages.slice(-keepCount)
    const boundary = kept[0]?.timelineCursor ?? 0
    if (boundary <= 0) return
    trimmedMinCursorRef.current = boundary
    setMessages(kept)
    setOlderCursor(boundary)
    setHasOlder(true)
  }, [keepCount, loadingHistory, loadingOlder, loadingOlderRef, messages, pendingSearchJumpRef, selectedRoomID, setMessages, stickToBottomRef, trimThreshold])

  return {
    loadingHistory,
    setLoadingHistory,
    historyRevision,
    setHistoryRevision,
    setHistoryPageRevision,
    historyRoomIDRef,
    pendingHistoryRefreshRoomIDRef,
    olderCursor,
    setOlderCursor,
    hasOlder,
    setHasOlder,
    hasOlderRef,
    loadingOlder,
    setLoadingOlder,
    loadingOlderRef,
    loadOlderMessages,
  }
}