import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { AUTO_DRAFT_SETTLE_MS } from '../../autoSuggestedReplies'
import { ROOM_DRAFTS_STORAGE_KEY } from '../../roomDrafts'
import { harness, message, room, secondRoom, suggestedReplyFixture, snapshot } from '../../appTestSetup'

vi.mock('@wailsio/runtime', async () => {
  const { clipboardSetText, harness } = await import('../../appTestSetup')
  return {
    Clipboard: { SetText: clipboardSetText },
    Events: {
      On: vi.fn((name: string, handler: (event: { data: unknown }) => void) => {
        harness.eventHandlers.set(name, handler)
        return () => harness.eventHandlers.delete(name)
      }),
    },
  }
})

vi.mock('emoji-picker-react', () => ({
  default: ({ onEmojiClick }: { onEmojiClick: (emojiData: { emoji: string }) => void }) => (
    <button type="button" aria-label="grinning face" onClick={() => onEmojiClick({ emoji: '😀' })}>😀</button>
  ),
}))

vi.mock('../../../bindings/mychat/desktop', async () => {
  const { harness } = await import('../../appTestSetup')
  return {
    AppService: harness.service,
    LanguageTutorService: harness.tutorService,
  }
})

vi.mock('../../MarkdownMessage', async () => {
  const { harness } = await import('../../appTestSetup')
  return {
    default: ({ body, className = 'message-body' }: { body: string; className?: string }) => {
      harness.markdownRenderCount++
      return <div className={className}>{body}</div>
    },
  }
})

afterEach(() => {
  window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
})

describe('batch suggested replies for unanswered chats', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    harness.markdownRenderCount = 0
    harness.eventHandlers.clear()
    harness.service.Snapshot.mockResolvedValue(snapshot)
    harness.service.RoomMembers.mockResolvedValue([])
    harness.service.SearchMessages.mockResolvedValue({ results: [], nextBatch: '' })
    harness.service.ScheduledJobs.mockResolvedValue([])
    harness.service.SetActiveRoom.mockResolvedValue(undefined)
    harness.service.SetRoomUnanswered.mockResolvedValue(undefined)
    harness.service.SetTyping.mockResolvedValue(undefined)
    harness.service.MarkRead.mockResolvedValue(undefined)
    harness.service.SetBooleanPreference.mockResolvedValue(undefined)
    harness.service.SetStringPreference.mockResolvedValue(undefined)
    harness.service.SendMessage.mockResolvedValue(undefined)
    harness.service.SendReply.mockResolvedValue(undefined)
    harness.service.NativeNotificationsSupported.mockResolvedValue(false)
    harness.service.NotificationPermission.mockResolvedValue('default')
    harness.service.RequestNotificationPermission.mockResolvedValue('granted')
    harness.service.SendNotification.mockResolvedValue(false)
    harness.service.AIComplete.mockResolvedValue('')
    harness.service.AIGenerateReplyDraft.mockReset()
    harness.service.AIGenerateReplyDraft.mockResolvedValue('')
    harness.service.AISuggestReplies.mockReset()
    harness.service.AISuggestReplies.mockResolvedValue({ suggestions: suggestedReplyFixture })
    harness.service.ListLocalAIChats.mockResolvedValue([])
    harness.service.ListLocalAIChatFolders.mockResolvedValue([])
    harness.service.LoadLocalAIChatMessages.mockResolvedValue([])
    harness.service.TestAIEndpoint.mockResolvedValue(undefined)
    harness.service.ChooseDownloadFolder.mockResolvedValue('')
    harness.service.ExportRoomChat.mockResolvedValue({ path: '', messages: 0 })
    harness.service.CancelChatExport.mockResolvedValue(false)
    harness.service.History.mockResolvedValue({ messages: [message('$latest', 'latest message', 300)], before: 0, hasMore: false })
  })

  it('drafts ten suggestions for each unanswered chat and opens the picker with them', async () => {
    const user = userEvent.setup()
    const firstUnanswered = { ...room, unanswered: true, needsReply: false }
    const secondUnanswered = { ...secondRoom, unanswered: true, needsReply: false }
    harness.service.Snapshot.mockResolvedValue({
      ...snapshot,
      rooms: [firstUnanswered, secondUnanswered],
      preferences: { 'ai.endpoint': 'http://localhost:8080' },
    })
    render(<App />)

    expect(await screen.findByText('latest message')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
    await user.click(screen.getByRole('button', { name: 'Generate AI suggested replies' }))

    await waitFor(() => expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(2))
    expect(harness.service.AISuggestReplies.mock.calls.map(([roomID]) => roomID).sort()).toEqual([firstUnanswered.id, secondUnanswered.id].sort())

    // The initially open room's picker opens automatically with the stored options.
    const picker = await screen.findByRole('group', { name: 'Suggested replies' })
    expect(within(picker).getByRole('button', { name: /Sounds good!/ })).toBeTruthy()
    expect(within(picker).getAllByRole('button', { name: /./ }).filter((button) => button.classList.contains('suggested-reply-option'))).toHaveLength(10)
    expect(harness.service.SendMessage).not.toHaveBeenCalled()

    // Choosing an option fills the composer, closes the picker, and discards that room's stored set.
    const composer = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    await user.click(within(picker).getByRole('button', { name: /Sounds good!/ }))
    await waitFor(() => expect(composer.value).toBe('Sounds good!'))
    expect(screen.queryByRole('group', { name: 'Suggested replies' })).toBeNull()

    // Opening the second chat shows its stored set.
    await user.click(screen.getByRole('button', { name: /Second room/ }))
    const secondPicker = await screen.findByRole('group', { name: 'Suggested replies' })
    expect(within(secondPicker).getByRole('button', { name: /Maybe later\?/ })).toBeTruthy()
    await user.click(within(secondPicker).getByRole('button', { name: /Maybe later\?/ }))
    await waitFor(() => expect(composer.value).toBe('Maybe later?'))

    // Reopening the first chat does not reopen a discarded set; its chosen draft stays saved.
    await user.click(screen.getByRole('button', { name: /Test room/ }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Suggested replies' })).toBeNull())
    expect(composer.value).toBe('Sounds good!')
  })

  it('shows the batch control only with the Unanswered filter', async () => {
    const user = userEvent.setup()
    harness.service.Snapshot.mockResolvedValue({
      ...snapshot,
      rooms: [{ ...room, unanswered: true, needsReply: true }],
      preferences: { 'ai.endpoint': 'http://localhost:8080' },
    })
    render(<App />)

    expect(await screen.findByText('latest message')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Generate AI suggested replies' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Needs reply' }))
    expect(screen.queryByRole('button', { name: 'Generate AI suggested replies' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Needs reply' }))
    await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
    expect(screen.getByRole('button', { name: 'Generate AI suggested replies' })).toBeTruthy()
  })

  it('cancels a running suggestion batch without applying a late result', async () => {
    const user = userEvent.setup()
    harness.service.Snapshot.mockResolvedValue({
      ...snapshot,
      rooms: [{ ...room, unanswered: true, needsReply: false }],
      preferences: { 'ai.endpoint': 'http://localhost:8080' },
    })
    let resolveSuggestions: (value: { suggestions: typeof suggestedReplyFixture }) => void = () => { }
    harness.service.AISuggestReplies.mockReturnValue(new Promise((resolve) => { resolveSuggestions = resolve }))
    render(<App />)

    expect(await screen.findByText('latest message')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
    await user.click(screen.getByRole('button', { name: 'Generate AI suggested replies' }))
    await waitFor(() => expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: 'Cancel AI suggested replies generation' }))
    expect(harness.service.AICancel).toHaveBeenCalledWith(harness.service.AISuggestReplies.mock.calls[0][1])
    resolveSuggestions({ suggestions: suggestedReplyFixture })

    expect(screen.queryByRole('group', { name: 'Suggested replies' })).toBeNull()
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('')
    expect(harness.service.SendMessage).not.toHaveBeenCalled()
  })

  it('skips archived chats and explains when nothing is unanswered', async () => {
    const user = userEvent.setup()
    harness.service.Snapshot.mockResolvedValue({
      ...snapshot,
      rooms: [{ ...room, unanswered: false, needsReply: false }],
      preferences: { 'ai.endpoint': 'http://localhost:8080' },
    })
    render(<App />)

    expect(await screen.findByText('latest message')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
    await user.click(screen.getByRole('button', { name: 'Generate AI suggested replies' }))

    expect(await screen.findByText('No unanswered chats')).toBeTruthy()
    expect(harness.service.AISuggestReplies).not.toHaveBeenCalled()
  })

  it('does not regenerate for chats that already have suggestions', async () => {
    const user = userEvent.setup()
    harness.service.Snapshot.mockResolvedValue({
      ...snapshot,
      rooms: [{ ...room, unanswered: true, needsReply: false }],
      preferences: { 'ai.endpoint': 'http://localhost:8080' },
    })
    render(<App />)

    expect(await screen.findByText('latest message')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
    await user.click(screen.getByRole('button', { name: 'Generate AI suggested replies' }))
    await waitFor(() => expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole('button', { name: 'Generate AI suggested replies' }))
    expect(await screen.findByText('All chats have suggestions')).toBeTruthy()
    expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1)
  })

  function emitArrival(body: string) {
    act(() => {
      harness.eventHandlers.get('matrix:batch_update')?.({
        data: {
          new_messages: [{ roomId: secondRoom.id, message: message('$arrival', body, Date.now()) }],
          read_receipts: [],
          typing_updates: [],
          room_deltas: [],
        },
      })
    })
  }

  it('drafts replies when a message arrives in an unanswered chat, before the chat is opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      harness.service.Snapshot.mockResolvedValue({
        ...snapshot,
        rooms: [room, { ...secondRoom, unanswered: true, needsReply: true }],
        preferences: { 'ai.endpoint': 'http://localhost:8080' },
      })
      render(<App />)

      expect(await screen.findByText('latest message')).toBeTruthy()
      emitArrival('are you free today?')
      await act(async () => { vi.advanceTimersByTime(AUTO_DRAFT_SETTLE_MS) })

      await waitFor(() => expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1))
      expect(harness.service.AISuggestReplies.mock.calls[0][0]).toBe(secondRoom.id)

      await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
      await user.click(screen.getByRole('button', { name: /Second room/ }))
      const picker = await screen.findByRole('group', { name: 'Suggested replies' })
      expect(within(picker).getByRole('button', { name: /Sounds good!/ })).toBeTruthy()
      expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits ten minutes after the first arrival, without showing a picker in the open chat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      harness.service.Snapshot.mockResolvedValue({
        ...snapshot,
        rooms: [room, { ...secondRoom, unanswered: true, needsReply: true }],
        preferences: { 'ai.endpoint': 'http://localhost:8080' },
      })
      render(<App />)

      expect(await screen.findByText('latest message')).toBeTruthy()
      await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
      await user.click(screen.getByRole('button', { name: /Second room/ }))

      emitArrival('are you free today?')
      expect(screen.queryByRole('group', { name: 'Suggested replies' })).toBeNull()
      await act(async () => { vi.advanceTimersByTime(AUTO_DRAFT_SETTLE_MS / 2) })
      emitArrival('and tomorrow?')
      await act(async () => { vi.advanceTimersByTime(AUTO_DRAFT_SETTLE_MS / 2) })
      expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('group', { name: 'Suggested replies' })).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips chats still waiting for their automatic draft, which drafts them when the wait ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      harness.service.Snapshot.mockResolvedValue({
        ...snapshot,
        rooms: [room, { ...secondRoom, unanswered: true, needsReply: true }],
        preferences: { 'ai.endpoint': 'http://localhost:8080' },
      })
      render(<App />)

      expect(await screen.findByText('latest message')).toBeTruthy()
      await user.click(screen.getByRole('button', { name: 'Unanswered rooms' }))
      emitArrival('are you free today?')
      await user.click(screen.getByRole('button', { name: 'Generate AI suggested replies' }))

      expect(await screen.findByText('1 chat is waiting for automatic drafts')).toBeTruthy()
      expect(harness.service.AISuggestReplies).not.toHaveBeenCalled()

      await act(async () => { vi.advanceTimersByTime(AUTO_DRAFT_SETTLE_MS) })
      await waitFor(() => expect(harness.service.AISuggestReplies).toHaveBeenCalledTimes(1))
      expect(harness.service.AISuggestReplies.mock.calls[0][0]).toBe(secondRoom.id)
    } finally {
      vi.useRealTimers()
    }
  })
})