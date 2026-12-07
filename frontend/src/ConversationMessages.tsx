import { Fragment, memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Check, MessageCircleMore, RotateCcw, Search, X, Download } from 'lucide-react'
import { type Message } from '../bindings/mychat/desktop/models.js'
import { activeLocale } from './i18n'
import { DialogPresence } from './DialogPresence'
import { primaryShiftShortcutLabel, VIRTUAL_TIMELINE_THRESHOLD } from './appShared'
import { DISK_CACHE_VIRTUAL_TIMELINE_THRESHOLD, LOW_SPEC_VIRTUAL_TIMELINE_THRESHOLD } from './appConstants'
import { DISK_CACHE_PREFERENCE, LOW_SPEC_PREFERENCE } from './preferences'
import { chatExportStatusText, preferenceBoolean, isDirectLikeRoom, TimelineMessageList } from './appShared'
import { themeModeForPreference } from './themes'
import { dropUnloadedChatTranslations } from './chatTranslationStash'
import { useTimeline } from './AppDomainContexts'
import { useMessageContextMenu, useSearchOpen } from './uiOverlayStore'
import { filterViewerMediaItems, hasGalleryMedia, mediaGalleryMessageKey } from './mediaGallery'
import { adjacentMediaIndex, type MediaNavigation } from './mediaViewer'
import { MediaViewerDialog } from './MediaViewerDialog'
import { timelineMessageID } from './messages'
import { ErrorNotice } from './ErrorNotice'

// Pending navigation past the oldest loaded image polls briefly, because virtualized timelines hold the
// history guard for two animation frames after a page lands.
const OLDER_MEDIA_POLL_MS = 50

const CHAT_TRANSLATION_ERROR_MS = 10_000
const OLDER_MEDIA_MAX_POLLS = 40

type MediaViewerState = { roomID: string; key: string; message: Message; navigated: boolean; startTime: number }
type PendingOlderMedia = { roomID: string; key: string; polls: number; requestedCount: number | null }

export const ConversationMessages = memo(function ConversationMessages() {
  const { t } = useTranslation()
  const { activeAccountID, activeUnreadMarker, autoPlayNextMessageId, cancelChatExport, chatExportForSelectedRoom, chatTranslation, clearUndoToast, closeMessageSearch, dismissChatExport, editTarget, error, focusTimelineMessage, handleTimelineKeyDown, hasOlder, hasOlderRef, isNearBottom, isNearTop, loadMoreSearchResults, loadOlderMessages, loadingHistory, loadingOlder, loadingOlderRef, messageContextMenuItems, messageSearch, messages, observeUnreadDivider, openSearchResult, pinnedScrollTopRef, preferences, reactingMessageID, revealChatExport, rooms, roomsByID, searchFrom, searchNextBatch, searchResults, searchRoomID, searchSender, searchStatus, searchTo, searching, selectedRoom, selectedRoomID, setChatTranslation, setError, setMessageContextMenu, setMessageSearch, setSearchFrom, setSearchRoomID, setSearchSender, setSearchTo, setUnreadMarker, snapshot, stickToBottomRef, submitMessageSearch, systemPrefersDark, themePreference, threadSummaries, timelineListRef, timelineMessageActionsRef, timelineMessages, timelineRef, typingStatus, uiOverlayStore, undoAnswered, undoRoomID, unreadMarkerID, visibleMessages } = useTimeline()
  const { searchSource, selectSearchSource } = useTimeline()
  const searchOpen = useSearchOpen(uiOverlayStore)
  const messageContextMenu = useMessageContextMenu(uiOverlayStore)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [mediaViewer, setMediaViewer] = useState<MediaViewerState | null>(null)
  const [pendingOlderMedia, setPendingOlderMedia] = useState<PendingOlderMedia | null>(null)
  useEffect(() => {
    setShowScrollToBottom(false)
    setMediaViewer(null)
    setPendingOlderMedia(null)
  }, [selectedRoomID])
  // Navigation walks the loaded images and videos in timeline order, oldest first, matching the rendered list.
  const mediaItems = useMemo(() => filterViewerMediaItems(visibleMessages.filter(hasGalleryMedia)), [visibleMessages])
  const viewedMedia = mediaViewer && mediaViewer.roomID === selectedRoomID ? mediaViewer : null
  const viewedMediaIndex = viewedMedia ? mediaItems.findIndex((message) => mediaGalleryMessageKey(message) === viewedMedia.key) : -1
  // startTime resumes an inline video at the position it was paused at. Navigation always starts at the beginning.
  const openMediaViewer = useCallback((message: Message, startTime = 0) => {
    setPendingOlderMedia(null)
    setMediaViewer({ roomID: selectedRoomID, key: mediaGalleryMessageKey(message), message, navigated: false, startTime })
  }, [selectedRoomID])

  function showMedia(message: Message) {
    setMediaViewer({ roomID: selectedRoomID, key: mediaGalleryMessageKey(message), message, navigated: true, startTime: 0 })
  }

  function navigateMediaViewer(target: MediaNavigation) {
    if (!viewedMedia) return
    setPendingOlderMedia(null)
    if (target === 'first' || target === 'last') {
      const edge = mediaItems[target === 'first' ? 0 : mediaItems.length - 1]
      if (edge) showMedia(edge)
      return
    }
    const nextIndex = adjacentMediaIndex(viewedMediaIndex, mediaItems.length, target === 'previous' ? -1 : 1)
    if (nextIndex !== null) {
      showMedia(mediaItems[nextIndex])
      return
    }
    if (target === 'previous' && hasOlder) {
      setPendingOlderMedia({ roomID: viewedMedia.roomID, key: viewedMedia.key, polls: 0, requestedCount: null })
    }
  }

  function closeMediaViewer() {
    const closing = mediaViewer
    setMediaViewer(null)
    setPendingOlderMedia(null)
    // Navigation can load older history far from the timeline's scroll position, so bring the last viewed item back
    // into view. Only after navigation: focusing a message also stops the timeline from following new messages.
    if (closing?.navigated) requestAnimationFrame(() => focusTimelineMessage(timelineMessageID(closing.message)))
  }

  useEffect(() => {
    if (!pendingOlderMedia) return
    const { key, polls, requestedCount, roomID } = pendingOlderMedia
    const anchorIndex = roomID === selectedRoomID ? mediaItems.findIndex((message) => mediaGalleryMessageKey(message) === key) : -1
    if (anchorIndex < 0) {
      setPendingOlderMedia(null)
      return
    }
    if (anchorIndex > 0) {
      setMediaViewer({ roomID, key: mediaGalleryMessageKey(mediaItems[anchorIndex - 1]), message: mediaItems[anchorIndex - 1], navigated: true, startTime: 0 })
      setPendingOlderMedia(null)
      return
    }
    if (!hasOlder) {
      setPendingOlderMedia(null)
      return
    }
    if (loadingOlder) return
    // The last request added no messages, so it failed or reached the start of history. Stop instead of retrying forever.
    if (requestedCount !== null && messages.length <= requestedCount) {
      setPendingOlderMedia(null)
      return
    }
    if (loadingOlderRef.current) {
      if (polls >= OLDER_MEDIA_MAX_POLLS) {
        setPendingOlderMedia(null)
        return
      }
      const timer = window.setTimeout(() => {
        setPendingOlderMedia((current) => current && { ...current, polls: current.polls + 1 })
      }, OLDER_MEDIA_POLL_MS)
      return () => window.clearTimeout(timer)
    }
    setPendingOlderMedia({ ...pendingOlderMedia, requestedCount: messages.length })
    void loadOlderMessages()
  }, [hasOlder, loadOlderMessages, loadingOlder, loadingOlderRef, messages.length, mediaItems, pendingOlderMedia, selectedRoomID])

  // Finished translations for rows that virtual loading unloads are discarded from RAM.
  // Stable identity keeps the memoized TimelineMessageList from re-rendering on every composer keystroke.
  const discardUnloadedTranslations = useCallback((messageIDs: string[]) => {
    setChatTranslation((current) => dropUnloadedChatTranslations(current, selectedRoomID, messageIDs))
  }, [selectedRoomID, setChatTranslation])

  const chatTranslationError = chatTranslation?.error ?? ''
  const chatTranslationRequestID = chatTranslation?.requestID ?? 0
  useEffect(() => {
    if (!chatTranslationError) return
    const timer = window.setTimeout(() => {
      setChatTranslation((current) => current?.requestID === chatTranslationRequestID ? { ...current, error: '' } : current)
    }, CHAT_TRANSLATION_ERROR_MS)
    return () => window.clearTimeout(timer)
  }, [chatTranslationError, chatTranslationRequestID, setChatTranslation])
  return (
    <>
      {(chatExportForSelectedRoom || undoRoomID) && <div className="chat-notice-stack" aria-label={t('workspace.notices.notifications')}>
        {chatExportForSelectedRoom?.phase === 'running' && <div className="scheduled-notice chat-export-notice" role="status">
          <Download size={16} />
          <span>{chatExportStatusText(chatExportForSelectedRoom)}</span>
          <button type="button" onClick={() => void cancelChatExport()}>{t('workspace.notices.cancelExport')}</button>
        </div>}
        {chatExportForSelectedRoom?.phase === 'done' && chatExportForSelectedRoom.result && <div className="scheduled-notice chat-export-notice" role="status">
          <Download size={16} />
          <span>{t('workspace.notices.exportedMessages', { count: chatExportForSelectedRoom.result.messages })}</span>
          <button type="button" title={chatExportForSelectedRoom.result.path} onClick={() => void revealChatExport(chatExportForSelectedRoom.result?.path ?? '')}>{t('workspace.notices.showExport')}</button>
          <button className="icon-button" type="button" aria-label={t('workspace.notices.dismissExport')} title={t('workspace.notices.dismissExport')} onClick={dismissChatExport}><X size={15} /></button>
        </div>}
        {chatExportForSelectedRoom?.error && <ErrorNotice className="chat-export-notice" message={chatExportForSelectedRoom.error} onDismiss={dismissChatExport} />}
        <DialogPresence open={!!undoRoomID}>{undoRoomID && <div className="triage-toast" role="status">
          <Check className="triage-toast-icon" size={16} aria-hidden="true" />
          <span>{t('workspace.notices.markedAnswered', { room: roomsByID.get(undoRoomID)?.name || 'room' })}</span>
          <button type="button" onClick={() => void undoAnswered()}><RotateCcw size={14} />{t('workspace.notices.undo')}</button>
          <button className="icon-button" type="button" aria-label={t('workspace.notices.dismiss')} title={t('workspace.notices.dismiss')} onClick={clearUndoToast}><X size={15} /></button>
        </div>}</DialogPresence>
      </div>}

      {searchOpen && (
        <section className="message-search-panel" aria-label={t('workspace.search.panelLabel')}>
          <div className="message-search-heading">
            <h3>{t('workspace.search.title')}</h3>
            <button className="icon-button" type="button" aria-label={t('workspace.search.close')} title={t('workspace.search.closeTitle')} onClick={closeMessageSearch}>
              <X size={16} />
            </button>
          </div>
          <div className="message-search-scope" role="group" aria-label={t('workspace.search.source')}>
            <button type="button" disabled={searching} aria-pressed={searchSource === 'local'} onClick={() => selectSearchSource('local')}>{t('workspace.search.thisDevice')}</button>
            <button type="button" disabled={searching} aria-pressed={searchSource === 'homeserver'} onClick={() => selectSearchSource('homeserver')}>{t('workspace.search.homeserver')}</button>
          </div>
          {searchSource === 'homeserver' && <p className="message-search-privacy-note">{t('workspace.search.privacy')}</p>}
          <form className="message-search-form" onSubmit={submitMessageSearch}>
            <input
              autoFocus
              value={messageSearch}
              onChange={(event) => setMessageSearch(event.target.value)}
              placeholder={t(searchSource === 'local' ? 'workspace.search.localPlaceholder' : 'workspace.search.homeserverPlaceholder')}
              aria-label={t(searchSource === 'local' ? 'workspace.search.localLabel' : 'workspace.search.homeserverLabel')}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
            />
            <button className="search-submit" type="submit" aria-label={t('workspace.search.submit')} title={t('workspace.search.title')} disabled={!messageSearch.trim() || searching}>
              <Search size={16} />
            </button>
          </form>
          <details className="message-search-filters">
            <summary>{t('workspace.search.filters')}</summary>
            <div className="message-search-filter-grid">
              <label>
                <span>{t('workspace.search.chat')}</span>
                <select aria-label={t('workspaceAccessible.filterByRoom')} value={searchRoomID} onChange={(event) => setSearchRoomID(event.target.value)}>
                  <option value="">{t('workspace.search.allChats')}</option>
                  {rooms.map((room) => <option key={room.id} value={room.id}>{room.name || room.id}</option>)}
                </select>
              </label>
              <label>
                <span>{t('workspace.search.sender')}</span>
                <input aria-label={t('workspaceAccessible.filterBySender')} value={searchSender} onChange={(event) => setSearchSender(event.target.value)} placeholder={t('workspace.search.senderPlaceholder')} spellCheck={false} autoCorrect="off" autoCapitalize="off" />
              </label>
              <label>
                <span>{t('workspace.search.from')}</span>
                <input aria-label={t('workspace.search.fromDate')} type="date" value={searchFrom} onChange={(event) => setSearchFrom(event.target.value)} />
              </label>
              <label>
                <span>{t('workspace.search.to')}</span>
                <input aria-label={t('workspace.search.toDate')} type="date" value={searchTo} onChange={(event) => setSearchTo(event.target.value)} />
              </label>
            </div>
          </details>
          {searchStatus && <p className="message-search-status" role="status">{searchStatus}</p>}
          <div className="message-search-results" aria-live="polite">
            {searching && <div className="message-search-empty"><span className="loading-mark" />{t(searchSource === 'local' ? 'workspace.search.searchingLocal' : 'workspace.search.searchingHomeserver')}</div>}
            {!searching && searchResults.map((result, index) => {
              const room = roomsByID.get(result.roomID)
              const message = result.message
              return <button className="message-search-result" key={`${result.roomID}:${message.id || message.transactionId || index}`} type="button" aria-label={t('workspace.search.openInRoom', { room: room?.name || result.roomID })} title={t('workspace.search.openInRoom', { room: room?.name || result.roomID })} onClick={() => openSearchResult(result)}>
                <span className="message-search-room">{room?.name || result.roomID}{room?.bridge && <small>{room.bridge}</small>}</span>
                <div className="message-search-meta">
                  <strong>{message.senderName || message.sender}</strong>
                  {message.timestamp > 0 && <time>{new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.timestamp))}</time>}
                </div>
                <p>{message.body}</p>
              </button>
            })}
            {!searching && searchNextBatch && <button className="message-search-more" type="button" onClick={() => void loadMoreSearchResults()}>{t('workspace.search.loadMore')}</button>}
          </div>
        </section>
      )}

      {error && <ErrorNotice className="timeline-error-notice" message={error} onDismiss={() => setError('')} />}

      {activeUnreadMarker?.messageID && !activeUnreadMarker.seen && activeUnreadMarker.offscreen && <div className="unread-jump-anchor">
        <button className="unread-jump-pill" type="button" onClick={() => {
          setUnreadMarker((current) => current ? { ...current, seen: true } : current)
          focusTimelineMessage(activeUnreadMarker.messageID)
        }}><ArrowUp size={14} aria-hidden="true" />{t('workspace.timeline.newMessage', { count: activeUnreadMarker.count })}</button>
      </div>}
      <div className="timeline" key={selectedRoomID} ref={timelineRef} role="region" aria-label={t('workspace.timeline.regionLabel')} data-virtualized={visibleMessages.length > (preferenceBoolean(preferences, DISK_CACHE_PREFERENCE) ? DISK_CACHE_VIRTUAL_TIMELINE_THRESHOLD : preferenceBoolean(preferences, LOW_SPEC_PREFERENCE) ? LOW_SPEC_VIRTUAL_TIMELINE_THRESHOLD : VIRTUAL_TIMELINE_THRESHOLD)} tabIndex={0} onKeyDown={handleTimelineKeyDown} onScroll={(event) => {
        const element = event.currentTarget
        const atPinnedPosition = pinnedScrollTopRef.current !== null && Math.abs(element.scrollTop - pinnedScrollTopRef.current) < 1
        const nearBottom = isNearBottom(element)
        // Only a scroll away from the bottom that is not our own pin stops following the newest message.
        if (nearBottom) stickToBottomRef.current = true
        else if (!atPinnedPosition) stickToBottomRef.current = false
        setShowScrollToBottom(!nearBottom && element.scrollHeight > element.clientHeight + 80)
        // Infinite scroll: reaching the top of the loaded history fetches the
        // next older page. The refs keep a burst of scroll events from
        // starting several fetches before `loadingOlder` commits.
        if (hasOlderRef.current && !loadingOlderRef.current && isNearTop(element)) {
          void loadOlderMessages()
        }
      }}>
        {!selectedRoom && !searchOpen && (
          <div className="timeline-empty">
            <span className="timeline-empty-icon"><MessageCircleMore size={26} aria-hidden="true" /></span>
            <h3>{t('workspace.timeline.selectRoom')}</h3>
            <p>{t('workspace.timeline.selectRoomHelp')}</p>
          </div>
        )}
        {selectedRoom && loadingHistory && messages.length === 0 && <div className="timeline-empty is-loading" role="status"><span className="loading-mark" />{t('workspace.timeline.loading')}</div>}
        {selectedRoom && !loadingHistory && visibleMessages.length === 0 && (
          <div className="timeline-empty">
            <span className="timeline-empty-icon"><MessageCircleMore size={24} aria-hidden="true" /></span>
            <h3>{messages.length > 0 ? t('workspace.timeline.deletedHidden') : hasOlder ? t('workspace.timeline.noRecentMessages') : t('workspace.timeline.noMessagesYet')}</h3>
            <p>{messages.length > 0 && !hasOlder ? t('workspace.timeline.incomingWillAppear') : hasOlder ? t('workspace.timeline.loadOlderToSeeMore') : t('workspace.timeline.sendToStart')}</p>
          </div>
        )}
        <TimelineMessageList
          messages={timelineMessages}
          reactionColorScheme={themeModeForPreference(themePreference, systemPrefersDark)}
          threadSummaries={threadSummaries}
          header={selectedRoom && hasOlder ? (
            <button className="load-older" type="button" title={loadingOlder ? t('workspace.timeline.loadingOlder') : t('workspace.timeline.loadOlder')} onClick={loadOlderMessages} disabled={loadingOlder}>
              {loadingOlder ? <><span className="loading-mark" />{t('workspace.timeline.loadingOlder')}</> : t('workspace.timeline.loadOlder')}
            </button>
          ) : null}
          hideDeleted={preferenceBoolean(preferences, 'appearance.hide_deleted_messages')}
          preferences={preferences}
          currentUserID={snapshot?.profile.userId ?? ''}
          accountID={activeAccountID}
          selectedRoomID={selectedRoomID}
          groupChat={Boolean(selectedRoom && !isDirectLikeRoom(selectedRoom))}
          chatTranslation={chatTranslation?.roomID === selectedRoomID ? chatTranslation : null}
          contextMessageID={messageContextMenu?.message.id || messageContextMenu?.message.transactionId || ''}
          reactingMessageID={reactingMessageID}
          autoPlayNextMessageId={autoPlayNextMessageId}
          canUseTranscriptAsDraft={!editTarget}
          actionsRef={timelineMessageActionsRef}
          scrollParentRef={timelineRef}
          listHandleRef={timelineListRef}
          unreadMarkerID={unreadMarkerID}
          unreadDividerRef={observeUnreadDivider}
          onAnalysesUnloaded={discardUnloadedTranslations}
          onOpenMediaViewer={openMediaViewer}
        />
        {chatTranslation?.roomID === selectedRoomID && (chatTranslation.busy || chatTranslation.error !== '') && <div className="chat-translation-status">
          {chatTranslation.busy && <p role="status">{chatTranslation.status}</p>}
          {chatTranslation.error && <ErrorNotice message={chatTranslation.error} onDismiss={() => setChatTranslation((current) => current ? { ...current, error: '' } : current)} />}
        </div>}
      </div>
      {viewedMedia && <MediaViewerDialog roomID={viewedMedia.roomID} message={viewedMedia.message} startTime={viewedMedia.startTime} onClose={closeMediaViewer} onNavigate={navigateMediaViewer} singleKeyShortcuts={preferenceBoolean(preferences, 'shortcuts.single_keys', true)} />}
      {showScrollToBottom && visibleMessages.length > 0 && <div className="timeline-jump-anchor">
        <button className="timeline-jump-pill" type="button" aria-label={t('workspace.timeline.jumpToLatest')} onClick={() => {
          stickToBottomRef.current = true
          setShowScrollToBottom(false)
          const el = timelineRef.current
          if (el) el.scrollTop = el.scrollHeight
        }}><ArrowDown size={14} aria-hidden="true" />{t('workspace.timeline.jumpToLatest')}</button>
      </div>}
      {typingStatus && <div className="typing-indicator" aria-live="polite"><span className="typing-indicator-dots" aria-hidden="true"><span /><span /><span /></span><span>{typingStatus}</span></div>}
      {messageContextMenu && <div className="message-context-menu" role="menu" aria-label={t('workspace.messageMenu.label')} style={{ left: messageContextMenu.x, top: messageContextMenu.y }}>
        {messageContextMenuItems(messageContextMenu.message).map((item) => (
          <Fragment key={item.key}>
            {item.separatorBefore && <div className="message-context-separator" role="separator" />}
            {item.meta
              ? <div className="message-context-meta">{item.icon}<span>{item.label}</span></div>
              : <button
                type="button"
                role="menuitem"
                className={item.danger ? 'is-danger' : undefined}
                aria-label={item.ariaLabel}
                aria-keyshortcuts={item.primaryShiftKey ? `Control+Shift+${item.primaryShiftKey} Meta+Shift+${item.primaryShiftKey}` : undefined}
                title={item.ariaLabel}
                disabled={item.disabled}
                onClick={() => { setMessageContextMenu(null); item.run() }}
              >
                {item.icon}<span>{item.label}</span>{item.primaryShiftKey && <kbd aria-hidden="true">{primaryShiftShortcutLabel(item.primaryShiftKey)}</kbd>}
              </button>}
          </Fragment>
        ))}
      </div>}
    </>
  )
})
