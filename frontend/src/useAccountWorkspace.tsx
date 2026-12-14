import { useEffect } from 'react'
import { useRef, useState } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { type Room, type Snapshot, type SuggestedReplies } from '../bindings/mychat/desktop/models.js'
import { isLocalAIRoomID, localAIChatIDFromRoomID } from './localAIChats'
import { clearParkedChatTranslations } from './chatTranslationStash'
import { describeError, isNeedsReplyRoom, preferenceBoolean } from './appShared'
import { i18n } from './i18n'
import { isUnansweredRoom, isUnreadRoom, roomActivityAt } from './rooms'
import { appendAIDraft, dropArchivedVolatileAIDrafts, getVolatileAIDraft, setVolatileAIDraft } from './volatileAIDrafts'
import { deleteStoredSuggestedReplies, dropArchivedSuggestedReplies, getStoredSuggestedReplies, setStoredSuggestedReplies } from './volatileSuggestedReplies'
import { AutoSuggestedReplies, type AutoSuggestedRepliesHooks } from './autoSuggestedReplies'
import { useMatrixBatch } from './useMatrixBatch'
import type { useAIRequests } from './useAIRequests'

// AI_DRAFT_REQUEST_TIMEOUT_MS is slightly above the backend's 10 minute completion limit.
const AI_DRAFT_REQUEST_TIMEOUT_MS = 11 * 60 * 1000

export function useAccountWorkspace(app: ReturnType<typeof useAIRequests>) {
  const { archivedPreferenceKey, composeTextRef, preferences, roomDrafts, roomRefinements, roomScope, rooms, setVolatileAIDrafts, setVolatileSuggestedReplies, volatileAIDrafts, volatileSuggestedReplies } = app
  const { activeAIRequestRef, activeAccountID, aiEnabled, busy, cancelAIRequest, chatTranslationAIRequestRef, chatTranslationRequestRef, clearRoomSelection, closeLanguageTutor, editTarget, filteredRooms, handleRoomKeyDown, historyRoomIDRef, imageSendRun, languageTutorRequestRef, lastReadEventByRoom, loadingOlderRef, newAIRequestID, openRoomContextMenu, pendingHistoryRefreshRoomIDRef, pendingSearchJumpRef, roomButtonActionsRef, roomSelectionAnchorRef, selectLocalAIChat, selectedRoomID, selectedRoomRef, setAIPanel, setChatTranslation, setComposeText, setEditTarget, setForwardingMessage, setGeneratedImageReview, setImageSendRun, setLanguageTutorState, setLeaveConfirmOpen, setLoadingOlder, setLocalAIChatOpen, setMediaApproval, setMentionBindings, setMessageContextMenu, setMessages, setMobilePane, setRedactTarget, setReplyTarget, setRoomContextMenu, setRoomInfoOpen, setRoomMembers, setScheduledDraft, setScheduledJobs, setScheduledJobsOpen, setScheduledTimes, setSearchNextBatch, setSearchOpen, setSearchResults, setSelectedRoomID, setSelectedRoomIDs, setSnapshot, setSuggestedReplies, setSummaryStatus, setTypingUsers, setUndoRoomID, showRoom, suggestedReplies, suggestedRepliesRequestRef, summaryLoadingRef, undoToastTimerRef, workspaceGenerationRef } = app
  const [aiReplyDraftBatch, setAIReplyDraftBatch] = useState({
    status: 'idle' as 'idle' | 'running' | 'complete' | 'cancelled',
    completed: 0,
    total: 0,
    failures: [] as string[],
    notice: '',
  })
  const replyDraftBatchRef = useRef<{ accountID: string; requestIDs: Set<string>; cancelled: boolean } | null>(null)
  const [aiSuggestionBatch, setAISuggestionBatch] = useState({
    status: 'idle' as 'idle' | 'running' | 'complete' | 'cancelled',
    completed: 0,
    total: 0,
    failures: [] as string[],
    notice: '',
  })
  const suggestionBatchRef = useRef<{ accountID: string; requestIDs: Set<string>; cancelled: boolean } | null>(null)
  const autoDraftHooksRef = useRef<AutoSuggestedRepliesHooks<SuggestedReplies> | null>(null)
  const [autoDrafts] = useState(() => new AutoSuggestedReplies<SuggestedReplies>(() => {
    if (!autoDraftHooksRef.current) throw new Error('Automatic reply drafts ran before the workspace rendered')
    return autoDraftHooksRef.current
  }))
  // Each arrival in a room bumps its count, so a manual batch request can tell that a newer message made its result stale.
  const [arrivalCountByRoom] = useState(() => new Map<string, number>())
  const [sessionStartedAt] = useState(() => Date.now())

  // A notice describes the chats in the view that produced it, so it clears when the filter changes.
  useEffect(() => {
    setAIReplyDraftBatch((current) => current.notice && current.status !== 'running' ? { ...current, notice: '' } : current)
    setAISuggestionBatch((current) => current.notice && current.status !== 'running' ? { ...current, notice: '' } : current)
  }, [roomScope, roomRefinements.unanswered, roomRefinements.needsReply])

  // suggestRepliesForRoom asks Local AI for ten reply options, each in a different style, based on the latest messages in roomID.
  async function suggestRepliesForRoom(roomID: string) {
    if (!roomID || !aiEnabled || editTarget) return
    if (selectedRoomRef.current !== roomID) return
    cancelAIRequest(suggestedRepliesRequestRef.current)
    const requestID = newAIRequestID()
    suggestedRepliesRequestRef.current = requestID
    setSuggestedReplies((previous) => ({ roomId: roomID, requestId: requestID, status: 'loading', language: previous?.roomId === roomID ? previous.language : '', inferredGoal: previous?.roomId === roomID ? previous.inferredGoal : '', suggestions: previous?.roomId === roomID ? previous.suggestions : [], error: '' }))
    try {
      const result = await AppService.AISuggestReplies(roomID, requestID)
      if (suggestedRepliesRequestRef.current !== requestID) return
      setSuggestedReplies({ roomId: roomID, requestId: requestID, status: 'ready', language: result.language ?? '', inferredGoal: result.inferredGoal ?? '', suggestions: result.suggestions ?? [], error: '' })
      setVolatileSuggestedReplies((current) => setStoredSuggestedReplies(current, activeAccountID, roomID, { language: result.language ?? '', inferredGoal: result.inferredGoal ?? '', suggestions: result.suggestions ?? [] }))
    } catch (suggestError) {
      if (suggestedRepliesRequestRef.current !== requestID) return
      setSuggestedReplies({ roomId: roomID, requestId: requestID, status: 'error', language: '', inferredGoal: '', suggestions: [], error: describeError(suggestError) })
    } finally {
      if (suggestedRepliesRequestRef.current === requestID) suggestedRepliesRequestRef.current = ''
    }
  }

  // cancelSuggestedReplies stops a pending request and closes the picker.
  function cancelSuggestedReplies() {
    const requestID = suggestedRepliesRequestRef.current
    const roomID = suggestedReplies?.roomId ?? ''
    suggestedRepliesRequestRef.current = ''
    setSuggestedReplies(null)
    if (roomID) setVolatileSuggestedReplies((current) => deleteStoredSuggestedReplies(current, activeAccountID, roomID))
    cancelAIRequest(requestID)
  }

  function cancelAIDraftBatch() {
    const run = replyDraftBatchRef.current
    if (!run) return
    run.cancelled = true
    for (const requestID of run.requestIDs) cancelAIRequest(requestID)
    run.requestIDs.clear()
    replyDraftBatchRef.current = null
    setAIReplyDraftBatch((current) => current.status === 'running' ? { ...current, status: 'cancelled' } : current)
  }

  function cancelAISuggestionBatch() {
    const run = suggestionBatchRef.current
    if (!run) return
    run.cancelled = true
    for (const requestID of run.requestIDs) cancelAIRequest(requestID)
    run.requestIDs.clear()
    suggestionBatchRef.current = null
    setAISuggestionBatch((current) => current.status === 'running' ? { ...current, status: 'cancelled' } : current)
  }

  // withDraftTimeout stops a draft request that never settles, so one hung call cannot keep the batch running.
  // The limit is slightly above the backend's longest completion timeout.
  function withDraftTimeout<T>(request: Promise<T>, requestID: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        cancelAIRequest(requestID)
        reject(new Error(i18n.t('workspace.errors.draftTimeout')))
      }, AI_DRAFT_REQUEST_TIMEOUT_MS)
    })
    return Promise.race([request, timeout]).finally(() => clearTimeout(timer))
  }

  // isArchivedRoom reports whether the room is archived. Archived rooms never get AI drafts.
  function isArchivedRoom(accountID: string, roomID: string) {
    return preferenceBoolean(preferences, archivedPreferenceKey(roomID, accountID))
  }

  // isAutoDraftEligible reports whether a message arriving in roomID drafts replies: AI is configured and the chat is in the Unanswered view.
  function isAutoDraftEligible(roomID: string) {
    const room = rooms.find((candidate) => candidate.id === roomID)
    return aiEnabled && room !== undefined && isUnansweredRoom(room) && !isArchivedRoom(room.accountId, room.id)
  }

  // An automatic draft only changes a picker that is waiting for it, so a picker the user closed stays closed.
  function isWaitingForAutoDraft(current: { roomId: string; requestId: string; status: string } | null, roomID: string) {
    return current?.roomId === roomID && current.status === 'loading' && current.requestId === ''
  }

  function showAutoDraftLoading(roomID: string) {
    if (selectedRoomRef.current !== roomID) return
    setSuggestedReplies((current) => isWaitingForAutoDraft(current, roomID) ? current : { roomId: roomID, requestId: '', status: 'loading', language: '', inferredGoal: '', suggestions: [], error: '' })
  }

  // handleRoomArrival drafts replies for a chat that received a message. Suggestions stored for the chat predate the message, so they are discarded.
  function handleRoomArrival(roomID: string, own: boolean) {
    arrivalCountByRoom.set(roomID, (arrivalCountByRoom.get(roomID) ?? 0) + 1)
    setVolatileSuggestedReplies((current) => deleteStoredSuggestedReplies(current, activeAccountID, roomID))
    const drafting = aiEnabled && !own
    if (drafting) autoDrafts.arrive(roomID)
    else autoDrafts.cancel(roomID)
    if (selectedRoomRef.current !== roomID) return

    const manualRequestID = suggestedRepliesRequestRef.current
    suggestedRepliesRequestRef.current = ''
    cancelAIRequest(manualRequestID)
    // A manual request cancelled here would leave the picker loading forever, so it is closed along with the stale automatic suggestions.
    setSuggestedReplies((current) => current?.roomId === roomID && (current.requestId === '' || current.requestId === manualRequestID) ? null : current)
  }

  async function generateNeedsReplyDrafts() {
    if (!aiEnabled || busy || editTarget || replyDraftBatchRef.current) return
    const candidates = rooms.filter((room) => isNeedsReplyRoom(room)
      && !isArchivedRoom(room.accountId, room.id)
      && !getVolatileAIDraft(volatileAIDrafts, activeAccountID, room.id))
      .sort((left, right) => roomActivityAt(left) - roomActivityAt(right))
    if (candidates.length === 0) {
      // With no candidates, either every chat that needs a reply already has a draft or none needs one.
      const alreadyDrafted = rooms.some((room) => isNeedsReplyRoom(room) && !isArchivedRoom(room.accountId, room.id))
      setAIReplyDraftBatch({ status: 'complete', completed: 0, total: 0, failures: [], notice: alreadyDrafted ? 'All chats have drafts' : 'No chats need a reply' })
      return
    }

    const run = { accountID: activeAccountID, requestIDs: new Set<string>(), cancelled: false }
    replyDraftBatchRef.current = run
    setAIReplyDraftBatch({ status: 'running', completed: 0, total: candidates.length, failures: [], notice: '' })
    let nextIndex = 0
    let completed = 0
    const failures: string[] = []

    const worker = async () => {
      while (!run.cancelled) {
        const room = candidates[nextIndex++]
        if (!room) return
        const requestID = newAIRequestID()
        run.requestIDs.add(requestID)
        try {
          const reply = await withDraftTimeout(AppService.AIGenerateReplyDraft(room.id, requestID), requestID)
          if (run.cancelled || replyDraftBatchRef.current !== run) return
          if (isArchivedRoom(room.accountId, room.id)) continue
          const baseText = roomDrafts.get(room.id) ?? (selectedRoomRef.current === room.id ? composeTextRef.current : '')
          const draft = { baseText, text: appendAIDraft(baseText, reply) }
          setVolatileAIDrafts((current) => setVolatileAIDraft(current, activeAccountID, room.id, draft))
          if (selectedRoomRef.current === room.id) {
            composeTextRef.current = draft.text
            setComposeText(draft.text)
          }
        } catch (generationError) {
          if (run.cancelled) return
          failures.push(`${room.name || room.id}: ${describeError(generationError)}`)
        } finally {
          run.requestIDs.delete(requestID)
          if (!run.cancelled && replyDraftBatchRef.current === run) {
            completed++
            setAIReplyDraftBatch({ status: 'running', completed, total: candidates.length, failures: [...failures], notice: '' })
          }
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, () => worker()))
    if (replyDraftBatchRef.current === run) {
      replyDraftBatchRef.current = null
      setAIReplyDraftBatch({ status: 'complete', completed, total: candidates.length, failures, notice: failures.length > 0 ? `${failures.length} of ${candidates.length} drafts failed` : '' })
    }
  }

  // generateUnansweredSuggestions asks Local AI for ten suggested replies for every chat in the Unanswered view,
  // stores them per room, and leaves the existing picker to show them when a chat is opened.
  // Chats still in their automatic draft wait are skipped; the automatic draft covers them when the wait ends.
  async function generateUnansweredSuggestions() {
    if (!aiEnabled || busy || editTarget || suggestionBatchRef.current) return
    const candidates = rooms.filter((room) => isUnansweredRoom(room)
      && !isArchivedRoom(room.accountId, room.id)
      && !autoDrafts.isWaiting(room.id)
      && !autoDrafts.isDrafting(room.id)
      && !getStoredSuggestedReplies(volatileSuggestedReplies, activeAccountID, room.id))
      .sort((left, right) => roomActivityAt(left) - roomActivityAt(right))
    if (candidates.length === 0) {
      const unansweredRooms = rooms.filter((room) => isUnansweredRoom(room) && !isArchivedRoom(room.accountId, room.id))
      const waiting = unansweredRooms.filter((room) => autoDrafts.isWaiting(room.id)).length
      const notice = waiting > 0
        ? `${waiting} ${waiting === 1 ? 'chat is' : 'chats are'} waiting for automatic drafts`
        : unansweredRooms.length > 0 ? 'All chats have suggestions' : 'No unanswered chats'
      setAISuggestionBatch({ status: 'complete', completed: 0, total: 0, failures: [], notice })
      return
    }

    const run = { accountID: activeAccountID, requestIDs: new Set<string>(), cancelled: false }
    suggestionBatchRef.current = run
    setAISuggestionBatch({ status: 'running', completed: 0, total: candidates.length, failures: [], notice: '' })
    let nextIndex = 0
    let completed = 0
    const failures: string[] = []

    const worker = async () => {
      while (!run.cancelled) {
        const room = candidates[nextIndex++]
        if (!room) return
        const requestID = newAIRequestID()
        run.requestIDs.add(requestID)
        const arrivalsAtStart = arrivalCountByRoom.get(room.id) ?? 0
        try {
          const result = await withDraftTimeout(AppService.AISuggestReplies(room.id, requestID), requestID)
          if (run.cancelled || suggestionBatchRef.current !== run) return
          if (isArchivedRoom(room.accountId, room.id)) continue
          // A message that arrived while this request ran makes these replies stale; the automatic draft for that arrival replaces them.
          if ((arrivalCountByRoom.get(room.id) ?? 0) !== arrivalsAtStart) continue
          const replies = { language: result.language ?? '', inferredGoal: result.inferredGoal ?? '', suggestions: result.suggestions ?? [] }
          setVolatileSuggestedReplies((current) => setStoredSuggestedReplies(current, activeAccountID, room.id, replies))
          if (selectedRoomRef.current === room.id && suggestedRepliesRequestRef.current === '') {
            setSuggestedReplies({ roomId: room.id, requestId: '', status: 'ready', language: replies.language, inferredGoal: replies.inferredGoal, suggestions: replies.suggestions, error: '' })
          }
        } catch (generationError) {
          if (run.cancelled) return
          failures.push(`${room.name || room.id}: ${describeError(generationError)}`)
        } finally {
          run.requestIDs.delete(requestID)
          if (!run.cancelled && suggestionBatchRef.current === run) {
            completed++
            setAISuggestionBatch({ status: 'running', completed, total: candidates.length, failures: [...failures], notice: '' })
          }
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, () => worker()))
    if (suggestionBatchRef.current === run) {
      suggestionBatchRef.current = null
      setAISuggestionBatch({ status: 'complete', completed, total: candidates.length, failures, notice: failures.length > 0 ? `${failures.length} of ${candidates.length} failed` : '' })
    }
  }

  useEffect(() => {
    if (replyDraftBatchRef.current && replyDraftBatchRef.current.accountID !== activeAccountID) cancelAIDraftBatch()
    if (suggestionBatchRef.current && suggestionBatchRef.current.accountID !== activeAccountID) cancelAISuggestionBatch()
    autoDrafts.cancelAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cancel functions are recreated each render; the effect follows only the account
  }, [activeAccountID])

  useEffect(() => () => autoDrafts.cancelAll(), [autoDrafts])

  useMatrixBatch((batch) => {
    for (const item of batch.new_messages ?? []) {
      // Messages older than this session are history from the initial sync, not arrivals.
      if (item.message.timestamp < sessionStartedAt) continue
      handleRoomArrival(item.roomId, item.message.own)
    }
  })

  useEffect(() => {
    if (app.snapshot && !app.snapshot.loggedIn) {
      autoDrafts.cancelAll()
      setVolatileAIDrafts(new Map())
      setVolatileSuggestedReplies(new Map())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only loggedIn is read; re-running on every snapshot change is not wanted
  }, [app.snapshot?.loggedIn, setVolatileAIDrafts, setVolatileSuggestedReplies])

  // Discard unsent AI drafts and stored suggestions for rooms that are archived, including rooms archived while a request was waiting.
  useEffect(() => {
    setVolatileAIDrafts((current) => dropArchivedVolatileAIDrafts(current, isArchivedRoom))
    setVolatileSuggestedReplies((current) => dropArchivedSuggestedReplies(current, isArchivedRoom))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isArchivedRoom is recreated each render; the prune follows preferences and rooms
  }, [preferences, rooms, setVolatileAIDrafts, setVolatileSuggestedReplies])

  // Open the picker with a room's stored batch suggestions when the open room changes, or close it when none are stored.
  useEffect(() => {
    const requestID = suggestedRepliesRequestRef.current
    suggestedRepliesRequestRef.current = ''
    cancelAIRequest(requestID)
    const stored = getStoredSuggestedReplies(volatileSuggestedReplies, activeAccountID, selectedRoomID)
    if (stored) {
      setSuggestedReplies({ roomId: selectedRoomID, requestId: '', status: 'ready', language: stored.language, inferredGoal: stored.inferredGoal, suggestions: stored.suggestions, error: '' })
    } else if (autoDrafts.isDrafting(selectedRoomID) && isAutoDraftEligible(selectedRoomID)) {
      setSuggestedReplies({ roomId: selectedRoomID, requestId: '', status: 'loading', language: '', inferredGoal: '', suggestions: [], error: '' })
    } else {
      setSuggestedReplies(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cancelAIRequest only calls AppService; it is recreated each render
  }, [selectedRoomID, activeAccountID, setSuggestedReplies, suggestedRepliesRequestRef])

  useEffect(() => {
    const requestID = languageTutorRequestRef.current
    languageTutorRequestRef.current = ''
    setLanguageTutorState(null)
    cancelAIRequest(requestID)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cancelAIRequest only calls AppService; it is recreated each render
  }, [selectedRoomID, activeAccountID, languageTutorRequestRef, setLanguageTutorState])

  function closeAIResult() {
    cancelAIRequest(activeAIRequestRef.current)
    activeAIRequestRef.current = ''
    setAIPanel(null)
  }

  function resetAccountWorkspace(state: Snapshot) {
    workspaceGenerationRef.current++
    cancelSuggestedReplies()
    autoDrafts.cancelAll()
    closeLanguageTutor()
    closeAIResult()
    cancelAIRequest(imageSendRun?.requestID ?? '')
    cancelAIRequest(chatTranslationAIRequestRef.current)
    chatTranslationAIRequestRef.current = ''
    chatTranslationRequestRef.current++
    setChatTranslation(null)
    clearParkedChatTranslations()
    setImageSendRun(null)
    setGeneratedImageReview(null)
    setMediaApproval(null)
    setScheduledDraft(null)
    setScheduledJobsOpen(false)
    setUndoRoomID('')
    if (undoToastTimerRef.current !== null) window.clearTimeout(undoToastTimerRef.current)
    setRoomContextMenu(null)
    setMessageContextMenu(null)
    setForwardingMessage(null)
    setRedactTarget(null)
    setRoomInfoOpen(false)
    setLeaveConfirmOpen(false)
    setRoomMembers([])
    setTypingUsers([])
    setSelectedRoomIDs([])
    pendingSearchJumpRef.current = null
    loadingOlderRef.current = false
    setLoadingOlder(false)
    summaryLoadingRef.current = false
    setSummaryStatus('')
    setSnapshot(state)
    setSelectedRoomID((state.rooms ?? [])[0]?.id ?? '')
    setMobilePane('rooms')
    setMessages([])
    setComposeText('')
    setMentionBindings([])
    setReplyTarget(null)
    setEditTarget(null)
    setSearchOpen(false)
    setSearchResults([])
    setSearchNextBatch('')
    setScheduledJobs([])
    setScheduledTimes({})
    lastReadEventByRoom.current.clear()
    historyRoomIDRef.current = ''
    pendingHistoryRefreshRoomIDRef.current = ''
  }

  function openInboxRoom(room: Room) {
    const chatID = localAIChatIDFromRoomID(room.id)
    if (chatID !== null) {
      selectLocalAIChat(chatID)
      return
    }
    setLocalAIChatOpen(false)
    showRoom(room.id)
  }

  autoDraftHooksRef.current = {
    isEligible: isAutoDraftEligible,
    newRequestID: newAIRequestID,
    cancelRequest: cancelAIRequest,
    draft: (roomID, requestID) => {
      showAutoDraftLoading(roomID)
      return withDraftTimeout(AppService.AISuggestReplies(roomID, requestID), requestID)
    },
    onDraft: (roomID, result) => {
      const replies = { language: result.language ?? '', inferredGoal: result.inferredGoal ?? '', suggestions: result.suggestions ?? [] }
      setVolatileSuggestedReplies((current) => setStoredSuggestedReplies(current, activeAccountID, roomID, replies))
      setSuggestedReplies((current) => isWaitingForAutoDraft(current, roomID) ? { roomId: roomID, requestId: '', status: 'ready', ...replies, error: '' } : current)
    },
    onFailure: (roomID, error) => {
      setSuggestedReplies((current) => isWaitingForAutoDraft(current, roomID) ? { roomId: roomID, requestId: '', status: 'error', language: '', inferredGoal: '', suggestions: [], error: describeError(error) } : current)
    },
    onSkip: (roomID) => {
      setSuggestedReplies((current) => isWaitingForAutoDraft(current, roomID) ? null : current)
    },
  }

  roomButtonActionsRef.current = {
    onSelect: (room, index, event) => {
      if (event.shiftKey && !isLocalAIRoomID(room.id)) {
        event.preventDefault()
        const anchorIndex = filteredRooms.findIndex((candidate) => candidate.id === roomSelectionAnchorRef.current)
        if (anchorIndex < 0) {
          roomSelectionAnchorRef.current = room.id
          setSelectedRoomIDs([room.id])
          return
        }
        const start = Math.min(anchorIndex, index)
        const end = Math.max(anchorIndex, index)
        setSelectedRoomIDs(filteredRooms.slice(start, end + 1).filter((candidate) => !isLocalAIRoomID(candidate.id)).map((candidate) => candidate.id))
        return
      }
      clearRoomSelection()
      roomSelectionAnchorRef.current = room.id
      openInboxRoom(room)
    },
    onKeyDown: (room, index, event) => handleRoomKeyDown(event, room, index),
    onContextMenu: (room, event) => {
      event.preventDefault()
      openRoomContextMenu(room.id, event.clientX, event.clientY)
    },
  }

  function selectRoomByOffset(direction: number, unansweredOnly = false) {
    const availableRooms = filteredRooms.filter((room) => !unansweredOnly || isNeedsReplyRoom(room))
    if (availableRooms.length === 0) return
    const currentIndex = availableRooms.findIndex((room) => room.id === selectedRoomRef.current)
    const nextIndex = currentIndex < 0
      ? direction > 0 ? 0 : availableRooms.length - 1
      : (currentIndex + direction + availableRooms.length) % availableRooms.length
    openInboxRoom(availableRooms[nextIndex])
  }

  function selectUnreadRoomByOffset(direction: number) {
    const count = filteredRooms.length
    const currentIndex = filteredRooms.findIndex((room) => room.id === selectedRoomRef.current)
    const origin = currentIndex < 0 ? (direction > 0 ? -1 : count) : currentIndex
    for (let step = 1; step <= count; step++) {
      const index = (((origin + direction * step) % count) + count) % count
      if (index !== currentIndex && isUnreadRoom(filteredRooms[index])) {
        openInboxRoom(filteredRooms[index])
        return
      }
    }
  }

  return { ...app, openInboxRoom, selectRoomByOffset, selectUnreadRoomByOffset, resetAccountWorkspace, aiReplyDraftBatch, generateNeedsReplyDrafts, cancelAIDraftBatch, aiSuggestionBatch, generateUnansweredSuggestions, cancelAISuggestionBatch, suggestRepliesForRoom, cancelSuggestedReplies, closeAIResult }
}
