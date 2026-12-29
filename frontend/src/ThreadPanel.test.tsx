import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../bindings/mychat/desktop/models.js'
import { ThreadPanel } from './ThreadPanel'
import { mainTimelineMessages, summarizeThreads } from './threads'

const service = vi.hoisted(() => ({
  ThreadMessages: vi.fn(),
  SendThreadReply: vi.fn(),
  SendThreadReplyWithMentions: vi.fn(),
  React: vi.fn(),
  RemoveReaction: vi.fn(),
  EditMessage: vi.fn(),
  RedactMessage: vi.fn(),
  SetBooleanPreference: vi.fn(),
}))

vi.mock('../bindings/mychat/desktop', () => ({ AppService: service }))

function message(id: string, body: string, timestamp: number, threadRootId = ''): Message {
  return {
    id, transactionId: '', sender: '@alice:example.org', senderName: 'Alice', avatar: '', body, formattedBody: '',
    replyToEventId: '', replyToSender: '', replyToPreview: '', threadRootId, timestamp, seenAt: 0, timelineCursor: timestamp,
    sending: false, sendError: '', own: false, reactions: {}, reacted: {}, mediaUri: '', mediaType: '', mediaMime: '',
    mediaSize: 0, mediaWidth: 0, mediaHeight: 0, mediaDurationMs: 0, encrypted: false, decryptionError: '', edited: false,
    editHistory: [], redacted: false,
  }
}

const root = message('$root', 'Plan for Friday?', 1)
const firstReply = message('$first', 'Pizza works', 2, '$root')
const secondReply = { ...message('$second', 'Count me in', 3, '$root'), sender: '@bob:example.org', senderName: 'Bob' }

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('thread helpers', () => {
  it('summarizes replies per root with the latest reply', () => {
    const summaries = summarizeThreads([root, firstReply, secondReply])
    expect(summaries.get('$root')).toEqual({ count: 2, latest: secondReply })
    expect(summaries.size).toBe(1)
  })

  it('moves replies under a loaded root and keeps orphan replies visible', () => {
    const orphan = message('$orphan', 'Late answer', 4, '$old-root')
    expect(mainTimelineMessages([root, firstReply, orphan])).toEqual([root, orphan])
    const plain = [root, orphan]
    expect(mainTimelineMessages(plain)).toBe(plain)
  })
})

describe('ThreadPanel', () => {
  function renderPanel(onClose = vi.fn()) {
    render(<ThreadPanel roomID="!room:example.org" rootID="$root" rootMessage={root} revision={0} currentUserID="@me:example.org" preferences={{}} onClose={onClose} />)
    return onClose
  }

  it('shows the root and replies, and focuses the composer', async () => {
    service.ThreadMessages.mockResolvedValueOnce([root, firstReply, secondReply])
    renderPanel()

    expect(await screen.findByRole('heading', { name: '2 replies' })).toBeTruthy()
    expect(await screen.findByText('Count me in')).toBeTruthy()
    expect(screen.getByText('Plan for Friday?')).toBeTruthy()
    expect(service.ThreadMessages).toHaveBeenCalledWith('!room:example.org', '$root')
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Reply in thread' }))
  })

  it('sends with Enter, keeps Shift+Enter as a new line and reloads the thread', async () => {
    const user = userEvent.setup()
    service.ThreadMessages.mockResolvedValueOnce([root]).mockResolvedValueOnce([root, { ...firstReply, own: true }])
    service.SendThreadReply.mockResolvedValueOnce(undefined)
    renderPanel()
    expect(await screen.findByText('No replies yet')).toBeTruthy()

    const composer = screen.getByRole('textbox', { name: 'Reply in thread' })
    await user.type(composer, 'Pizza{Shift>}{Enter}{/Shift}works')
    expect(service.SendThreadReply).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')

    expect(service.SendThreadReply).toHaveBeenCalledWith('!room:example.org', 'Pizza\nworks', '$root')
    await waitFor(() => expect((composer as HTMLTextAreaElement).value).toBe(''))
    expect(await screen.findByRole('heading', { name: '1 reply' })).toBeTruthy()
    expect(service.ThreadMessages).toHaveBeenCalledTimes(2)
  })

  it('keeps the draft and explains a failed send', async () => {
    const user = userEvent.setup()
    service.ThreadMessages.mockResolvedValueOnce([root])
    service.SendThreadReply.mockRejectedValueOnce(new Error('offline'))
    renderPanel()

    const composer = screen.getByRole('textbox', { name: 'Reply in thread' })
    await user.type(composer, 'Hello{Enter}')

    expect((await screen.findByRole('alert')).textContent).toContain('Could not send reply: offline')
    expect((composer as HTMLTextAreaElement).value).toBe('Hello')
  })

  it('shows load errors and closes', async () => {
    const user = userEvent.setup()
    service.ThreadMessages.mockRejectedValueOnce(new Error('database locked'))
    const onClose = renderPanel()

    expect((await screen.findByRole('alert')).textContent).toContain('Could not load thread: database locked')
    await user.click(screen.getByRole('button', { name: 'Close thread' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('renders mention pills, closes only the mention popup on Escape, and sends thread replies with mentions', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const mentionReply = {
      ...firstReply,
      body: 'Hey @Alice look here',
      formattedBody: 'Hey <a href="https://matrix.to/#/@alice:example.org">@Alice</a> look here',
    }
    service.ThreadMessages.mockResolvedValueOnce([root, mentionReply]).mockResolvedValueOnce([root, mentionReply])
    service.SendThreadReplyWithMentions.mockResolvedValueOnce(undefined)

    render(
      <ThreadPanel
        roomID="!room:example.org"
        rootID="$root"
        rootMessage={root}
        revision={0}
        currentUserID="@me:example.org"
        preferences={{}}
        members={[
          { id: '@alice:example.org', displayName: 'Alice', avatar: '' },
          { id: '@bob:example.org', displayName: 'Bob', avatar: '' },
        ]}
        onClose={onClose}
      />,
    )

    const renderedPill = await screen.findByRole('link', { name: '@Alice' })
    expect(renderedPill.className).toContain('matrix-pill')
    expect(renderedPill.getAttribute('href')).toBe('https://matrix.to/#/@alice:example.org')

    const composer = screen.getByRole('textbox', { name: 'Reply in thread' })
    await user.type(composer, 'Check @bo')
    expect(await screen.findByRole('listbox', { name: 'Mention someone' })).toBeTruthy()

    // Escape closes the mention menu without closing the thread drawer.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox', { name: 'Mention someone' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    await user.clear(composer)
    await user.type(composer, 'Ping @bo')
    await screen.findByRole('option', { name: /Bob/ })
    await user.keyboard('{Enter}')
    await waitFor(() => expect((composer as HTMLTextAreaElement).value).toBe('Ping @Bob '))
    await user.type(composer, 'now{Enter}')

    await waitFor(() => expect(service.SendThreadReplyWithMentions).toHaveBeenCalledWith(
      '!room:example.org',
      'Ping [@Bob](https://matrix.to/#/@bob:example.org) now',
      '$root',
      ['@bob:example.org'],
    ))
    expect(service.SendThreadReply).not.toHaveBeenCalled()
  })

  it('honors composer.ctrl_enter, composer.spellcheck, and persists thread drafts via roomDrafts', async () => {
    const user = userEvent.setup()
    const draftMap = new Map<string, string>([['thread:!room:example.org:$root', 'Saved']])
    const roomDrafts = {
      get: (key: string) => draftMap.get(key),
      set: (key: string, text: string) => { draftMap.set(key, text) },
      delete: (key: string) => { draftMap.delete(key) },
      deleteRoom: (roomID: string) => {
        draftMap.delete(roomID)
        for (const key of Array.from(draftMap.keys())) {
          if (key.startsWith(`thread:${roomID}:`)) draftMap.delete(key)
        }
      },
      clearAccount: () => { draftMap.clear() },
    }
    service.ThreadMessages.mockResolvedValueOnce([root]).mockResolvedValueOnce([root])
    service.SendThreadReply.mockResolvedValueOnce(undefined)

    render(
      <ThreadPanel
        roomID="!room:example.org"
        rootID="$root"
        rootMessage={root}
        revision={0}
        currentUserID="@me:example.org"
        preferences={{ 'composer.ctrl_enter': true, 'composer.spellcheck': true }}
        roomDrafts={roomDrafts}
        onClose={vi.fn()}
      />,
    )

    const composer = await screen.findByRole('textbox', { name: 'Reply in thread' }) as HTMLTextAreaElement
    expect(composer.value).toBe('Saved')
    expect(composer.getAttribute('spellcheck')).toBe('true')
    expect(composer.getAttribute('autocorrect')).toBe('on')

    await user.type(composer, ' draft{Enter}')
    expect(service.SendThreadReply).not.toHaveBeenCalled()
    expect(draftMap.get('thread:!room:example.org:$root')).toBe('Saved draft\n')

    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(service.SendThreadReply).toHaveBeenCalledWith('!room:example.org', 'Saved draft', '$root'))
    await waitFor(() => expect(draftMap.has('thread:!room:example.org:$root')).toBe(false))
  })

  it('toggles reactions and supports edit/delete confirmation via context menu', async () => {
    const user = userEvent.setup()
    const ownReply = {
      ...message('$own', 'My reply', 2, '$root'),
      sender: '@me:example.org',
      own: true,
      reactions: { '👍': 1 },
      reacted: { '👍': false },
    }
    service.ThreadMessages.mockResolvedValue([root, ownReply])
    service.React.mockResolvedValueOnce(undefined)
    service.EditMessage.mockResolvedValueOnce(undefined)
    service.RedactMessage.mockResolvedValueOnce(undefined)

    const { container } = render(
      <ThreadPanel
        roomID="!room:example.org"
        rootID="$root"
        rootMessage={root}
        revision={0}
        currentUserID="@me:example.org"
        preferences={{}}
        onClose={vi.fn()}
      />,
    )

    const reactionChip = await screen.findByRole('button', { name: '👍 1' })
    await user.click(reactionChip)
    await waitFor(() => expect(service.React).toHaveBeenCalledWith('!room:example.org', '$own', '👍'))

    const row = container.querySelector('[data-event-id="$own"]')!
    await user.pointer({ keys: '[MouseRight]', target: row })
    expect(screen.queryByRole('menuitem', { name: 'Bookmark' })).toBeNull()
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const editor = await screen.findByPlaceholderText('Edit message…')
    await user.clear(editor)
    await user.type(editor, 'Unsaved draft')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    // Reopening edit resets the draft from the current message body.
    await user.pointer({ keys: '[MouseRight]', target: row })
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const reopenedEditor = await screen.findByPlaceholderText('Edit message…') as HTMLTextAreaElement
    expect(reopenedEditor.value).toBe('My reply')
    await user.clear(reopenedEditor)
    await user.type(reopenedEditor, 'Edited reply')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(service.EditMessage).toHaveBeenCalledWith('!room:example.org', 'Edited reply', '$own'))

    await user.pointer({ keys: '[MouseRight]', target: row })
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    expect(service.RedactMessage).not.toHaveBeenCalled()
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Delete message?' })
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(service.RedactMessage).toHaveBeenCalledWith('!room:example.org', '$own'))
  })
})
