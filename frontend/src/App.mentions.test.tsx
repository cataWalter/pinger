import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { ROOM_DRAFTS_STORAGE_KEY } from './roomDrafts'
import { harness, message, openMessageMenu, snapshot } from './appTestSetup'

vi.mock('@wailsio/runtime', async () => {
  const { clipboardSetText, harness } = await import('./appTestSetup')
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

vi.mock('../bindings/mychat/desktop', async () => {
  const { harness } = await import('./appTestSetup')
  return {
    AppService: harness.service,
    LanguageTutorService: harness.tutorService,
  }
})

vi.mock('./MarkdownMessage', async () => {
  const { harness } = await import('./appTestSetup')
  return {
    default: ({ body, className = 'message-body' }: { body: string; className?: string }) => {
      harness.markdownRenderCount++
      return <div className={className}>{body}</div>
    },
  }
})

const baseRoom = snapshot.rooms![0]

const groupSnapshot = {
  ...snapshot,
  rooms: [
    { ...baseRoom, id: '!group:example.org', name: 'Engineering', direct: false },
    { ...baseRoom, id: '!dm:example.org', name: 'Direct Chat', direct: true },
  ],
}

const roomMembers = [
  { id: '@me:example.org', displayName: 'Me', avatar: '' },
  { id: '@alice:example.org', displayName: 'Alice Smith', avatar: '' },
  { id: '@bob:example.org', displayName: 'Bob', avatar: '' },
]

function typeAtEnd(input: HTMLTextAreaElement, value: string) {
  fireEvent.change(input, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
}

describe('chat mentions workflow', () => {
  beforeEach(() => {
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
    harness.eventHandlers.clear()
    harness.service.Snapshot.mockResolvedValue(groupSnapshot)
    harness.service.History.mockResolvedValue({ messages: [message('$m1', 'Hello team', 200)], before: 0, hasMore: false })
    harness.service.RoomMembers.mockResolvedValue(roomMembers)
    harness.service.SetActiveRoom.mockResolvedValue(undefined)
    harness.service.SetRoomUnanswered.mockResolvedValue(undefined)
    harness.service.SetTyping.mockResolvedValue(undefined)
    harness.service.MarkRead.mockResolvedValue(undefined)
    harness.service.SetBooleanPreference.mockResolvedValue(undefined)
    harness.service.SetStringPreference.mockResolvedValue(undefined)
    harness.service.SendMessage.mockResolvedValue(undefined)
    harness.service.SendMessageWithMentions.mockResolvedValue(undefined)
    harness.service.SendReply.mockResolvedValue(undefined)
    harness.service.SendReplyWithMentions.mockResolvedValue(undefined)
    harness.service.EditMessage.mockResolvedValue(undefined)
    harness.service.EditMessageWithMentions.mockResolvedValue(undefined)
    harness.service.NativeNotificationsSupported.mockResolvedValue(false)
    harness.service.NotificationPermission.mockResolvedValue('default')
    harness.service.SendNotification.mockResolvedValue(false)
    harness.service.ListLocalAIChats.mockResolvedValue([])
    harness.service.ListLocalAIChatFolders.mockResolvedValue([])
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
  })

  it('autocompletes mentions with keyboard, sends markdown pills, and renders an optimistic pill', async () => {
    const { container } = render(<App />)
    expect(await screen.findByText('Hello team')).toBeTruthy()
    await waitFor(() => expect(harness.service.RoomMembers).toHaveBeenCalledWith('!group:example.org'))

    const input = container.querySelector<HTMLTextAreaElement>('form.composer textarea')!
    typeAtEnd(input, 'Hey @')

    const listbox = await screen.findByRole('listbox', { name: 'Mention someone' })
    expect(listbox.id).toBe('mention-suggestions')
    expect(input.getAttribute('aria-controls')).toBe('mention-suggestions')
    expect(input.getAttribute('aria-activedescendant')).toBe('mention-option-0')

    // ArrowDown moves selection from Alice Smith (index 0) to Bob (index 1); Enter inserts @Bob.
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe('mention-option-1'))
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(input.value).toBe('Hey @Bob '))
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()

    typeAtEnd(input, 'Hey @Bob please check')
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(harness.service.SendMessageWithMentions).toHaveBeenCalledWith(
      '!group:example.org',
      'Hey [@Bob](https://matrix.to/#/@bob:example.org) please check',
      ['@bob:example.org'],
    ))
    // Optimistic message immediately renders a clickable matrix pill.
    const pill = container.querySelector<HTMLAnchorElement>('.timeline a.matrix-pill')
    expect(pill?.textContent).toBe('@Bob')
    expect(pill?.getAttribute('href')).toBe('https://matrix.to/#/@bob:example.org')
  })

  it('sends replies with mentions via SendReplyWithMentions', async () => {
    const { container } = render(<App />)
    expect(await screen.findByText('Hello team')).toBeTruthy()
    await waitFor(() => expect(harness.service.RoomMembers).toHaveBeenCalledWith('!group:example.org'))

    openMessageMenu(container, '$m1')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reply to Alice' }))

    const input = container.querySelector<HTMLTextAreaElement>('form.composer textarea')!
    typeAtEnd(input, 'Looping in @ali')
    const option = await screen.findByRole('option', { name: /Alice Smith/ })
    fireEvent.click(option)
    await waitFor(() => expect(input.value).toBe('Looping in @Alice Smith '))

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(harness.service.SendReplyWithMentions).toHaveBeenCalledWith(
      '!group:example.org',
      'Looping in [@Alice Smith](https://matrix.to/#/@alice:example.org)',
      '$m1',
      ['@alice:example.org'],
    ))
    expect(harness.service.SendReply).not.toHaveBeenCalled()
  })

  it('preserves existing mention bindings when editing a message and sends EditMessageWithMentions', async () => {
    const ownWithMention = {
      ...message('$mine', 'Hey @Alice Smith please check', 300),
      formattedBody: 'Hey <a href="https://matrix.to/#/@alice:example.org">@Alice Smith</a> please check',
      sender: snapshot.profile.userId,
      senderName: 'Me',
      own: true,
      mediaType: 'm.text',
    }
    harness.service.History.mockResolvedValue({ messages: [ownWithMention], before: 0, hasMore: false })

    const { container } = render(<App />)
    expect(await screen.findByText('@Alice Smith')).toBeTruthy()

    openMessageMenu(container, '$mine')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit message' }))

    const input = container.querySelector<HTMLTextAreaElement>('form.composer textarea')!
    await waitFor(() => expect(input.value).toBe('Hey @Alice Smith please check'))
    typeAtEnd(input, 'Hey @Alice Smith please check today')
    fireEvent.click(screen.getByRole('button', { name: 'Save edit' }))

    await waitFor(() => expect(harness.service.EditMessageWithMentions).toHaveBeenCalledWith(
      '!group:example.org',
      'Hey [@Alice Smith](https://matrix.to/#/@alice:example.org) please check today',
      '$mine',
      ['@alice:example.org'],
    ))
    expect(harness.service.EditMessage).not.toHaveBeenCalled()
  })

  it('preserves draft mention bindings across room switches and omits @room in direct rooms', async () => {
    const { container } = render(<App />)
    expect(await screen.findByText('Hello team')).toBeTruthy()
    await waitFor(() => expect(harness.service.RoomMembers).toHaveBeenCalledWith('!group:example.org'))

    const input = container.querySelector<HTMLTextAreaElement>('form.composer textarea')!
    typeAtEnd(input, 'Ping @roo')
    expect(await screen.findByRole('option', { name: /@room/ })).toBeTruthy()

    typeAtEnd(input, 'Ping @ali')
    fireEvent.click(await screen.findByRole('option', { name: /Alice Smith/ }))
    await waitFor(() => expect(input.value).toBe('Ping @Alice Smith '))

    // Switch to direct room: @room should not appear.
    fireEvent.click(screen.getByRole('button', { name: /Direct Chat/ }))
    await waitFor(() => expect(harness.service.RoomMembers).toHaveBeenCalledWith('!dm:example.org'))
    typeAtEnd(input, '@roo')
    expect(screen.queryByRole('option', { name: /@room/ })).toBeNull()

    // Switch back to group room: saved draft + Alice mention binding are restored and sent properly.
    fireEvent.click(screen.getByRole('button', { name: /Engineering/ }))
    await waitFor(() => expect(input.value).toBe('Ping @Alice Smith '))
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(harness.service.SendMessageWithMentions).toHaveBeenCalledWith(
      '!group:example.org',
      'Ping [@Alice Smith](https://matrix.to/#/@alice:example.org)',
      ['@alice:example.org'],
    ))
  })

  it('shows loading state while members fetch and retries loading on @ after a failure', async () => {
    let resolveRetry!: (value: typeof roomMembers) => void
    harness.service.RoomMembers
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve }))

    const { container } = render(<App />)
    expect(await screen.findByText('Hello team')).toBeTruthy()
    await waitFor(() => expect(harness.service.RoomMembers).toHaveBeenCalledTimes(1))

    const input = container.querySelector<HTMLTextAreaElement>('form.composer textarea')!
    typeAtEnd(input, 'Hi @')

    expect(await screen.findByText('Loading members…')).toBeTruthy()
    expect(harness.service.RoomMembers).toHaveBeenCalledTimes(2)

    resolveRetry(roomMembers)
    expect(await screen.findByRole('option', { name: /Alice Smith/ })).toBeTruthy()

    // Blur dismisses the mention popover.
    fireEvent.blur(input)
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull())
  })
})
