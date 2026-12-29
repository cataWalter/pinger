import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { harness, message, room, snapshot } from '../../appTestSetup'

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

vi.mock('../../MarkdownMessage', async () => {
  const { harness } = await import('../../appTestSetup')
  return {
    default: ({ body, className = 'message-body' }: { body: string; className?: string }) => {
      harness.markdownRenderCount++
      return <div className={className}>{body}</div>
    },
  }
})

// Reports every observed element as off screen, which is how the jump pill is shown.
class OffscreenIntersectionObserver {
  private readonly callback: IntersectionObserverCallback
  readonly root = null
  readonly rootMargin = ''
  readonly thresholds: number[] = []

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
  }

  observe(target: Element) {
    this.callback([{ isIntersecting: false, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }

  unobserve() {}
  disconnect() {}
  takeRecords() { return [] }
}

function timelineRegion(container: HTMLElement) {
  const timeline = container.querySelector<HTMLElement>('.timeline')
  if (!timeline) throw new Error('timeline is not rendered')
  return timeline
}

describe('conversation unread navigation', () => {
  beforeEach(() => {
    harness.eventHandlers.clear()
    harness.service.Snapshot.mockResolvedValue(snapshot)
    harness.service.RoomMembers.mockResolvedValue([])
    harness.service.SearchMessages.mockResolvedValue({ results: [], nextBatch: '' })
    harness.service.SetActiveRoom.mockResolvedValue(undefined)
    harness.service.SetRoomUnanswered.mockResolvedValue(undefined)
    harness.service.SetTyping.mockResolvedValue(undefined)
    harness.service.MarkRead.mockResolvedValue(undefined)
    harness.service.SetBooleanPreference.mockResolvedValue(undefined)
    harness.service.SetStringPreference.mockResolvedValue(undefined)
    harness.service.NativeNotificationsSupported.mockResolvedValue(false)
    harness.service.NotificationPermission.mockResolvedValue('default')
    harness.service.SendNotification.mockResolvedValue(false)
    harness.service.AIComplete.mockResolvedValue('')
    harness.service.ListLocalAIChats.mockResolvedValue([])
    harness.service.ListLocalAIChatFolders.mockResolvedValue([])
    harness.service.LoadLocalAIChatMessages.mockResolvedValue([])
    harness.service.History.mockResolvedValue({
      messages: [message('$older', 'older history', 100), message('$latest', 'latest message', 300)],
      before: 0,
      hasMore: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    document.getElementById('app-announcer')?.remove()
  })

  it('announces that there are no unread messages when the room has none', async () => {
    const { container } = render(<App />)
    expect(await screen.findByText('latest message')).toBeTruthy()
    expect(container.querySelector('.unread-divider')).toBeNull()

    fireEvent.keyDown(timelineRegion(container), { key: 'u' })

    await waitFor(() => expect(document.getElementById('app-announcer')?.textContent).toBe('No unread messages'))
    expect(screen.queryByRole('button', { name: /^\d+ new messages?$/ })).toBeNull()
  })

  it('moves focus to the first unread message and hides the jump pill after it is seen', async () => {
    vi.stubGlobal('IntersectionObserver', OffscreenIntersectionObserver)
    harness.service.Snapshot.mockResolvedValue({ ...snapshot, rooms: [{ ...room, unread: 1 }] })

    const { container } = render(<App />)
    expect(await screen.findByText('latest message')).toBeTruthy()
    await waitFor(() => expect(container.querySelector('.unread-divider')).toBeTruthy())

    const pill = await screen.findByRole('button', { name: /^\d+ new messages?$/ })
    expect(pill.getAttribute('aria-keyshortcuts')).toBe('U')

    fireEvent.keyDown(timelineRegion(container), { key: 'u' })

    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.eventId).toBe('$latest'))
    expect(document.getElementById('app-announcer')?.textContent ?? '').not.toContain('No unread messages')
    await waitFor(() => expect(screen.queryByRole('button', { name: /^\d+ new messages?$/ })).toBeNull())
  })

  it('jumps to the first unread message from the pill', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('IntersectionObserver', OffscreenIntersectionObserver)
    harness.service.Snapshot.mockResolvedValue({ ...snapshot, rooms: [{ ...room, unread: 1 }] })

    const { container } = render(<App />)
    expect(await screen.findByText('latest message')).toBeTruthy()
    await waitFor(() => expect(container.querySelector('.unread-divider')).toBeTruthy())

    await user.click(await screen.findByRole('button', { name: /^\d+ new messages?$/ }))

    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.eventId).toBe('$latest'))
  })

  it('loads older pages before focusing the actual first unread message', async () => {
    const user = userEvent.setup()
    harness.service.Snapshot.mockResolvedValue({ ...snapshot, rooms: [{ ...room, unread: 3 }] })
    harness.service.History.mockImplementation(async (_roomID, before) => {
      if (before === 200) return { messages: [message('$middle', 'middle unread', 200)], before: 100, hasMore: true }
      if (before === 100) return { messages: [message('$first', 'first unread', 100)], before: 0, hasMore: false }
      return { messages: [message('$latest', 'latest message', 300)], before: 200, hasMore: true }
    })

    const { container } = render(<App />)
    await screen.findByText('latest message')
    expect(container.querySelector('.unread-divider')).toBeNull()
    await user.click(await screen.findByRole('button', { name: '3 new messages' }))

    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.eventId).toBe('$first'))
    expect(harness.service.History).toHaveBeenCalledWith(room.id, 100)
    expect(document.getElementById('app-announcer')?.textContent ?? '').not.toContain('No unread messages')
  })
})
