import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message, Room } from '../bindings/mychat/desktop/models.js'

const mockedState = vi.hoisted(() => ({
  timeline: { current: null as unknown },
  searchOpen: false,
  contextMenu: null as null | { message: Message; x: number; y: number },
}))

vi.mock('./AppDomainContexts', () => ({
  useTimeline: () => mockedState.timeline.current,
}))

vi.mock('./uiOverlayStore', () => ({
  useSearchOpen: () => mockedState.searchOpen,
  useMessageContextMenu: () => mockedState.contextMenu,
}))

vi.mock('./MessageSearchPanel', () => ({
  MessageSearchPanel: () => <section aria-label="targeted message search" />,
}))

vi.mock('./MediaViewerDialog', () => ({
  MediaViewerDialog: ({ onClose }: { onClose: () => void }) => <div role="dialog" aria-label="targeted media viewer"><button type="button" onClick={onClose}>Close media</button></div>,
}))

vi.mock('./appShared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./appShared')>()
  return {
    ...actual,
    TimelineMessageList: ({ messages, onOpenMediaViewer }: { messages: Message[]; onOpenMediaViewer?: (message: Message) => void }) => (
      <div className="targeted-message-list">
        {messages.map((message) => <button key={message.id} type="button" data-event-id={message.id} onClick={() => onOpenMediaViewer?.(message)}>{message.body}</button>)}
      </div>
    ),
  }
})

import { ConversationMessages } from './ConversationMessages'

const room: Room = {
  id: '!targeted:example.org', name: 'Targeted room', topic: '', avatar: '', preview: '', lastSeen: 0,
  direct: true, pinned: false, favorite: false, muted: false, unread: 0, markedUnread: false, mentions: 0,
  unanswered: false, needsReply: false, lastEventId: '$one', lastEventSender: '@other:example.org',
  lastEventAt: 1, lastEventSeenAt: 0, accountId: 'primary', bridge: '',
}

const message: Message = {
  id: '$one', transactionId: '', sender: '@other:example.org', senderName: 'Other', avatar: '', body: 'Targeted image',
  formattedBody: '', replyToEventId: '', replyToSender: '', replyToPreview: '', threadRootId: '', timestamp: 1,
  seenAt: 0, timelineCursor: 1, sending: false, sendError: '', own: false, reactions: {}, reacted: {}, mediaUri: 'mxc://example.org/image',
  mediaType: 'm.image', mediaMime: 'image/png', mediaSize: 100, mediaWidth: 1, mediaHeight: 1, mediaDurationMs: 0,
  encrypted: false, decryptionError: '', edited: false, editHistory: [], redacted: false,
}

function makeTimeline() {
  return {
    activeAccountID: 'primary', activeUnreadMarker: null, appZoom: 100, autoPlayNextMessageId: null,
    cancelChatExport: vi.fn(async () => undefined), chatExportForSelectedRoom: null, chatTranslation: null,
    clearUndoToast: vi.fn(), closeMessageSearch: vi.fn(), dismissChatExport: vi.fn(), editTarget: null, error: '',
    focusTimelineMessage: vi.fn(), handleTimelineKeyDown: vi.fn(), hasOlder: false, hasOlderRef: { current: false },
    isNearBottom: vi.fn(() => false), isNearTop: vi.fn(() => false), loadOlderMessages: vi.fn(async () => undefined),
    loadingHistory: false, loadingOlder: false, loadingOlderRef: { current: false }, messageContextMenuItems: vi.fn(() => []),
    messageSearchStore: {}, messages: [] as Message[], observeUnreadDivider: vi.fn(), openSearchResult: vi.fn(),
    pinnedScrollTopRef: { current: null }, preferences: {}, reactingMessageID: '', revealChatExport: vi.fn(), rooms: [room],
    roomsByID: new Map([[room.id, room]]), selectedRoom: room, selectedRoomID: room.id,
    setChatTranslation: vi.fn((update: unknown) => {
      if (typeof update === 'function') (update as (current: unknown) => unknown)(null)
    }),
    setError: vi.fn(), setMessageContextMenu: vi.fn(), setUnreadMarker: vi.fn(),
    snapshot: { profile: { userId: '@me:example.org' } }, stickToBottomRef: { current: true }, systemPrefersDark: false,
    themePreference: 'system', threadSummaries: new Map(), timelineListRef: { current: null },
    timelineMessageActionsRef: { current: {} }, timelineMessages: [] as Message[], timelineRef: { current: null }, typingStatus: '',
    uiOverlayStore: {}, undoAnswered: vi.fn(async () => undefined), undoRoomID: '', unreadMarkerID: '', visibleMessages: [] as Message[],
  }
}

beforeEach(() => {
  mockedState.timeline.current = makeTimeline()
  mockedState.searchOpen = false
  mockedState.contextMenu = null
})

afterEach(cleanup)

describe('ConversationMessages targeted coverage', () => {
  it('covers loading, empty, hidden-message, and error states', () => {
    const state = mockedState.timeline.current as ReturnType<typeof makeTimeline>
    state.loadingHistory = true
    const view = render(<ConversationMessages key="loading" />)
    expect(screen.getByText('Loading messages')).toBeTruthy()

    state.loadingHistory = false
    view.rerender(<ConversationMessages key="empty" />)
    expect(screen.getByText('No messages yet')).toBeTruthy()

    state.messages = [message]
    state.visibleMessages = []
    view.rerender(<ConversationMessages key="hidden" />)
    expect(screen.getByText('Deleted messages are hidden')).toBeTruthy()

    state.error = 'Targeted timeline error'
    view.rerender(<ConversationMessages key="error" />)
    expect(screen.getByText('Targeted timeline error')).toBeTruthy()
  })

  it('renders and drives export, undo, and typing notices', () => {
    const state = mockedState.timeline.current as ReturnType<typeof makeTimeline>
    state.chatExportForSelectedRoom = { phase: 'running' } as never
    state.undoRoomID = room.id
    state.typingStatus = 'Other is typing'
    render(<ConversationMessages />)
    expect(screen.getByRole('button', { name: 'Cancel export' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }))
    expect(state.cancelChatExport).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(state.undoAnswered).toHaveBeenCalled()
    expect(screen.getByText('Other is typing')).toBeTruthy()
  })

  it('renders message search and opens and closes media from the loaded list', () => {
    mockedState.searchOpen = true
    const state = mockedState.timeline.current as ReturnType<typeof makeTimeline>
    state.visibleMessages = [message]
    state.timelineMessages = [message]
    state.messages = [message]
    render(<ConversationMessages />)
    expect(screen.getByRole('region', { name: 'targeted message search' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Targeted image' }))
    const viewer = screen.getByRole('dialog', { name: 'targeted media viewer' })
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close media' }))
    expect(screen.queryByRole('dialog', { name: 'targeted media viewer' })).toBeNull()
  })

  it('shows a jump-to-latest control after scrolling away from the bottom', () => {
    const state = mockedState.timeline.current as ReturnType<typeof makeTimeline>
    state.visibleMessages = [message]
    state.timelineMessages = [message]
    state.messages = [message]
    render(<ConversationMessages />)
    const timeline = screen.getByRole('region', { name: 'Message timeline' })
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 500 })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 100 })
    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    const jump = screen.getByRole('button', { name: 'Jump to latest messages' })
    fireEvent.click(jump)
    expect(state.stickToBottomRef.current).toBe(true)
    expect(screen.queryByRole('button', { name: 'Jump to latest messages' })).toBeNull()
  })

  it('shows a jump-to-latest control when opened scrolled up and scrollHeight expands on a later resize', async () => {
    const callbacks: ResizeObserverCallback[] = []
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) { callbacks.push(callback) }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    try {
      const state = mockedState.timeline.current as ReturnType<typeof makeTimeline>
      state.stickToBottomRef.current = false
      state.visibleMessages = [message]
      state.timelineMessages = [message]
      state.messages = [message]
      render(<ConversationMessages />)
      const timeline = screen.getByRole('region', { name: 'Message timeline' })
      Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 100 })
      Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 100 })
      timeline.scrollTop = 0
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      })
      expect(screen.queryByRole('button', { name: 'Jump to latest messages' })).toBeNull()
      Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 900 })
      act(() => {
        for (const callback of callbacks) callback([], {} as ResizeObserver)
      })
      expect(screen.getByRole('button', { name: 'Jump to latest messages' })).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
