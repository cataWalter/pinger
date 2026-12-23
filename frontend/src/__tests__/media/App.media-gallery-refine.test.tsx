import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { harness, message, room, snapshot } from '../../appTestSetup'
import { ROOM_DRAFTS_STORAGE_KEY } from '../../roomDrafts'

const DAY_MS = 24 * 60 * 60 * 1000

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

function imageMessage(id: string, fileName: string, sender: string, senderName: string, timestamp: number) {
  return {
    ...message(id, fileName, timestamp),
    sender,
    senderName,
    mediaUri: `mxc://example.org/${id.slice(1)}`,
    mediaMime: fileName.endsWith('.png') ? 'image/png' : 'image/jpeg',
    mediaType: 'm.image',
    mediaSize: 12,
  }
}

// Gallery items are articles labelled "<category> attachment <file name> from <sender>".
function hasGalleryItem(dialog: HTMLElement, fileName: string) {
  return within(dialog).queryAllByRole('article').some((item) => item.getAttribute('aria-label')?.includes(` ${fileName} from `))
}

describe('media gallery refinement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.eventHandlers.clear()
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
    harness.service.Snapshot.mockResolvedValue(snapshot)
    harness.service.RoomMembers.mockResolvedValue([])
    harness.service.SetActiveRoom.mockResolvedValue(undefined)
    harness.service.SetTyping.mockResolvedValue(undefined)
    harness.service.MarkRead.mockResolvedValue(undefined)
    harness.service.ListLocalAIChats.mockResolvedValue([])
    harness.service.NativeNotificationsSupported.mockResolvedValue(false)
    harness.service.NotificationPermission.mockResolvedValue('default')
    // Image previews are lazy; a no-op observer keeps them as placeholders, which is enough for the gallery list.
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return [] }
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    window.localStorage.removeItem(ROOM_DRAFTS_STORAGE_KEY)
  })

  it('narrows the gallery by file name, date range, and sender without another history request', async () => {
    const now = Date.now()
    const holiday = imageMessage('$holiday', 'holiday.png', '@alice:example.org', 'Alice', now - 2 * DAY_MS)
    const receipt = imageMessage('$receipt', 'receipt.jpg', '@bob:example.org', 'Bob', now - 60 * DAY_MS)
    harness.service.History.mockResolvedValue({ messages: [holiday, receipt], before: 0, hasMore: false, canBackfill: false })

    const user = userEvent.setup()
    const { container } = render(<App />)
    await waitFor(() => expect(container.querySelector('[data-event-id="$holiday"] .message-attachment')).toBeTruthy())

    await user.click(screen.getByRole('button', { name: 'Room actions' }))
    const roomMenu = await screen.findByRole('menu', { name: 'Room actions' })
    await user.click(within(roomMenu).getByRole('menuitem', { name: 'Media gallery' }))

    const dialog = await screen.findByRole('dialog', { name: `Media in ${room.name}` })
    await waitFor(() => expect(within(dialog).queryByRole('status')).toBeNull())
    expect(hasGalleryItem(dialog, 'holiday.png')).toBe(true)
    expect(hasGalleryItem(dialog, 'receipt.jpg')).toBe(true)
    const historyCalls = harness.service.History.mock.calls.length

    const search = within(dialog).getByRole('searchbox', { name: 'Search file names' })
    await user.type(search, 'holiday')
    expect(hasGalleryItem(dialog, 'receipt.jpg')).toBe(false)
    expect(hasGalleryItem(dialog, 'holiday.png')).toBe(true)

    await user.clear(search)
    await user.type(search, 'no such file')
    expect(within(dialog).getByText('No media matches these filters.')).toBeTruthy()

    await user.clear(search)
    expect(hasGalleryItem(dialog, 'receipt.jpg')).toBe(true)

    await user.selectOptions(within(dialog).getByLabelText('Filter by date'), 'Past week')
    expect(hasGalleryItem(dialog, 'receipt.jpg')).toBe(false)
    expect(hasGalleryItem(dialog, 'holiday.png')).toBe(true)

    await user.selectOptions(within(dialog).getByLabelText('Filter by date'), 'Past year')
    expect(hasGalleryItem(dialog, 'receipt.jpg')).toBe(true)

    await user.selectOptions(within(dialog).getByLabelText('Filter by sender'), 'Alice')
    expect(hasGalleryItem(dialog, 'receipt.jpg')).toBe(false)
    expect(hasGalleryItem(dialog, 'holiday.png')).toBe(true)

    // Refining is local: the dialog should not have re-scanned history.
    expect(harness.service.History.mock.calls.length).toBe(historyCalls)
  })
})
