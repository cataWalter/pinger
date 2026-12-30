import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../bindings/mychat/desktop/models.js'
import { senderAvatarStyle } from './appShared'
import { ThreadPanel } from './ThreadPanel'
import { mainTimelineMessages, summarizeThreads } from './threads'

const runtime = vi.hoisted(() => ({
  Clipboard: { SetText: vi.fn().mockResolvedValue(undefined) },
}))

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

vi.mock('@wailsio/runtime', () => runtime)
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

  it('shows the root and replies with distinct sender colors, and focuses the composer', async () => {
    service.ThreadMessages.mockResolvedValueOnce([root, firstReply, secondReply])
    renderPanel()

    expect(await screen.findByRole('heading', { name: '2 replies' })).toBeTruthy()
    expect(await screen.findByText('Count me in')).toBeTruthy()
    expect(screen.getByText('Plan for Friday?')).toBeTruthy()
    expect(service.ThreadMessages).toHaveBeenCalledWith('!room:example.org', '$root')
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Reply in thread' }))
    const aliceRow = document.querySelector<HTMLElement>('.thread-message[data-event-id="$first"]')
    const bobRow = document.querySelector<HTMLElement>('.thread-message[data-event-id="$second"]')
    expect(aliceRow?.style.getPropertyValue('--sender-color')).toMatch(/^var\(--sender-color-\d+\)$/)
    expect(bobRow?.style.getPropertyValue('--sender-color')).toMatch(/^var\(--sender-color-\d+\)$/)
    expect(aliceRow?.style.getPropertyValue('--sender-color')).not.toBe(bobRow?.style.getPropertyValue('--sender-color'))
    expect(aliceRow?.querySelector<HTMLElement>('.thread-message-avatar')?.style.getPropertyValue('--avatar-hue'))
      .not.toBe(bobRow?.querySelector<HTMLElement>('.thread-message-avatar')?.style.getPropertyValue('--avatar-hue'))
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

  it('stages attachments with preview, reorder, partial failure retry, and sends caption afterward', async () => {
    const user = userEvent.setup()
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    const createObjectURL = vi.fn(() => 'blob:thread-image-preview')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('upload boom', { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 200 }))

    service.ThreadMessages.mockResolvedValue([root])
    service.SendThreadReply.mockResolvedValueOnce(undefined)

    try {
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
      expect(await screen.findByText('No replies yet')).toBeTruthy()

      const input = container.querySelector('input[type="file"]') as HTMLInputElement
      const doc = new File(['notes'], 'notes.txt', { type: 'text/plain' })
      const photo = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' })
      await user.upload(input, [doc, photo])

      const tray = await screen.findByRole('list', { name: 'Attachments to send' })
      expect(within(tray).getByText('notes.txt')).toBeTruthy()
      expect(within(tray).getByAltText('Image attachment preview').getAttribute('src')).toBe('blob:thread-image-preview')

      // Move photo.png before notes.txt.
      await user.click(within(tray).getByRole('button', { name: 'Move photo.png earlier' }))
      const composer = screen.getByRole('textbox', { name: 'Reply in thread' })
      await user.type(composer, 'See files')
      await user.click(screen.getByRole('button', { name: 'Send thread reply' }))

      expect((await screen.findByRole('alert')).textContent).toContain('Could not send reply')
      expect((composer as HTMLTextAreaElement).value).toBe('See files')
      expect(service.SendThreadReply).not.toHaveBeenCalled()
      expect(within(tray).getByRole('button', { name: 'Retry sending photo.png' })).toBeTruthy()

      // Retry the failed photo upload, then send the remaining file + caption.
      await user.click(within(tray).getByRole('button', { name: 'Retry sending photo.png' }))
      await waitFor(() => expect(within(tray).queryByAltText('Image attachment preview')).toBeNull())
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:thread-image-preview')

      await user.click(screen.getByRole('button', { name: 'Send thread reply' }))
      await waitFor(() => expect(service.SendThreadReply).toHaveBeenCalledWith('!room:example.org', 'See files', '$root'))
      expect(fetchSpy).toHaveBeenCalledTimes(3)
      expect(String(fetchSpy.mock.calls[0][0])).toContain('filename=photo.png')
      expect(String(fetchSpy.mock.calls[0][0])).toContain('threadRootId=%24root')
      expect(String(fetchSpy.mock.calls[2][0])).toContain('filename=notes.txt')
    } finally {
      fetchSpy.mockRestore()
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectURL })
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectURL })
    }
  })

  it('supports React, Copy with timestamp, and Forward in the thread context menu and consistent mention avatar colors', async () => {
    const user = userEvent.setup()
    const onForwardMessage = vi.fn()
    const targetReply = { ...firstReply, timestamp: new Date('2026-04-01T10:15:00Z').getTime() }
    service.ThreadMessages.mockResolvedValue([root, targetReply])
    service.React.mockResolvedValueOnce(undefined)

    const { container } = render(
      <ThreadPanel
        roomID="!room:example.org"
        rootID="$root"
        rootMessage={root}
        revision={0}
        currentUserID="@me:example.org"
        preferences={{}}
        members={[{ id: '@bob:example.org', displayName: 'Alice', avatar: '' }]}
        canForward
        onForwardMessage={onForwardMessage}
        onClose={vi.fn()}
      />,
    )

    const row = (await screen.findByText('Pizza works')).closest('[data-event-id="$first"]')!
    await user.pointer({ keys: '[MouseRight]', target: row })
    await user.click(await screen.findByRole('menuitem', { name: 'Copy message with timestamp' }))
    await waitFor(() => expect(runtime.Clipboard.SetText).toHaveBeenCalledTimes(1))
    expect(runtime.Clipboard.SetText.mock.calls[0][0]).toMatch(/^\[.+\] Alice: Pizza works$/)

    await user.pointer({ keys: '[MouseRight]', target: row })
    await user.click(await screen.findByRole('menuitem', { name: 'Forward message' }))
    expect(onForwardMessage).toHaveBeenCalledWith(targetReply)

    await user.pointer({ keys: '[MouseRight]', target: row })
    await user.click(await screen.findByRole('menuitem', { name: 'Add reaction' }))
    await user.click(await screen.findByRole('button', { name: 'React with 👍' }))
    await waitFor(() => expect(service.React).toHaveBeenCalledWith('!room:example.org', '$first', '👍'))

    const composer = screen.getByRole('textbox', { name: 'Reply in thread' })
    await user.type(composer, '@Al')
    const option = await screen.findByRole('option', { name: /Alice/ })
    const avatar = option.querySelector<HTMLElement>('.room-member-avatar')
    expect(avatar?.style.getPropertyValue('--avatar-hue')).toBe(
      String((senderAvatarStyle('@bob:example.org') as Record<string, string>)['--avatar-hue']),
    )
    expect(container.querySelector('.thread-panel')).toBeTruthy()
  })
})
