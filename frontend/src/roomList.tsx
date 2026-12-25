import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Bot, CheckCheck, FileText, MessageSquare, Pin, Reply, Sparkles, Star } from 'lucide-react'
import './i18n'
import { AppService } from '../bindings/mychat/desktop'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { isLocalAIRoomID, type LocalAIChatIcon } from './localAIChats'
import { type RoomButtonActions } from './appTypes'
import {
  DISK_CACHE_ROOM_LIST_VIRTUALIZATION_THRESHOLD,
  LOW_SPEC_ROOM_LIST_VIRTUALIZATION_THRESHOLD,
  ROOM_LIST_MAX_SYNC_RANGE,
  ROOM_LIST_RANGE_PREFETCH,
  ROOM_LIST_VIRTUALIZATION_THRESHOLD,
} from './appConstants'
import { avatarStyle, Avatar, networkHue } from './avatar'
import { formatTime, formatTimeOrDate } from './format'
import { roomActivityAt } from './rooms'

export const LOCAL_AI_ROW_ICONS: Record<LocalAIChatIcon, typeof MessageSquare> = { agent: Bot, chat: MessageSquare, summary: FileText }

export const RoomButton = memo(function RoomButton({ room, index, active, needsReply, multiSelected, lastMessageByMe, use24Hour, showNetwork, showPreviews = true, showUnreadCounts, aiIcon, aiDraft, actionsRef }: { room: Room; index: number; active: boolean; needsReply: boolean; multiSelected: boolean; lastMessageByMe: boolean; use24Hour: boolean; showNetwork: boolean; showPreviews?: boolean; showUnreadCounts: boolean; aiIcon?: LocalAIChatIcon; aiDraft?: string; actionsRef: { current: RoomButtonActions } }) {
  const { t } = useTranslation()
  const isLocalAI = isLocalAIRoomID(room.id)
  const localAIKind = aiIcon ?? 'chat'
  const RowIcon = LOCAL_AI_ROW_ICONS[localAIKind]
  const hasUnread = room.unread > 0 || room.markedUnread
  const seenTime = lastMessageByMe && room.preview && room.lastEventSeenAt > 0
    ? t('workspace.timeline.seenAt', { time: formatTime(room.lastEventSeenAt, use24Hour) }) : ''
  // Rooms without a message time show their sorting time, which the sidebar is already ordered by.
  const activityAt = roomActivityAt(room)
  const needsReplyBadge = needsReply && <span className="needs-reply-dot" role="img" aria-label={t('navigation.needsReply')} title={t('navigation.needsReply')}><Reply size={13} aria-hidden="true" /></span>
  return (
    <button data-room-index={index} className={`room-button ${isLocalAI ? 'is-local-ai' : ''} ${active ? 'is-active' : ''} ${multiSelected ? 'is-multiselected' : ''} ${room.muted ? 'is-muted' : ''} ${hasUnread ? 'has-unread' : ''}`} onClick={(event) => actionsRef.current.onSelect(room, index, event)} onKeyDown={(event) => actionsRef.current.onKeyDown(room, index, event)} onContextMenu={(event) => actionsRef.current.onContextMenu(room, event)} aria-current={active ? 'page' : undefined} title={room.name || room.id}>
      {isLocalAI
        ? <span className="room-avatar room-avatar-ai" data-ai-kind={localAIKind} aria-hidden="true"><RowIcon size={14} /></span>
        : <Avatar uri={room.avatar} label={room.name || room.id} className="room-avatar" style={avatarStyle(room.name || room.id)} deferLoad />}
      <span className="room-copy">
        <span className="room-name">{!showPreviews && needsReplyBadge}{room.pinned && <Pin size={10} fill="currentColor" role="img" aria-label={t('roomRow.pinned')} />}{room.favorite && <Star size={10} fill="currentColor" role="img" aria-label={t('roomRow.favorite')} />}<span className="room-name-text">{room.name || room.id}</span>{room.muted && <span className="room-muted-mark" title={t('roomRow.muted')}>{t('roomRow.mutedBadge')}</span>}{showNetwork && room.bridge && <span className="room-network" style={{ '--network-hue': networkHue(room.bridge) } as React.CSSProperties}>{room.bridge}</span>}</span>
        <span className="room-preview">
          {showPreviews && needsReplyBadge}
          {aiDraft
            ? <span className="room-preview-text" title={t('roomRow.aiDraft')}><Sparkles size={11} aria-hidden="true" /> {aiDraft}</span>
            : <>
              {lastMessageByMe && room.preview && (seenTime
                ? <span className="room-preview-sent is-seen" role="img" aria-label={t('roomRow.seen')} aria-description={seenTime} title={seenTime}><CheckCheck size={13} aria-hidden="true" /></span>
                : <span className="room-preview-sent" role="img" aria-label={t('roomRow.sentByYou')} title={t('roomRow.sentByYou')}><ArrowUpRight size={13} aria-hidden="true" /></span>)}
              <span className="room-preview-copy">
                <span className={`room-preview-text ${room.preview && room.lastEventSender && !lastMessageByMe ? 'is-received' : ''}`}>{room.preview || room.topic}</span>
                {seenTime && <span className="room-preview-seen-time" aria-hidden="true">{seenTime}</span>}
              </span>
            </>}
        </span>
      </span>
      <span className="room-meta">
        {showUnreadCounts && hasUnread && <span className="room-indicators">
          {room.unread > 0 ? <span className="unread-count" role="img" aria-label={t('workspace.timeline.newMessage', { count: room.unread })}>{room.unread > 99 ? '99+' : room.unread}</span> : <span className="unread-dot" role="img" aria-label={t('roomRow.unread')} />}
        </span>}
        {activityAt > 0 && <time>{formatTimeOrDate(activityAt, use24Hour)}</time>}
      </span>
    </button>
  )
})

export function reportRoomListVisibleRange(startIndex: number, endIndex: number) {
  void Promise.resolve(AppService.UpdateVisibleRange('main', startIndex, endIndex)).catch(() => undefined)
}

export function VirtualRoomList({ listRef, rooms, lowSpec, diskCache = false, selectedRoomIndex, rowHeight, listCount, rangeKey, onVisibleRange, renderRoom, emptyContent }: {
  listRef: { current: HTMLElement | null }
  rooms: Room[]
  lowSpec: boolean
  diskCache?: boolean
  selectedRoomIndex: number
  rowHeight: number
  listCount: number
  rangeKey: string
  onVisibleRange: (startIndex: number, endIndex: number) => void
  renderRoom: (room: Room, index: number) => ReactNode
  emptyContent: ReactNode
}) {
  const { t } = useTranslation()
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)
  const pendingScrollTop = useRef(0)
  const scrollFrame = useRef(0)
  const lastScrolledSelectionRef = useRef('')
  const virtualizationThreshold = diskCache
    ? DISK_CACHE_ROOM_LIST_VIRTUALIZATION_THRESHOLD
    : lowSpec
      ? LOW_SPEC_ROOM_LIST_VIRTUALIZATION_THRESHOLD
      : ROOM_LIST_VIRTUALIZATION_THRESHOLD
  const virtualized = rooms.length > virtualizationThreshold
  const overscan = diskCache ? 2 : lowSpec ? 3 : 8
  const first = Math.min(rooms.length, Math.max(0, Math.floor(scrollTop / rowHeight) - overscan))
  const visibleEnd = Math.min(rooms.length, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan)
  const knownListCount = Math.max(rooms.length, listCount)
  const requestedEnd = visibleEnd >= rooms.length && rooms.length < knownListCount
    ? Math.min(knownListCount, rooms.length + ROOM_LIST_RANGE_PREFETCH)
    : visibleEnd
  const rangeEnd = Math.min(requestedEnd, first + ROOM_LIST_MAX_SYNC_RANGE)

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const updateSize = () => {
      setViewportHeight(list.clientHeight || 600)
      pendingScrollTop.current = list.scrollTop
      setScrollTop(list.scrollTop)
    }
    updateSize()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize)
      return () => window.removeEventListener('resize', updateSize)
    }
    const observer = new ResizeObserver(updateSize)
    observer.observe(list)
    return () => observer.disconnect()
  }, [listRef])

  useEffect(() => () => {
    if (scrollFrame.current) window.cancelAnimationFrame(scrollFrame.current)
  }, [])

  useEffect(() => {
    if (rangeEnd <= first) return
    onVisibleRange(first, rangeEnd)
  }, [first, onVisibleRange, rangeEnd, rangeKey])

  const selectedRoomKey = selectedRoomIndex >= 0 && rooms[selectedRoomIndex]
    ? `${rooms[selectedRoomIndex].accountId}:${rooms[selectedRoomIndex].id}`
    : ''

  useEffect(() => {
    const list = listRef.current
    if (!virtualized || !list || selectedRoomIndex < 0 || !selectedRoomKey) {
      lastScrolledSelectionRef.current = selectedRoomKey
      return
    }
    if (lastScrolledSelectionRef.current === selectedRoomKey) return
    lastScrolledSelectionRef.current = selectedRoomKey
    const top = selectedRoomIndex * rowHeight
    if (top < list.scrollTop || top + rowHeight > list.scrollTop + viewportHeight) {
      list.scrollTop = top
      pendingScrollTop.current = top
      setScrollTop(top)
    }
  }, [listRef, rowHeight, selectedRoomIndex, selectedRoomKey, virtualized, viewportHeight])

  function handleScroll(event: React.UIEvent<HTMLElement>) {
    pendingScrollTop.current = event.currentTarget.scrollTop
    if (scrollFrame.current) return
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = 0
      setScrollTop(pendingScrollTop.current)
    })
  }

  let content: ReactNode
  if (rooms.length === 0) {
    content = emptyContent
  } else if (!virtualized) {
    content = rooms.map((room, index) => renderRoom(room, index))
  } else {
    content = (
      <div className="room-list-virtual-content" style={{ height: rooms.length * rowHeight }}>
        {rooms.slice(first, visibleEnd).map((room, offset) => {
          const index = first + offset
          return <div className="room-list-virtual-row" key={`${room.accountId}:${room.id}`} style={{ top: index * rowHeight }}>{renderRoom(room, index)}</div>
        })}
      </div>
    )
  }

  return (
    <nav
      ref={(element) => { listRef.current = element }}
      className={`room-list ${virtualized ? 'is-virtualized' : ''}`}
      aria-label={t('roomRow.roomsLabel')}
      onScroll={handleScroll}
      style={virtualized ? { '--room-row-height': `${rowHeight}px` } as React.CSSProperties : undefined}
    >
      {content}
    </nav>
  )
}
