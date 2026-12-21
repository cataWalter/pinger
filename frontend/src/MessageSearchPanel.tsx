import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Search, X } from 'lucide-react'
import type { MessageSearchResult, Room } from '../bindings/mychat/desktop/models.js'
import { activeLocale } from './i18n'
import { useMessageSearchSnapshot, type MessageSearchStore } from './messageSearchStore'

type MessageSearchPanelProps = {
  store: MessageSearchStore
  rooms: Room[]
  roomsByID: Map<string, Room>
  onClose: () => void
  onOpenResult: (result: MessageSearchResult) => void
}

export const MessageSearchPanel = memo(function MessageSearchPanel({
  store,
  rooms,
  roomsByID,
  onClose,
  onOpenResult,
}: MessageSearchPanelProps) {
  const { t } = useTranslation()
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

  return (
    <section className="message-search-panel" aria-label={t('workspace.search.panelLabel')}>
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
      {source === 'homeserver' && <p className="message-search-privacy-note">{t('workspace.search.privacy')}</p>}
      <form className="message-search-form" onSubmit={(event) => void store.submit(event)}>
        <input
          autoFocus
          value={query}
          onChange={(event) => store.setQuery(event.target.value)}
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
      <div className="message-search-results" aria-live="polite">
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
              <p>{message.body}</p>
            </button>
          )
        })}
        {!searching && nextBatch && <button className="message-search-more" type="button" onClick={() => void store.loadMore()}>{t('workspace.search.loadMore')}</button>}
      </div>
    </section>
  )
})
