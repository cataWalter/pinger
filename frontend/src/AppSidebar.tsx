import { memo, useState } from 'react'
import { Archive, ArchiveRestore, Bell, BellOff, Check, CircleDot, MessageCircleMore, Pencil, Reply, Search, Settings, Sparkles, Star, Trash2, X, Plus } from 'lucide-react'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { InviteList } from './RoomMembership'
import { ConnectionStatusBanner } from './ConnectionStatusBanner'
import { AIStatusBanner } from './AIStatusBanner'
import { localAIFavoritePreference, localAIIncludeInAllPreference } from './localAIChats'
import { preferenceBoolean, preferenceString, isNeedsReplyRoom, primaryModifierLabel, primaryShiftShortcutLabel, RoomButton, reportRoomListVisibleRange, VirtualRoomList } from './appShared'
import { ROOM_ROW_HEIGHT, ROOM_ROW_HEIGHT_COMPACT } from './appConstants'
import { DISK_CACHE_PREFERENCE, LOW_SPEC_PREFERENCE, ROOM_FILTER_ORDER_PREFERENCE } from './preferences'
import { activateRoomFilterSection, moveRoomFilterSection, orderRoomFilterSections, type RoomFilterSectionID } from './roomFilterSections'
import { SidebarResizeHandle } from './SidebarResizeHandle'
import { useSessionRooms } from './AppDomainContexts'
import { useRoomContextMenu } from './uiOverlayStore'
import { getVolatileAIDraft } from './volatileAIDrafts'
import { ContextMenu } from './ContextMenu'

const SidebarRoomContextMenu = memo(function SidebarRoomContextMenu() {
  const { answeredShortcut, applyBulkRoomAction, clearRoomSelection, deleteLocalAIChat, getRoomContextMenuState, handleMarkAnsweredKeyDown, localAIChatList, localAIDeleteArmedID, markRoomAnswered, markRoomRead, markRoomUnread, selectLocalAIChat, setLocalAIDeleteArmedID, setLocalAIRenameDraft, setPreference, setRoomArchived, setRoomContextMenu, uiOverlayStore } = useSessionRooms()
  const roomContextMenu = useRoomContextMenu(uiOverlayStore)
  if (!roomContextMenu) return null
  const { contextMenuChatID, contextMenuHasUnread, contextMenuIsBulk, contextMenuLocalAIInAll, contextMenuLocalAIRoom, contextMenuNeedsArchive, contextMenuNeedsFavorite, contextMenuNeedsMute, contextMenuNeedsReplyAddCount, contextMenuNeedsReplyAddRooms, contextMenuRooms } = getRoomContextMenuState(roomContextMenu)
  return (
    <>
      {contextMenuChatID !== null && contextMenuLocalAIRoom && <ContextMenu x={roomContextMenu.x} y={roomContextMenu.y}>
        <button type="button" role="menuitem" onClick={() => {
          setRoomContextMenu(null)
          selectLocalAIChat(contextMenuChatID)
          // Seed the raw title so an untitled chat is not renamed to the "Untitled chat" placeholder.
          setLocalAIRenameDraft(localAIChatList.chats.find((chat) => chat.id === contextMenuChatID)?.title ?? '')
        }}>
          <Pencil size={15} /><span>Rename chat</span>
        </button>
        <button type="button" role="menuitem" aria-keyshortcuts="Control+Shift+G Meta+Shift+G" title={`${contextMenuLocalAIInAll ? 'Remove from' : 'Add to'} All rooms (Ctrl / ⌘ + Shift + G)`} onClick={() => {
          setRoomContextMenu(null)
          const preferenceKey = localAIIncludeInAllPreference(contextMenuChatID)
          void setPreference(preferenceKey, !contextMenuLocalAIInAll)
        }}>
          <MessageCircleMore size={15} /><span>{contextMenuLocalAIInAll ? 'Remove from All rooms' : 'Add to All rooms'}</span><kbd aria-hidden="true">{primaryShiftShortcutLabel('G')}</kbd>
        </button>
        <button type="button" role="menuitem" onClick={() => {
          setRoomContextMenu(null)
          clearRoomSelection()
          void setPreference(localAIFavoritePreference(contextMenuChatID), !contextMenuLocalAIRoom.favorite)
        }}>
          <Star size={15} /><span>{contextMenuLocalAIRoom.favorite ? 'Remove from Favorites' : 'Add to Favorites'}</span>
        </button>
        <div className="context-menu-separator" role="separator" />
        <button type="button" role="menuitem" className="is-danger" onClick={() => {
          if (localAIDeleteArmedID !== contextMenuChatID) {
            setLocalAIDeleteArmedID(contextMenuChatID)
            return
          }
          setRoomContextMenu(null)
          clearRoomSelection()
          setLocalAIDeleteArmedID('')
          void deleteLocalAIChat(contextMenuChatID)
        }}>
          <Trash2 size={15} /><span>{localAIDeleteArmedID === contextMenuChatID ? 'Confirm delete' : 'Delete chat'}</span>
        </button>
      </ContextMenu>}
      {contextMenuChatID === null && <ContextMenu x={roomContextMenu.x} y={roomContextMenu.y}>
        {contextMenuIsBulk && <div className="context-menu-meta">{contextMenuRooms.length} chats selected</div>}
        {contextMenuNeedsReplyAddCount > 0 && <button type="button" role="menuitem" aria-keyshortcuts="N" title="Add to Needs reply (N)" onClick={() => void applyBulkRoomAction('needs-reply', contextMenuNeedsReplyAddRooms)}>
          <Reply size={15} /><span>{contextMenuIsBulk ? `Add ${contextMenuNeedsReplyAddCount} to Needs reply` : 'Add to Needs reply'}</span><kbd aria-hidden="true">N</kbd>
        </button>}
        {contextMenuRooms.some((room) => isNeedsReplyRoom(room)) && <button type="button" role="menuitem" aria-keyshortcuts={answeredShortcut} onClick={() => contextMenuIsBulk ? void applyBulkRoomAction('answered', contextMenuRooms) : void markRoomAnswered(roomContextMenu.roomID)} onKeyDown={(event) => {
          if (!contextMenuIsBulk) {
            handleMarkAnsweredKeyDown(event, roomContextMenu.roomID)
            return
          }
          if (event.altKey || event.ctrlKey || event.metaKey || event.key.toUpperCase() !== answeredShortcut) return
          event.preventDefault()
          event.stopPropagation()
          void applyBulkRoomAction('answered', contextMenuRooms)
        }}>
          <Check size={15} /><span>{contextMenuIsBulk ? `Remove ${contextMenuRooms.length} from Needs reply` : 'Remove from Needs reply'}</span><kbd aria-hidden="true">{answeredShortcut}</kbd>
        </button>}
        {contextMenuRooms.length > 0 && <button type="button" role="menuitem" aria-keyshortcuts="U" title="Toggle room unread (U)" onClick={() => {
          if (contextMenuIsBulk) void applyBulkRoomAction(contextMenuHasUnread ? 'read' : 'unread', contextMenuRooms)
          else void (contextMenuHasUnread ? markRoomRead(roomContextMenu.roomID) : markRoomUnread(roomContextMenu.roomID))
        }}>
          {contextMenuHasUnread ? <><Check size={15} /><span>{contextMenuIsBulk ? `Mark ${contextMenuRooms.length} chats read` : 'Mark room read'}</span></> : <><CircleDot size={15} /><span>{contextMenuIsBulk ? `Mark ${contextMenuRooms.length} chats unread` : 'Mark room unread'}</span></>}<kbd aria-hidden="true">U</kbd>
        </button>}
        {contextMenuRooms.length > 0 && <button type="button" role="menuitem" aria-keyshortcuts="A" title="Archive or restore room (A)" onClick={() => {
          if (contextMenuIsBulk) void applyBulkRoomAction(contextMenuNeedsArchive ? 'archive' : 'restore', contextMenuRooms)
          else void setRoomArchived(roomContextMenu.roomID, contextMenuNeedsArchive)
        }}>
          {contextMenuNeedsArchive ? <Archive size={15} /> : <ArchiveRestore size={15} />}
          <span>{contextMenuIsBulk ? `${contextMenuNeedsArchive ? 'Archive' : 'Restore'} ${contextMenuRooms.length} chats` : contextMenuNeedsArchive ? 'Archive room' : 'Restore room'}</span><kbd aria-hidden="true">A</kbd>
        </button>}
        {contextMenuRooms.length > 0 && <button type="button" role="menuitem" aria-keyshortcuts="F" title="Toggle favorite (F)" onClick={() => {
          if (contextMenuIsBulk) void applyBulkRoomAction(contextMenuNeedsFavorite ? 'favorite' : 'unfavorite', contextMenuRooms)
          else {
            setRoomContextMenu(null)
            clearRoomSelection()
            void setPreference(`room.favorite.${roomContextMenu.roomID}`, contextMenuNeedsFavorite)
          }
        }}>
          <Star size={15} fill={contextMenuNeedsFavorite ? 'none' : 'currentColor'} />
          <span>{contextMenuIsBulk ? `${contextMenuNeedsFavorite ? 'Add' : 'Remove'} ${contextMenuRooms.length} ${contextMenuNeedsFavorite ? 'to' : 'from'} Favorites` : contextMenuNeedsFavorite ? 'Add to Favorites' : 'Remove from Favorites'}</span><kbd aria-hidden="true">F</kbd>
        </button>}
        {contextMenuRooms.length > 0 && <button type="button" role="menuitem" aria-keyshortcuts="M" title="Mute or unmute notifications (M)" onClick={() => void applyBulkRoomAction(contextMenuNeedsMute ? 'mute' : 'unmute', contextMenuRooms)}>
          {contextMenuNeedsMute ? <BellOff size={15} /> : <Bell size={15} />}
          <span>{contextMenuIsBulk ? `${contextMenuNeedsMute ? 'Mute' : 'Unmute'} notifications for ${contextMenuRooms.length} chats` : contextMenuNeedsMute ? 'Mute notifications' : 'Unmute notifications'}</span><kbd aria-hidden="true">M</kbd>
        </button>}
      </ContextMenu>}
    </>
  )
})

export const AppSidebar = memo(function AppSidebar({ sidebarWidth, onSidebarWidthChange }: {
  sidebarWidth: number | null
  onSidebarWidthChange: (width: number) => void
}) {
  const app = useSessionRooms()
  const { acceptInvite, activeAccountID, activeListRoomID, answeredShortcut, appZoom, applyMenuFilter, connectionProblem, declineInvite, filteredRooms, handleMarkAnsweredKeyDown, inviteBusyRoomID, isLastMessageByCurrentUser, listRooms, localAIIconByRoomID, menuFilter, needsReplyCount, preferences, roomButtonActionsRef, roomListRef, roomRefinements, roomScope, roomSearchInputRef, roomSearchSummary, search, selectedRoomID, selectedRoomIDs, selectedRoomListIndex, setPreference, setSearch, setSettingsOpen, snapshot, startLocalAIChat, toggleRoomRefinement } = app
  const { aiEnabled, aiReplyDraftBatch, aiSuggestionBatch, busy, cancelAIDraftBatch, cancelAISuggestionBatch, hasEditTarget, generateNeedsReplyDrafts, generateUnansweredSuggestions, volatileAIDrafts } = app
  const draftBatchTitle = aiReplyDraftBatch.status === 'running'
    ? `Generating AI drafts: ${aiReplyDraftBatch.completed} of ${aiReplyDraftBatch.total}`
    : aiReplyDraftBatch.failures.length > 0
      ? aiReplyDraftBatch.failures.join('\n')
      : 'Generate a reply draft for each chat that needs a reply'
  const draftProgressText = `Drafting ${aiReplyDraftBatch.completed} of ${aiReplyDraftBatch.total}${aiReplyDraftBatch.failures.length > 0 ? ` · ${aiReplyDraftBatch.failures.length} failed` : ''}`
  const draftProgressPercent = aiReplyDraftBatch.total > 0 ? Math.round((aiReplyDraftBatch.completed / aiReplyDraftBatch.total) * 100) : 0
  const draftProgressValueText = `${draftProgressText} (${draftProgressPercent}%)`
  const suggestionBatchTitle = aiSuggestionBatch.status === 'running'
    ? `Generating AI suggestions: ${aiSuggestionBatch.completed} of ${aiSuggestionBatch.total}`
    : aiSuggestionBatch.failures.length > 0
      ? aiSuggestionBatch.failures.join('\n')
      : 'Generate ten suggested replies for each unanswered chat'
  const suggestionProgressText = `Drafting ${aiSuggestionBatch.completed} of ${aiSuggestionBatch.total}${aiSuggestionBatch.failures.length > 0 ? ` · ${aiSuggestionBatch.failures.length} failed` : ''}`
  const suggestionProgressPercent = aiSuggestionBatch.total > 0 ? Math.round((aiSuggestionBatch.completed / aiSuggestionBatch.total) * 100) : 0
  const suggestionProgressValueText = `${suggestionProgressText} (${suggestionProgressPercent}%)`
  const activeDraftBatch = aiReplyDraftBatch.status === 'running' ? 'draft' : aiSuggestionBatch.status === 'running' ? 'suggestion' : null
  const activeBatchTotal = activeDraftBatch === 'draft' ? aiReplyDraftBatch.total : aiSuggestionBatch.total
  const activeBatchCompleted = activeDraftBatch === 'draft' ? aiReplyDraftBatch.completed : aiSuggestionBatch.completed
  const activeBatchPercent = activeBatchTotal > 0 ? Math.round((activeBatchCompleted / activeBatchTotal) * 100) : 0
  const activeBatchText = activeDraftBatch === 'draft' ? draftProgressText : suggestionProgressText
  const activeBatchValueText = activeDraftBatch === 'draft' ? draftProgressValueText : suggestionProgressValueText
  const activeBatchLabel = activeDraftBatch === 'draft' ? 'AI reply drafts' : 'AI suggested replies'
  const activeBatchCancelLabel = activeDraftBatch === 'draft' ? 'Cancel AI reply draft generation' : 'Cancel AI suggested replies generation'
  const aiDraftPreview = (room: Room) => {
    if (!isNeedsReplyRoom(room)) return undefined
    return getVolatileAIDraft(volatileAIDrafts, activeAccountID, room.id)?.text.replace(/\s+/g, ' ').trim() || undefined
  }
  const roomFilterOrder = orderRoomFilterSections(preferenceString(preferences, ROOM_FILTER_ORDER_PREFERENCE, ''))
  const roomFilterActions = { applyMenuFilter, toggleRoomRefinement }
  const [draggedRoomFilterID, setDraggedRoomFilterID] = useState<RoomFilterSectionID | null>(null)
  const [roomFilterDropID, setRoomFilterDropID] = useState<RoomFilterSectionID | null>(null)
  const moveRoomFilter = (fromID: RoomFilterSectionID, toID: RoomFilterSectionID) => {
    setDraggedRoomFilterID(null)
    setRoomFilterDropID(null)
    if (fromID === toID) return
    void setPreference(ROOM_FILTER_ORDER_PREFERENCE, moveRoomFilterSection(roomFilterOrder, fromID, toID).join(','))
  }
  const isAllFilterActive = roomScope === 'all' && !roomRefinements.needsReply && !roomRefinements.unanswered && !roomRefinements.favorite
  const isNeedsReplyActive = roomScope === 'all' && roomRefinements.needsReply
  const isUnansweredActive = roomScope === 'all' && roomRefinements.unanswered
  const isFavoriteActive = roomScope === 'all' && roomRefinements.favorite
  // Position is the section's number in the persisted order, matching the Ctrl / ⌘ + 1–6 shortcuts.
  const renderRoomFilterSection = (id: RoomFilterSectionID, position: number) => {
    const activate = () => activateRoomFilterSection(id, roomFilterActions)
    switch (id) {
      case 'all':
        return <button type="button" className={isAllFilterActive ? 'is-active' : ''} aria-label="All" aria-pressed={isAllFilterActive} aria-keyshortcuts={`Control+${position} Meta+${position} Control+Shift+A Meta+Shift+A`} title={`All rooms (Ctrl / ⌘ + ${position}; Ctrl / ⌘ + Shift + A)`} onClick={activate}><span className="filter-symbol"><MessageCircleMore size={14} /></span><span className="filter-label">All</span></button>
      case 'needs-reply':
        return (
          <button type="button" className={isNeedsReplyActive ? 'is-active' : ''} aria-label="Needs reply" aria-pressed={isNeedsReplyActive} aria-keyshortcuts={`Control+${position} Meta+${position} ${answeredShortcut} Control+Shift+U Meta+Shift+U`} title={`Needs reply (Ctrl / ⌘ + ${position}; Ctrl / ⌘ + Shift + U; ${answeredShortcut} marks answered)`} onClick={activate} onKeyDown={(event) => handleMarkAnsweredKeyDown(event, selectedRoomID)}>
            <span className="filter-symbol"><CircleDot size={14} /></span><span className="filter-label">Needs reply</span>{needsReplyCount > 0 && <span className="filter-count">{needsReplyCount}</span>}
          </button>
        )
      case 'ai':
        return <button type="button" className={roomScope === 'local-ai' ? 'is-active' : ''} aria-label="AI chats" aria-pressed={roomScope === 'local-ai'} aria-keyshortcuts={`Control+${position} Meta+${position}`} title={`Private AI chats (Ctrl / ⌘ + ${position})`} onClick={activate}><span className="filter-symbol"><Sparkles size={14} /></span><span className="filter-label">AI</span></button>
      case 'archive':
        return <button type="button" className={roomScope === 'archived' ? 'is-active' : ''} aria-label="Archived rooms" aria-pressed={roomScope === 'archived'} aria-keyshortcuts={`Control+${position} Meta+${position} Control+Shift+H Meta+Shift+H`} title={`Archived rooms (Ctrl / ⌘ + ${position}; Ctrl / ⌘ + Shift + H)`} onClick={activate}><span className="filter-symbol"><Archive size={14} /></span><span className="filter-label">Archive</span></button>
      case 'unanswered':
        return <button type="button" className={`room-refinement-chip${isUnansweredActive ? ' is-active' : ''}`} aria-label="Unanswered rooms" aria-pressed={isUnansweredActive} aria-keyshortcuts={`Control+${position} Meta+${position} Control+Shift+R Meta+Shift+R`} title={`Unanswered rooms (Ctrl / ⌘ + ${position}; Ctrl / ⌘ + Shift + R)`} onClick={activate}><span className="filter-symbol"><Reply size={14} /></span><span className="filter-label">Unanswered</span></button>
      case 'favorites':
        return <button type="button" className={`room-refinement-chip${isFavoriteActive ? ' is-active' : ''}`} aria-label="Favorite rooms" aria-pressed={isFavoriteActive} aria-keyshortcuts={`Control+${position} Meta+${position} Control+Shift+F Meta+Shift+F`} title={`Favorites (Ctrl / ⌘ + ${position}; Ctrl / ⌘ + Shift + F)`} onClick={activate}><span className="filter-symbol"><Star size={14} /></span><span className="filter-label">Favorites</span></button>
    }
  }
  const roomEmpty = search.trim()
    ? roomSearchSummary.pending
      ? { title: 'Searching messages…', detail: 'Rooms with matching messages will appear here.', icon: Search }
      : { title: 'No matching rooms', detail: 'Try a different name, message text, or clear your search.', icon: Search }
    : roomScope === 'archived'
      ? { title: 'No archived rooms', detail: 'Rooms you archive will appear here.', icon: Archive }
      : roomScope === 'local-ai'
        ? { title: 'No private model chats yet', detail: 'Start a new chat to save it here.', icon: Sparkles }
        : listRooms.length === 0
          ? { title: 'No rooms yet', detail: 'New conversations will appear here.', icon: MessageCircleMore }
          : { title: 'No rooms match these filters', detail: 'Switch to All to see your rooms.', icon: MessageCircleMore }
  const EmptyIcon = roomEmpty.icon
  return (
    <aside className="sidebar">
      {/* Empty drag strip under the macOS traffic lights; the window title bar is transparent. */}
      <div className="sidebar-titlebar" aria-hidden="true" style={{ '--wails-draggable': 'drag' } as React.CSSProperties} />
      <ConnectionStatusBanner problem={connectionProblem} pendingEvents={app.snapshot.pendingEvents ?? 0} />
      <AIStatusBanner />
      {!app.snapshot.syncReady && !connectionProblem && app.snapshot.connectionState !== 'offline' && (
        <div className="connection-banner" role="status">Syncing your Matrix chats...</div>
      )}
      <>
        <div className={`room-search-row${search ? ' has-query' : ''}`}>
          <label className="room-search" title="Find a room">
            <Search size={14} aria-hidden="true" />
            <input
              ref={roomSearchInputRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                if (search) setSearch('')
                else event.currentTarget.blur()
              }}
              placeholder="Search rooms and messages"
              aria-label="Find a room"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
            />
            {search && <button type="button" aria-label="Clear room search" title="Clear room search" onClick={() => { setSearch(''); roomSearchInputRef.current?.focus() }}><X size={14} aria-hidden="true" /></button>}
          </label>
          <div className="room-filters" role="group" aria-label="Filter rooms">
            {roomFilterOrder.map((id, index) => (
              <span
                key={id}
                className={`room-filter-slot${draggedRoomFilterID === id ? ' is-dragging' : ''}${roomFilterDropID === id && draggedRoomFilterID !== id ? ' is-drop-target' : ''}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', id)
                  setDraggedRoomFilterID(id)
                }}
                onDragOver={(event) => {
                  if (!draggedRoomFilterID) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  if (roomFilterDropID !== id) setRoomFilterDropID(id)
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setRoomFilterDropID(null)
                }}
                onDrop={(event) => {
                  if (!draggedRoomFilterID) return
                  event.preventDefault()
                  moveRoomFilter(draggedRoomFilterID, id)
                }}
                onDragEnd={() => {
                  setDraggedRoomFilterID(null)
                  setRoomFilterDropID(null)
                }}
              >
                {renderRoomFilterSection(id, index + 1)}
              </span>
            ))}
          </div>
          <button className="sidebar-icon" type="button" aria-label="Settings" title="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings size={14} />
          </button>
        </div>
        {menuFilter === 'all' && <InviteList invites={snapshot.invites ?? []} busyRoomID={inviteBusyRoomID} onAccept={(invite) => void acceptInvite(invite)} onDecline={(invite) => void declineInvite(invite)} />}
        {roomScope === 'local-ai' && (
          <button className="local-ai-new-chat" type="button" title="New private chat (Ctrl / ⌘ + Shift + M)" onClick={() => startLocalAIChat()}>
            <Plus size={14} aria-hidden="true" />
            <span>New private chat</span>
            <kbd aria-hidden="true">{primaryModifierLabel()}⇧M</kbd>
          </button>
        )}
        <div className="room-section-label">{roomScope !== 'all' && <span>{roomScope === 'archived' ? 'ARCHIVED' : 'AI CHATS'}</span>}<span className="room-section-actions">{aiReplyDraftBatch.notice && <span className="room-section-notice" role="status">{aiReplyDraftBatch.notice}</span>}{aiSuggestionBatch.notice && <span className="room-section-notice" role="status">{aiSuggestionBatch.notice}</span>}{roomScope === 'all' && roomRefinements.needsReply && <button className="room-archive-all" type="button" aria-label={aiReplyDraftBatch.status === 'running' ? `Generating AI reply drafts, ${aiReplyDraftBatch.completed} of ${aiReplyDraftBatch.total} complete` : 'Generate AI reply drafts'} title={draftBatchTitle} disabled={!aiEnabled || busy || hasEditTarget || aiReplyDraftBatch.status === 'running' || aiSuggestionBatch.status === 'running'} onClick={() => void generateNeedsReplyDrafts()}><Sparkles size={13} /></button>}{roomScope === 'all' && roomRefinements.unanswered && <button className="room-archive-all" type="button" aria-label={aiSuggestionBatch.status === 'running' ? `Generating AI suggested replies, ${aiSuggestionBatch.completed} of ${aiSuggestionBatch.total} complete` : 'Generate AI suggested replies'} title={suggestionBatchTitle} disabled={!aiEnabled || busy || hasEditTarget || aiSuggestionBatch.status === 'running' || aiReplyDraftBatch.status === 'running'} onClick={() => void generateUnansweredSuggestions()}><Sparkles size={13} /></button>}</span></div>
        {activeDraftBatch && (
          <div className="draft-progress">
            <div className="draft-progress-track" role="progressbar" aria-label={activeBatchLabel} aria-valuemin={0} aria-valuemax={activeBatchTotal} aria-valuenow={activeBatchCompleted} aria-valuetext={activeBatchValueText}>
              <span className="draft-progress-fill" style={{ width: `${activeBatchPercent}%` }} />
            </div>
            <span className="draft-progress-text">{activeBatchText}</span>
            <button className="room-archive-all" type="button" aria-label={activeBatchCancelLabel} title={activeBatchCancelLabel} onClick={() => activeDraftBatch === 'draft' ? cancelAIDraftBatch() : cancelAISuggestionBatch()}><X size={13} /></button>
          </div>
        )}
        {roomSearchSummary.active && (
          <div className="room-search-status" aria-live="polite">
            <span>{roomSearchSummary.nameMatches} by name</span>
            <span aria-hidden="true">·</span>
            <span>{roomSearchSummary.contentMatches} by conversation content</span>
            {roomSearchSummary.pending && <span className="room-search-pending">Searching…</span>}
          </div>
        )}
        <VirtualRoomList
          listRef={roomListRef}
          rooms={filteredRooms}
          lowSpec={preferenceBoolean(preferences, LOW_SPEC_PREFERENCE)}
          diskCache={preferenceBoolean(preferences, DISK_CACHE_PREFERENCE)}
          selectedRoomIndex={selectedRoomListIndex}
          rowHeight={Math.round((preferenceBoolean(preferences, 'sidebar.compact_chat_list') ? ROOM_ROW_HEIGHT_COMPACT : ROOM_ROW_HEIGHT) * appZoom / 100)}
          listCount={Math.max(filteredRooms.length, snapshot?.slidingSyncListCounts?.main ?? 0)}
          rangeKey={snapshot?.accountId ?? ''}
          onVisibleRange={reportRoomListVisibleRange}
          renderRoom={(room, index) => (
            <RoomButton
              key={`${room.accountId}:${room.id}`}
              room={room}
              index={index}
              active={room.id === activeListRoomID}
              needsReply={isNeedsReplyRoom(room)}
              aiDraft={aiDraftPreview(room)}
              multiSelected={selectedRoomIDs.length > 1 && selectedRoomIDs.includes(room.id)}
              lastMessageByMe={isLastMessageByCurrentUser(room)}
              use24Hour={preferenceBoolean(preferences, 'appearance.time_24_hour')}
              showNetwork={preferenceBoolean(preferences, 'sidebar.network_icons')}
              showUnreadCounts={preferenceBoolean(preferences, 'sidebar.show_unread_counts', true)}
              aiIcon={localAIIconByRoomID.get(room.id)}
              actionsRef={roomButtonActionsRef}
            />
          )}
          emptyContent={filteredRooms.length === 0 && (
            <div className="room-empty" role="status">
              <span className="room-empty-icon"><EmptyIcon size={17} aria-hidden="true" /></span>
              <strong>{roomEmpty.title}</strong>
              <span>{roomEmpty.detail}</span>
            </div>
          )}
        />
        <SidebarRoomContextMenu />
      </>
      <SidebarResizeHandle width={sidebarWidth} onWidthChange={onSidebarWidthChange} />
    </aside>
  )
})
