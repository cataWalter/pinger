import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { harness, message, room, secondRoom, snapshot } from './appTestSetup'
import { ROOM_DRAFTS_STORAGE_KEY } from './roomDrafts'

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

vi.mock('../bindings/mychat/desktop', async () => {
  const { harness } = await import('./appTestSetup')
  return {
    AppService: harness.service,
    LanguageTutorService: harness.tutorService,
  }
})

vi.mock('./MarkdownMessage', () => ({
  default: ({ body, className = 'message-body' }: { body: string; className?: string }) => (
    <div className={className}>{body}</div>
  ),
}))

describe('Phase 3 UI reliability', () => {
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
    harness.service.StartSessionVerification.mockResolvedValue(undefined)
    harness.service.Logout.mockResolvedValue({ ...snapshot, authenticated: false, needsVerification: false })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
  })

  it('offers device verification escape hatches and unverified session banner', async () => {
    harness.service.Snapshot.mockResolvedValue({
      ...snapshot,
      authenticated: true,
      needsVerification: true,
    })

    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Verify this device' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Verify with another device/i }))
    await waitFor(() => expect(harness.service.StartSessionVerification).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Continue without verifying' }))
    expect(await screen.findByText(/This session is not verified yet/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Verify now' }))
    expect(await screen.findByRole('heading', { name: 'Verify this device' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Log out/i }))
    await waitFor(() => expect(harness.service.Logout).toHaveBeenCalledTimes(1))
  })

  it('sends and discards staged dropped files using token IPC endpoints without base64', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '' })
    vi.stubGlobal('fetch', fetchMock)

    render(<App />)
    await screen.findByText('latest message')

    act(() => {
      harness.eventHandlers.get('matrix:files-dropped')?.({
        data: { files: [{ token: 'staged-tok-1', name: 'notes.txt', type: 'text/plain', size: 42, previewUrl: '/media/ipc/staged/staged-tok-1' }] },
      })
    })

    const attachments = await screen.findByRole('list', { name: 'Attachments to send' })
    expect(within(attachments).getByText('notes.txt')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/media/ipc/staged/staged-tok-1/send/${encodeURIComponent(room.id)}`,
        expect.objectContaining({ method: 'POST' }),
      )
    })

    act(() => {
      harness.eventHandlers.get('matrix:files-dropped')?.({
        data: { files: [{ token: 'staged-tok-2', name: 'cancel.txt', type: 'text/plain', size: 12, previewUrl: '/media/ipc/staged/staged-tok-2' }] },
      })
    })
    const cancelList = await screen.findByRole('list', { name: 'Attachments to send' })
    expect(within(cancelList).getByText('cancel.txt')).toBeTruthy()
    fireEvent.click(within(cancelList).getByRole('button', { name: /Remove cancel\.txt/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/media/ipc/staged/staged-tok-2',
        expect.objectContaining({ method: 'DELETE' }),
      )
    })
  })

  it('clears an active typing indicator immediately when switching rooms', async () => {
    const multiRoomSnapshot = {
      ...snapshot,
      rooms: [room, secondRoom],
    }
    harness.service.Snapshot.mockResolvedValue(multiRoomSnapshot)

    render(<App />)
    const composer = await screen.findByRole('textbox', { name: 'Message' })
    fireEvent.change(composer, { target: { value: 'Typing a draft...' } })

    await waitFor(() => {
      expect(harness.service.SetTyping).toHaveBeenCalledWith(room.id, 5000)
    })

    harness.service.SetTyping.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /Second room/i }))

    await waitFor(() => {
      expect(harness.service.SetTyping).toHaveBeenCalledWith(room.id, 0)
    })
  })

  it('keeps transient typing-indicator failures out of the conversation error banner', async () => {
    harness.service.SetTyping.mockRejectedValueOnce(new Error('typing indicator unavailable'))

    render(<App />)
    const composer = await screen.findByRole('textbox', { name: 'Message' })
    fireEvent.change(composer, { target: { value: 'Still typing...' } })

    await waitFor(() => {
      expect(harness.service.SetTyping).toHaveBeenCalledWith(room.id, 5000)
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.queryByText('typing indicator unavailable')).toBeNull()
  })
})
