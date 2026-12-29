import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, RotateCcw, Search, X } from 'lucide-react'
import type { Message, Room } from '../bindings/mychat/desktop/models.js'
import { DialogScrim, DialogSurface } from './DialogSurface'
import { MediaViewerDialog, mediaFilename } from './MediaViewerDialog'
import { adjacentMediaIndex, type MediaNavigation } from './mediaViewer'
import { roomTranscriptionLanguage } from './aiLanguages'
import { LOW_SPEC_PREFERENCE } from './preferences'
import { ErrorNotice } from './ErrorNotice'
import {
  Avatar,
  MEDIA_GALLERY_FILTERS,
  MessageMedia,
  displayMessageBody,
  filterMediaGalleryItems,
  filterViewerMediaItems,
  formatMediaGalleryDateTime,
  mediaGalleryCategory,
  mediaGalleryMessageKey,
  mediaGallerySenders,
  preferenceBoolean,
  preferenceString,
  rankQuickSwitcherRooms,
  refineMediaGalleryItems,
  type MediaGalleryDateRange,
  type MediaGalleryFilter,
  type PreferenceValues,
} from './appShared'

export function ForwardMessageDialog({ message, destinations, targetRoomID, busy, error, onTargetChange, onClose, onConfirm }: {
  message: Message
  destinations: Room[]
  targetRoomID: string
  busy: boolean
  error: string
  onTargetChange: (roomID: string) => void
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const filteredDestinations = useMemo(() => rankQuickSwitcherRooms(destinations, query), [destinations, query])
  const activeIndex = filteredDestinations.findIndex((room) => room.id === targetRoomID)
  const effectiveIndex = activeIndex >= 0 ? activeIndex : 0
  const activeOptionID = filteredDestinations.length > 0 ? `forward-room-option-${effectiveIndex}` : undefined
  const activeRoomID = filteredDestinations[effectiveIndex]?.id ?? ''
  const hasMedia = Boolean(message.mediaUri && !message.decryptionError)
  const previewText = hasMedia ? t('uiPolish.forward.mediaLabel', { name: mediaFilename(message) }) : displayMessageBody(message)

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('.forward-message-option.is-selected')
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' })
  }, [activeRoomID, filteredDestinations.length])

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (filteredDestinations.length === 0) return
      const next = (effectiveIndex + (event.key === 'ArrowDown' ? 1 : -1) + filteredDestinations.length) % filteredDestinations.length
      onTargetChange(filteredDestinations[next].id)
      return
    }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      const selected = filteredDestinations[effectiveIndex]
      if (selected && !busy) {
        if (selected.id !== targetRoomID) onTargetChange(selected.id)
        onConfirm()
      }
      return
    }
    if (event.key === 'Escape' && query) {
      event.preventDefault()
      event.stopPropagation()
      setQuery('')
    }
  }

  return (
    <DialogScrim variant="modal" onDismiss={onClose}>
      <DialogSurface className="dialog-modal-card forward-message-dialog" labelledBy="forward-message-title" onClose={onClose}>
        <header className="room-info-header">
          <div><span className="eyebrow">{t('workspace.dialogs.forwardEyebrow')}</span><h2 id="forward-message-title">{t('workspace.dialogs.forwardTitle')}</h2></div>
          <button className="icon-button" type="button" aria-label={t('workspace.dialogs.closeForward')} title={t('workspace.dialogs.closeForward')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="room-info-content forward-message-content">
          <div className="forward-message-preview">{previewText}</div>
          <div className="forward-message-destination">
            <span>{t('workspace.dialogs.sendTo')}</span>
            <label className="forward-message-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                autoFocus
                value={query}
                placeholder={t('uiPolish.forward.searchPlaceholder')}
                aria-label={t('uiPolish.forward.searchLabel')}
                aria-controls="forward-message-listbox"
                aria-activedescendant={activeOptionID}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                onChange={(event) => {
                  const nextQuery = event.target.value
                  setQuery(nextQuery)
                  const nextRooms = rankQuickSwitcherRooms(destinations, nextQuery)
                  if (nextRooms.length > 0 && !nextRooms.some((room) => room.id === targetRoomID)) {
                    onTargetChange(nextRooms[0].id)
                  }
                }}
                onKeyDown={handleSearchKeyDown}
              />
            </label>
            <div id="forward-message-listbox" ref={listRef} className="forward-message-list" role="listbox" aria-label={t('workspace.dialogs.forwardDestination')}>
              {filteredDestinations.length === 0 ? (
                <p className="forward-message-empty">{t('uiPolish.forward.noMatches')}</p>
              ) : filteredDestinations.map((room, index) => (
                <button
                  key={room.id}
                  id={`forward-room-option-${index}`}
                  type="button"
                  role="option"
                  aria-selected={room.id === targetRoomID}
                  className={`forward-message-option${room.id === targetRoomID ? ' is-selected' : ''}`}
                  onClick={() => onTargetChange(room.id)}
                  onDoubleClick={() => {
                    onTargetChange(room.id)
                    if (!busy) onConfirm()
                  }}
                >
                  <Avatar uri={room.avatar} label={room.name || room.id} className="forward-message-avatar" deferLoad />
                  <span className="forward-message-option-name">{room.name || room.id}</span>
                  {room.bridge && <small className="forward-message-bridge">{room.bridge}</small>}
                </button>
              ))}
            </div>
          </div>
          {error && <ErrorNotice message={error} />}
        </div>
        <div className="forward-message-actions">
          <button type="button" onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
          <button className="is-primary" type="button" onClick={onConfirm} disabled={busy || !targetRoomID}><ArrowUpRight size={15} />{busy ? t('workspace.dialogs.forwarding') : t('workspace.dialogs.forward')}</button>
        </div>
      </DialogSurface>
    </DialogScrim>
  )
}

export function MediaGalleryDialog({ roomID, roomName, items, filter, loading, scanned, error, preferences, onFilterChange, onClose, onRetry }: {
  roomID: string
  roomName: string
  items: Message[]
  filter: MediaGalleryFilter
  loading: boolean
  scanned: number
  error: string
  preferences: PreferenceValues
  onFilterChange: (filter: MediaGalleryFilter) => void
  onClose: () => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const filterLabels = { all: 'allMedia', images: 'images', videos: 'videos', audio: 'audio', files: 'files' } as const
  const [senderID, setSenderID] = useState('')
  const [dateRange, setDateRange] = useState<MediaGalleryDateRange>('any')
  const [search, setSearch] = useState('')
  // The date windows are measured from when the gallery opened, so the list does not shift while it stays open.
  const [openedAt] = useState(() => Date.now())
  const senders = mediaGallerySenders(items)
  // A sender who is no longer in the history cannot match anything, so the select falls back to all senders.
  const activeSenderID = senders.some((sender) => sender.id === senderID) ? senderID : ''
  const refined = activeSenderID !== '' || dateRange !== 'any' || search.trim() !== ''
  const visible = refineMediaGalleryItems(filterMediaGalleryItems(items, filter), { sender: activeSenderID, dateRange, search, now: openedAt })
  const lowSpec = preferenceBoolean(preferences, LOW_SPEC_PREFERENCE)
  const [viewer, setViewer] = useState<{ key: string; startTime: number } | null>(null)
  // The viewer shows images and videos, so arrow keys step through both and skip files.
  const viewerItems = filterViewerMediaItems(visible)
  const viewedIndex = viewer === null ? -1 : viewerItems.findIndex((message) => mediaGalleryMessageKey(message) === viewer.key)
  const viewed = viewedIndex >= 0 ? viewerItems[viewedIndex] : null

  function navigateViewer(target: MediaNavigation) {
    if (target === 'first' || target === 'last') {
      const edge = viewerItems[target === 'first' ? 0 : viewerItems.length - 1]
      if (edge) setViewer({ key: mediaGalleryMessageKey(edge), startTime: 0 })
      return
    }
    const nextIndex = adjacentMediaIndex(viewedIndex, viewerItems.length, target === 'previous' ? -1 : 1)
    if (nextIndex !== null) setViewer({ key: mediaGalleryMessageKey(viewerItems[nextIndex]), startTime: 0 })
  }

  return (
    <>
    <DialogScrim variant="modal" className="media-gallery-scrim" onDismiss={onClose}>
      <DialogSurface className="media-gallery-dialog" labelledBy="media-gallery-title" onClose={onClose}>
        <header className="room-info-header media-gallery-header">
          <div><span className="eyebrow">{t('workspace.dialogs.mediaEyebrow')}</span><h2 id="media-gallery-title">{t('workspace.dialogs.mediaTitle', { room: roomName })}</h2></div>
          <button className="icon-button" type="button" aria-label={t('workspace.dialogs.closeMedia')} title={t('workspace.dialogs.closeMedia')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="media-gallery-toolbar">
          <div className="media-gallery-filters" role="group" aria-label={t('workspace.dialogs.filterMedia')}>
            {MEDIA_GALLERY_FILTERS.map((option) => (
              <button key={option.value} className="media-gallery-filter" type="button" aria-label={`${t(`workspace.dialogs.${filterLabels[option.value]}`)}, ${filterMediaGalleryItems(items, option.value).length}`} aria-pressed={filter === option.value} onClick={() => onFilterChange(option.value)}>
                {t(`workspace.dialogs.${filterLabels[option.value]}`)}<span>{filterMediaGalleryItems(items, option.value).length}</span>
              </button>
            ))}
          </div>
          <div className="media-gallery-refine" role="group" aria-label={t('workspace.dialogs.refineMedia')}>
            <input className="media-gallery-search" type="search" value={search} placeholder={t('workspace.dialogs.searchMedia')} aria-label={t('workspace.dialogs.searchMedia')} onChange={(event) => setSearch(event.target.value)} />
            <select aria-label={t('workspace.dialogs.filterSender')} value={activeSenderID} onChange={(event) => setSenderID(event.target.value)}>
              <option value="">{t('workspace.dialogs.allSenders')}</option>
              {senders.map((sender) => <option key={sender.id} value={sender.id}>{sender.name}</option>)}
            </select>
            <select aria-label={t('workspace.dialogs.filterDate')} value={dateRange} onChange={(event) => setDateRange(event.target.value as MediaGalleryDateRange)}>
              <option value="any">{t('workspace.dialogs.anyDate')}</option>
              <option value="week">{t('workspace.dialogs.pastWeek')}</option>
              <option value="month">{t('workspace.dialogs.pastMonth')}</option>
              <option value="year">{t('workspace.dialogs.pastYear')}</option>
            </select>
          </div>
        </div>
        <div className="media-gallery-content">
          {loading && <p className="media-gallery-status" role="status">{t('workspace.dialogs.scanningHistory', { count: scanned })}</p>}
          {error && <ErrorNotice message={error} action={<button className="error-notice-action media-gallery-retry" type="button" onClick={onRetry}><RotateCcw size={14} />{t('workspace.dialogs.retry')}</button>} />}
          {visible.length === 0
            ? <p className="media-gallery-empty">{loading ? t('workspace.dialogs.noMediaYet') : refined ? t('workspace.dialogs.noMatchingMedia') : t('workspace.dialogs.noMedia', { type: t(`workspace.dialogs.${filterLabels[filter]}`) })}</p>
            : <div className="media-gallery-grid">
              {visible.map((message) => (
                <article key={mediaGalleryMessageKey(message)} className="media-gallery-item" aria-label={`${mediaGalleryCategory(message)} attachment ${message.body || 'attachment'} from ${message.senderName || message.sender}`}>
                  <div className="media-gallery-item-meta">
                    <span title={message.senderName || message.sender}>{message.senderName || message.sender || t('workspace.dialogs.unknownSender')}</span>
                    {message.timestamp > 0 && <time dateTime={new Date(message.timestamp).toISOString()}>{formatMediaGalleryDateTime(message.timestamp, preferences)}</time>}
                  </div>
                  <MessageMedia roomID={roomID} message={message} loadImageOnDemand={lowSpec} aiEnabled={Boolean(preferenceString(preferences, 'ai.endpoint', '').trim())} chatLanguage={roomTranscriptionLanguage(preferences, roomID)} canUseDraft={false} onUseDraft={() => { }} onOpenViewer={(opened, startTime = 0) => setViewer({ key: mediaGalleryMessageKey(opened), startTime })} />
                </article>
              ))}
            </div>}
        </div>
      </DialogSurface>
    </DialogScrim>
    {viewed && (
      <MediaViewerDialog
        roomID={roomID}
        message={viewed}
        startTime={viewer?.startTime ?? 0}
        position={viewedIndex >= 0 ? { current: viewedIndex + 1, total: viewerItems.length } : undefined}
        canNavigatePrevious={viewedIndex > 0}
        canNavigateNext={viewedIndex >= 0 && viewedIndex < viewerItems.length - 1}
        onClose={() => setViewer(null)}
        onNavigate={navigateViewer}
        singleKeyShortcuts={preferenceBoolean(preferences, 'shortcuts.single_keys', true)}
      />
    )}
    </>
  )
}
