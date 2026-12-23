import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { harness, message, snapshot } from '../../appTestSetup'
import { ROOM_DRAFTS_STORAGE_KEY } from '../../roomDrafts'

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

vi.mock('../../../bindings/mychat/desktop', async () => {
  const { harness } = await import('../../appTestSetup')
  return {
    AppService: harness.service,
    LanguageTutorService: harness.tutorService,
  }
})

vi.mock('../../MarkdownMessage', () => ({
  default: ({ body, className = 'message-body' }: { body: string; className?: string }) => (
    <div className={className}>{body}</div>
  ),
}))

function dropFiles(files: Array<{ token: string; name: string }>) {
  act(() => {
    harness.eventHandlers.get('matrix:files-dropped')?.({
      data: {
        files: files.map((file) => ({
          token: file.token,
          name: file.name,
          type: 'text/plain',
          size: 42,
          previewUrl: `/media/ipc/staged/${file.token}`,
        })),
      },
    })
  })
}

function sendCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) => typeof url === 'string' && url.includes('/send/'))
}

describe('staged attachment tray', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.eventHandlers.clear()
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
    harness.service.Snapshot.mockResolvedValue(snapshot)
    harness.service.History.mockResolvedValue({ messages: [message('$latest', 'latest message', 1000)], canBackfill: false })
    harness.service.RoomMembers.mockResolvedValue([])
    harness.service.SetActiveRoom.mockResolvedValue(undefined)
    harness.service.SetTyping.mockResolvedValue(undefined)
    harness.service.MarkRead.mockResolvedValue(undefined)
    harness.service.ListLocalAIChats.mockResolvedValue([])
    harness.service.NativeNotificationsSupported.mockResolvedValue(false)
    harness.service.NotificationPermission.mockResolvedValue('default')
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    document.getElementById('app-announcer')?.remove()
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
  })

  it('marks only the failed file, retries it from its own row, and removes it after the retry succeeds', async () => {
    let sendAttempts = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/send/')) {
        sendAttempts++
        if (sendAttempts === 1) throw new Error('network down')
      }
      return { ok: true, text: async () => '' }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<App />)
    await screen.findByText('latest message')
    dropFiles([{ token: 'tok-notes', name: 'notes.txt' }])

    const attachments = await screen.findByRole('list', { name: 'Attachments to send' })
    expect(within(attachments).queryByText('Failed')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(within(attachments).getByText('Failed')).toBeTruthy())
    expect(attachments.querySelector('li.is-failed')).toBeTruthy()
    expect(sendCalls(fetchMock)).toHaveLength(1)

    fireEvent.click(within(attachments).getByRole('button', { name: 'Retry sending notes.txt' }))

    await waitFor(() => expect(sendCalls(fetchMock)).toHaveLength(2))
    await waitFor(() => expect(screen.queryByText('notes.txt')).toBeNull())
    await waitFor(() => expect(document.getElementById('app-announcer')?.textContent).toBe('Sent notes.txt'))
  })

  it('shows move controls for queued files and disables them at the ends of the tray', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => '' })))

    render(<App />)
    await screen.findByText('latest message')
    dropFiles([{ token: 'tok-a', name: 'a.txt' }, { token: 'tok-b', name: 'b.txt' }])

    const attachments = await screen.findByRole('list', { name: 'Attachments to send' })
    const rowsBefore = within(attachments).getAllByRole('listitem')
    expect(rowsBefore[0].textContent).toContain('a.txt')
    expect(rowsBefore[1].textContent).toContain('b.txt')
    expect((within(attachments).getByRole('button', { name: 'Move a.txt earlier' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(attachments).getByRole('button', { name: 'Move b.txt later' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(within(attachments).getByRole('button', { name: 'Move b.txt earlier' }))

    const rowsAfter = within(attachments).getAllByRole('listitem')
    expect(rowsAfter[0].textContent).toContain('b.txt')
    expect(rowsAfter[1].textContent).toContain('a.txt')
    expect((within(attachments).getByRole('button', { name: 'Move b.txt earlier' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(attachments).getByRole('button', { name: 'Move a.txt later' }) as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(document.getElementById('app-announcer')?.textContent).toBe('Moved b.txt to position 1 of 2'))
  })

  it('keeps completed cards in place while the rest of the batch is sending', async () => {
    let finishSecondUpload!: () => void
    const secondUpload = new Promise<void>((resolve) => { finishSecondUpload = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/tok-second/send/')) await secondUpload
      return { ok: true, text: async () => '' }
    }))

    render(<App />)
    await screen.findByText('latest message')
    dropFiles([{ token: 'tok-first', name: 'first.txt' }, { token: 'tok-second', name: 'second.txt' }])
    const attachments = await screen.findByRole('list', { name: 'Attachments to send' })
    const cards = within(attachments).getAllByRole('listitem')
    expect(cards[0].textContent).toContain('42 B')

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await within(cards[0]).findByRole('img', { name: 'Sent first.txt' })
    await waitFor(() => expect(cards[1].getAttribute('aria-busy')).toBe('true'))
    expect(within(attachments).getAllByRole('listitem')).toEqual(cards)

    finishSecondUpload()
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Attachments to send' })).toBeNull())
  })

  it('does not show move controls for a single queued file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => '' })))

    render(<App />)
    await screen.findByText('latest message')
    dropFiles([{ token: 'tok-only', name: 'only.txt' }])

    const attachments = await screen.findByRole('list', { name: 'Attachments to send' })
    expect(within(attachments).getByText('only.txt')).toBeTruthy()
    expect(within(attachments).queryByRole('button', { name: /earlier|later/ })).toBeNull()
  })
})
