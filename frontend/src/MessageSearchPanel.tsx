import { memo, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Search, X } from 'lucide-react'
import type { MessageSearchResult, Room } from '../bindings/mychat/desktop/models.js'
import { activeLocale } from './i18n'
import { useMessageSearchSnapshot, type MessageSearchStore } from './messageSearchStore'

type MessageSearchPanelProps = {
  store: MessageSearchStore
  rooms: Room[]
  roomsByID: Map<string, Room>
  activeRoomID?: string
  activeRoomName?: string
  onClose: () => void
  onOpenResult: (result: MessageSearchResult) => void
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function highlightSearchMatch(text: string, rawQuery: string): ReactNode {
  const terms = Array.from(new Set(rawQuery.trim().split(/\s+/).filter(Boolean))).slice(0, 8)
  if (!text || terms.length === 0) return text
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi')
  const parts = text.split(pattern)
  if (parts.length <= 1) return text
  return parts.map((part, index) => (index % 2 === 1 ? <mark key={index}>{part}</mark> : part))
}

export const MessageSearchPanel = memo(function MessageSearchPanel({
  store,
  rooms,
  roomsByID,
  activeRoomID = '',
  activeRoomName = '',
  onClose,
  onOpenResult,
}: MessageSearchPanelProps) {
  const { t } = useTranslation()
  const resultsRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const {
    source,
    query,
    roomID,
    sender,
    from,
    to,
    results,
    nextBatch,
    status,
    searching,
  } = useMessageSearchSnapshot(store)

  function handleEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (query) {
      store.reset()
      inputRef.current?.focus()
      return
    }
    onClose()
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      handleEscape(event)
      return
    }
    if (event.key === 'ArrowDown' && !searching) {
      const first = resultsRef.current?.querySelector<HTMLButtonElement>('.message-search-result')
      if (first) {
        event.preventDefault()
        first.focus()
      }
    }
  }

  function handleResultKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      handleEscape(event)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = Array.from(resultsRef.current?.querySelectorAll<HTMLButtonElement>('.message-search-result') ?? [])
    if (buttons.length === 0) return
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (currentIndex < 0) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && currentIndex === 0) {
      inputRef.current?.focus()
      return
    }
    const nextIndex = event.key === 'ArrowDown'
      ? Math.min(buttons.length - 1, currentIndex + 1)
      : Math.max(0, currentIndex - 1)
    buttons[nextIndex]?.focus()
  }

  return (
    <section className="message-search-panel" aria-label={t('workspace.search.panelLabel')} onKeyDown={handleEscape}>
      <div className="message-search-heading">
        <h3>{t('workspace.search.title')}</h3>
        <button className="icon-button" type="button" aria-label={t('workspace.search.close')} title={t('workspace.search.closeTitle')} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="message-search-scope" role="group" aria-label={t('workspace.search.source')}>
        <button type="button" disabled={searching} aria-pressed={source === 'local'} onClick={() => store.selectSource('local')}>{t('workspace.search.thisDevice')}</button>
        <button type="button" disabled={searching} aria-pressed={source === 'homeserver'} onClick={() => store.selectSource('homeserver')}>{t('workspace.search.homeserver')}</button>
      </div>
      {activeRoomID && (
        <div className="message-search-room-chips" role="group" aria-label={t('workspaceAccessible.filterByRoom')}>
          <button type="button" disabled={searching} aria-pressed={roomID === ''} onClick={() => store.setRoomID('')}>{t('uiPolish.search.allRooms')}</button>
          <button type="button" disabled={searching} aria-pressed={roomID === activeRoomID} title={activeRoomName || activeRoomID} onClick={() => store.setRoomID(activeRoomID)}>{t('uiPolish.search.thisRoom')}</button>
        </div>
      )}
      {source === 'homeserver' && <p className="message-search-privacy-note">{t('workspace.search.privacy')}</p>}
      <form className="message-search-form" onSubmit={(event) => void store.submit(event)}>
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(event) => store.setQuery(event.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder={t(source === 'local' ? 'workspace.search.localPlaceholder' : 'workspace.search.homeserverPlaceholder')}
          aria-label={t(source === 'local' ? 'workspace.search.localLabel' : 'workspace.search.homeserverLabel')}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
        />
        <button className="search-submit" type="submit" aria-label={t('workspace.search.submit')} title={t('workspace.search.title')} disabled={!query.trim() || searching}>
          <Search size={16} />
        </button>
      </form>
      <details className="message-search-filters">
        <summary>{t('workspace.search.filters')}</summary>
        <div className="message-search-filter-grid">
          <label>
            <span>{t('workspace.search.chat')}</span>
            <select aria-label={t('workspaceAccessible.filterByRoom')} value={roomID} onChange={(event) => store.setRoomID(event.target.value)}>
              <option value="">{t('workspace.search.allChats')}</option>
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.name || room.id}</option>)}
            </select>
          </label>
          <label>
            <span>{t('workspace.search.sender')}</span>
            <input aria-label={t('workspaceAccessible.filterBySender')} value={sender} onChange={(event) => store.setSender(event.target.value)} placeholder={t('workspace.search.senderPlaceholder')} spellCheck={false} autoCorrect="off" autoCapitalize="off" />
          </label>
          <label>
            <span>{t('workspace.search.from')}</span>
            <input aria-label={t('workspace.search.fromDate')} type="date" value={from} onChange={(event) => store.setFrom(event.target.value)} />
          </label>
          <label>
            <span>{t('workspace.search.to')}</span>
            <input aria-label={t('workspace.search.toDate')} type="date" value={to} onChange={(event) => store.setTo(event.target.value)} />
          </label>
        </div>
      </details>
      {status && <p className="message-search-status" role="status">{status}</p>}
      <div className="message-search-results" ref={resultsRef} aria-live="polite" aria-label={t('uiPolish.search.resultsList')} onKeyDown={handleResultKeyDown}>
        {searching && <div className="message-search-empty"><span className="loading-mark" />{t(source === 'local' ? 'workspace.search.searchingLocal' : 'workspace.search.searchingHomeserver')}</div>}
        {!searching && results.map((result, index) => {
          const room = roomsByID.get(result.roomID)
          const message = result.message
          return (
            <button className="message-search-result" key={`${result.roomID}:${message.id || message.transactionId || index}`} type="button" aria-label={t('workspace.search.openInRoom', { room: room?.name || result.roomID })} title={t('workspace.search.openInRoom', { room: room?.name || result.roomID })} onClick={() => onOpenResult(result)}>
              <span className="message-search-room">{room?.name || result.roomID}{room?.bridge && <small>{room.bridge}</small>}</span>
              <div className="message-search-meta">
                <strong>{message.senderName || message.sender}</strong>
                {message.timestamp > 0 && <time>{new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.timestamp))}</time>}
              </div>
              <p>{highlightSearchMatch(message.body, query)}</p>
            </button>
          )
        })}
        {!searching && nextBatch && <button className="message-search-more" type="button" onClick={() => void store.loadMore()}>{t('workspace.search.loadMore')}</button>}
      </div>
    </section>
  )
})
