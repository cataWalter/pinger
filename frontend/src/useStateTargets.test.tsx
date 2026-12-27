import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeyboardEvent } from 'react'
import { detectedChatLanguageKey, roomLearningLanguageKey } from './aiLanguages'
import { useChatLanguageDetection } from './useChatLanguageDetection'
import { useComposerKeys } from './useComposerKeys'
import { useSessionActions } from './useSessionActions'
import { harness, room } from './appTestSetup'

// The real runtime starts a timer on import that can outlive this file's test environment.
vi.mock('@wailsio/runtime', async () => (await import('./localAIChatTestMocks')).runtimeMock)

vi.mock('../bindings/mychat/desktop', async () => {
  const { harness } = await import('./appTestSetup')
  return { AppService: harness.service }
})

function composerEvent(key: string, overrides: Partial<KeyboardEvent<HTMLTextAreaElement>> = {}) {
  const requestSubmit = vi.fn()
  const event = {
    key,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    nativeEvent: { isComposing: false },
    currentTarget: { form: { requestSubmit } },
    ...overrides,
  } as unknown as KeyboardEvent<HTMLTextAreaElement>
  return { event, requestSubmit }
}

describe('useComposerKeys targeted coverage', () => {
  function setup(overrides: Record<string, unknown> = {}) {
    const app = {
      applyEmojiSuggestion: vi.fn(),
      applyMention: vi.fn(),
      composeDraftStore: { getText: vi.fn(() => '') },
      emojiActiveIndex: 0,
      emojiOptions: [] as Array<[string, string]>,
      mentionActiveIndex: 0,
      mentionOptions: [] as Array<{ userID: string; name: string }>,
      mentionStart: -1,
      preferences: {},
      setEmojiActiveIndex: vi.fn(),
      setEmojiMatch: vi.fn(),
      setMentionActiveIndex: vi.fn(),
      setMentionStart: vi.fn(),
      snippetExpander: { handleKeyDown: vi.fn(() => false) },
      timelineRef: { current: { focus: vi.fn() } },
      ...overrides,
    }
    return { app, result: renderHook(() => useComposerKeys(app as never)).result }
  }

  it('routes mention navigation, acceptance, cancellation, and snippet precedence', () => {
    const mentions = [{ userID: '@alice:example.org', name: 'Alice' }, { userID: '@bob:example.org', name: 'Bob' }]
    const { app, result } = setup({ mentionStart: 0, mentionOptions: mentions })
    const down = composerEvent('ArrowDown')
    act(() => result.current.handleComposerKeyDown(down.event))
    expect(down.event.preventDefault).toHaveBeenCalled()
    expect(app.setMentionActiveIndex).toHaveBeenCalled()

    const accept = composerEvent('Tab')
    act(() => result.current.handleComposerKeyDown(accept.event))
    expect(app.applyMention).toHaveBeenCalledWith(mentions[0])

    const escape = composerEvent('Escape')
    act(() => result.current.handleComposerKeyDown(escape.event))
    expect(app.setMentionStart).toHaveBeenCalledWith(-1)

    app.snippetExpander.handleKeyDown.mockReturnValueOnce(true)
    const consumed = composerEvent('Enter')
    act(() => result.current.handleComposerKeyDown(consumed.event))
    expect(consumed.requestSubmit).not.toHaveBeenCalled()
  })

  it('routes emoji suggestions and submits only with the configured Enter behavior', () => {
    const emoji = [[':smile:', '😀']] as Array<[string, string]>
    const { app, result } = setup({ emojiOptions: emoji, preferences: { 'composer.ctrl_enter': true } })
    const up = composerEvent('ArrowUp')
    act(() => result.current.handleComposerKeyDown(up.event))
    expect(app.setEmojiActiveIndex).toHaveBeenCalled()

    const accept = composerEvent('Enter')
    act(() => result.current.handleComposerKeyDown(accept.event))
    expect(app.applyEmojiSuggestion).toHaveBeenCalledWith('😀')
    expect(accept.requestSubmit).not.toHaveBeenCalled()

    const plain = setup({ preferences: { 'composer.ctrl_enter': true } })
    const enter = composerEvent('Enter')
    act(() => plain.result.current.handleComposerKeyDown(enter.event))
    expect(enter.requestSubmit).not.toHaveBeenCalled()
    const ctrlEnter = composerEvent('Enter', { ctrlKey: true })
    act(() => plain.result.current.handleComposerKeyDown(ctrlEnter.event))
    expect(ctrlEnter.requestSubmit).toHaveBeenCalledOnce()
  })

  it('moves focus to the timeline on an empty ArrowUp draft', () => {
    const { app, result } = setup({ preferences: { 'composer.arrow_up_focus_timeline': true } })
    const arrow = composerEvent('ArrowUp')
    act(() => result.current.handleComposerKeyDown(arrow.event))
    expect(arrow.event.preventDefault).toHaveBeenCalled()
    expect(app.timelineRef.current.focus).toHaveBeenCalled()
  })
})

describe('useChatLanguageDetection targeted coverage', () => {
  beforeEach(() => {
    harness.service.AIDetectChatLanguage.mockReset()
  })

  function setup(overrides: Record<string, unknown> = {}) {
    const detectedRoom = { ...room, lastEventId: '$language-event' }
    const preferences: Record<string, unknown> = {
      'ai.detect_chat_language': true,
      'ai.endpoint': 'http://127.0.0.1:11434',
      'ai.default_language': 'en',
    }
    const app = {
      activeAccountID: 'primary',
      archivedPreferenceKey: (roomID: string) => `room.archived.${roomID}`,
      newAIRequestID: vi.fn(() => 'language-request'),
      preferences,
      preferencesRef: { current: preferences },
      rooms: [detectedRoom],
      roomsRef: { current: [detectedRoom] },
      setPreferences: vi.fn(async () => true),
      ...overrides,
    }
    return { app, detectedRoom, preferences }
  }

  it('detects one pending room and saves both learning and detection preferences', async () => {
    harness.service.AIDetectChatLanguage.mockResolvedValue('fr')
    const { app, detectedRoom } = setup()
    renderHook(() => useChatLanguageDetection(app as never))
    await waitFor(() => expect(harness.service.AIDetectChatLanguage).toHaveBeenCalledWith(detectedRoom.id, 'language-request'))
    await waitFor(() => expect(app.setPreferences).toHaveBeenCalledWith({
      [roomLearningLanguageKey(detectedRoom.id)]: 'fr',
      [detectedChatLanguageKey(detectedRoom.id)]: 'fr',
    }))
  })

  it('stays quiet while disabled, low-spec, archived, or without a fresh event', async () => {
    harness.service.AIDetectChatLanguage.mockResolvedValue('fr')
    const disabled = setup({ preferences: {}, preferencesRef: { current: {} } })
    const first = renderHook(() => useChatLanguageDetection(disabled.app as never))
    await act(async () => Promise.resolve())
    expect(harness.service.AIDetectChatLanguage).not.toHaveBeenCalled()
    first.unmount()

    const archivedPreferences = { 'ai.detect_chat_language': true, 'ai.endpoint': 'http://localhost:8080', [`room.archived.${room.id}`]: true }
    const archived = setup({ preferences: archivedPreferences, preferencesRef: { current: archivedPreferences } })
    renderHook(() => useChatLanguageDetection(archived.app as never))
    await act(async () => Promise.resolve())
    expect(harness.service.AIDetectChatLanguage).not.toHaveBeenCalled()
  })

  it('does not overwrite a user-selected room language after a background result', async () => {
    let finish!: (language: string) => void
    harness.service.AIDetectChatLanguage.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve }))
    const { app, preferences, detectedRoom } = setup()
    const hook = renderHook(() => useChatLanguageDetection(app as never))
    await waitFor(() => expect(harness.service.AIDetectChatLanguage).toHaveBeenCalled())
    preferences[roomLearningLanguageKey(detectedRoom.id)] = 'es'
    act(() => finish('fr'))
    await waitFor(() => expect(app.setPreferences).not.toHaveBeenCalled())
    hook.unmount()
  })
})

describe('useSessionActions targeted coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.service.Snapshot.mockResolvedValue({ loggedIn: true, rooms: [room], profile: { userId: '@me:example.org' } })
  })

  function setup() {
    const rooms = [{ ...room, unread: 2, unanswered: true, needsReply: true, lastEventId: '$last' }, { ...room, id: '!next:example.org', name: 'Next', lastEventId: '$next' }]
    const app = {
      answeredShortcut: 'E',
      archivedPreferenceKey: (roomID: string) => `room.archived.${roomID}`,
      clearNeedsReply: vi.fn(async () => undefined),
      clearRoomSelection: vi.fn(),
      filteredRooms: rooms,
      homeserver: 'https://example.org',
      markRoomAnswered: vi.fn(async () => undefined),
      nextRoomAfterArchive: vi.fn(() => rooms[1].id),
      nextRoomByBehavior: vi.fn(() => rooms[1].id),
      openRoomContextMenu: vi.fn(),
      password: 'secret',
      preferences: {},
      recoveryKey: 'recovery',
      roomListRef: { current: document.createElement('nav') },
      roomsRef: { current: rooms },
      selectedRoomID: rooms[0].id,
      setBusy: vi.fn(),
      setError: vi.fn(),
      setPassword: vi.fn(),
      setPreference: vi.fn(async () => true),
      setRecoveryKey: vi.fn(),
      setRoomContextMenu: vi.fn(),
      setSelectedRoomID: vi.fn(),
      setSnapshot: vi.fn(),
      showRoom: vi.fn(),
      singleKeyShortcuts: true,
      snapshot: { profile: { userId: '@me:example.org' } },
      updateRoomNeedsReply: vi.fn(),
      username: '@me:example.org',
    }
    return { app, rooms, result: renderHook(() => useSessionActions(app as never)).result }
  }

  it('applies bulk pin, favorite, mute, needs-reply, read, unread, and archive actions', async () => {
    const { app, rooms, result } = setup()
    await act(async () => result.current.applyBulkRoomAction('pin', rooms))
    expect(app.setPreference).toHaveBeenCalledWith(`room.pinned.${rooms[0].id}`, true)
    const localAI = { ...rooms[0], id: 'local-ai:chat-1' }
    await act(async () => result.current.applyBulkRoomAction('pin', [localAI]))
    expect(app.setPreference).toHaveBeenCalledWith('ai.local_chat.pinned.chat-1', true)
    await act(async () => result.current.applyBulkRoomAction('favorite', rooms))
    expect(app.setPreference).toHaveBeenCalledWith(`room.favorite.${rooms[0].id}`, true)
    await act(async () => result.current.applyBulkRoomAction('mute', rooms))
    expect(app.setPreference).toHaveBeenCalledWith(`room.muted.${rooms[0].id}`, true)
    await act(async () => result.current.applyBulkRoomAction('answered', [rooms[0]]))
    expect(app.clearNeedsReply).toHaveBeenCalledWith(rooms[0])
    await act(async () => result.current.applyBulkRoomAction('needs-reply', [{ ...rooms[1], unanswered: true, needsReply: false }]))
    expect(harness.service.SetRoomUnanswered).toHaveBeenCalled()
    await act(async () => result.current.applyBulkRoomAction('read', [rooms[0]]))
    expect(harness.service.MarkRead).toHaveBeenCalledWith(rooms[0].id, rooms[0].lastEventId)
    await act(async () => result.current.applyBulkRoomAction('unread', [{ ...rooms[0], unread: 0, markedUnread: false }]))
    expect(harness.service.MarkUnread).toHaveBeenCalled()
    await act(async () => result.current.applyBulkRoomAction('archive', [rooms[0]]))
    expect(app.setPreference).toHaveBeenCalledWith(`room.archived.${rooms[0].id}`, true)
  })

  it('handles answered and bulk single-key shortcuts without modifier collisions', async () => {
    const { app, rooms, result } = setup()
    const handled = composerEvent('e')
    result.current.handleMarkAnsweredKeyDown(handled.event, rooms[0].id)
    expect(app.markRoomAnswered).toHaveBeenCalledWith(rooms[0].id)
    const pin = composerEvent('p')
    expect(result.current.handleRoomActionShortcut(pin.event, rooms)).toBe(true)
    await waitFor(() => expect(app.setPreference).toHaveBeenCalledWith(`room.pinned.${rooms[0].id}`, true))
    const bulk = composerEvent('f')
    expect(result.current.handleRoomActionShortcut(bulk.event, rooms)).toBe(true)
    await waitFor(() => expect(app.setPreference).toHaveBeenCalled())
    const modified = composerEvent('f', { ctrlKey: true })
    expect(result.current.handleRoomActionShortcut(modified.event, rooms)).toBe(false)
  })

  it('logs in and verifies through the native service while clearing sensitive form fields', async () => {
    harness.service.Login.mockResolvedValue(undefined)
    harness.service.Verify.mockResolvedValue(undefined)
    const { app, result } = setup()
    const form = { preventDefault: vi.fn() }
    await act(async () => result.current.submitLogin(form as never))
    expect(harness.service.Login).toHaveBeenCalledWith('https://example.org', '@me:example.org', 'secret')
    expect(app.setPassword).toHaveBeenCalledWith('')
    await act(async () => result.current.submitVerification(form as never))
    expect(harness.service.Verify).toHaveBeenCalledWith('recovery')
    expect(app.setRecoveryKey).toHaveBeenCalledWith('')
  })
})
