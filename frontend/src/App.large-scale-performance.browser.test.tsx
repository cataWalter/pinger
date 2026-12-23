import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Room } from '../bindings/mychat/desktop/models.js'
import { service } from './appBrowserMocks'
import { installAppBrowserCleanup, renderApp } from './appBrowserHarness'

const browserEvents = vi.hoisted(() => new Map<string, (event: { data: unknown }) => void>())

vi.mock('@wailsio/runtime', () => ({
  Call: { ByName: vi.fn(() => Promise.resolve()) },
  Clipboard: { SetText: vi.fn(() => Promise.resolve()) },
  Events: {
    On: vi.fn((name: string, handler: (event: { data: unknown }) => void) => {
      browserEvents.set(name, handler)
      return () => browserEvents.delete(name)
    }),
  },
}))

vi.mock('../bindings/mychat/desktop', async () => ({
  AppService: (await import('./appBrowserMocks')).service,
  LanguageTutorService: { Analyze: vi.fn(() => Promise.resolve({})) },
}))

installAppBrowserCleanup()
afterEach(() => browserEvents.clear())

type ServiceExtras = {
  StorageUsage: ReturnType<typeof vi.fn>
  MediaCacheUsage: ReturnType<typeof vi.fn>
  RoomStorageUsage: ReturnType<typeof vi.fn>
  AccountCleanupPending: ReturnType<typeof vi.fn>
  SendNotification: ReturnType<typeof vi.fn>
}
const serviceExtras = service as typeof service & ServiceExtras

describe('browser performance: large real-WebView workloads', () => {
  it('keeps a 100,000-message history virtualized and interactive', async () => {
    const history = await service.History()
    const template = history.messages[0]
    const count = 100_000
    const started = performance.now()
    const messages = Array.from({ length: count }, (_, index) => ({
      ...template,
      id: `$large-${index}`,
      sender: index % 2 === 0 ? '@me:example.org' : template.sender,
      senderName: index % 2 === 0 ? 'Me' : template.senderName,
      own: index % 2 === 0,
      body: `Large-history message ${index}.`,
      timestamp: template.timestamp + index * 1000,
      timelineCursor: index + 1,
    }))
    service.History.mockResolvedValueOnce({ ...history, messages, before: 1, hasMore: true })
    const commits: number[] = []
    const { container } = renderApp((_id, _phase, duration) => commits.push(duration))
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector(`[data-event-id="$large-${count - 1}"]`)).not.toBeNull(), { timeout: 60_000 })
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const mountedRows = timeline.querySelectorAll('.message-row').length
    const elapsedMs = performance.now() - started
    const heapUsed = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
    expect(mountedRows).toBeGreaterThan(0)
    expect(mountedRows).toBeLessThan(200)
    expect(elapsedMs).toBeLessThan(60_000)
    fireEvent.scroll(timeline, { target: { scrollTop: timeline.scrollHeight } })
    await waitFor(() => expect(container.querySelector(`[data-event-id="$large-${count - 1}"]`)).not.toBeNull())
    console.info('Large-history WebView performance', JSON.stringify({ messages: count, mountedRows, elapsedMs: Math.round(elapsedMs), maxCommitMs: Math.round(Math.max(...commits)), heapUsed }))
  }, 90_000)

  it('searches 5,000 rooms without mounting the whole sidebar or disturbing the composer', async () => {
    const snapshot = await service.Snapshot()
    const count = 5_000
    const rooms: Room[] = Array.from({ length: count }, (_, index) => ({
      ...snapshot.rooms[0],
      id: `!large-room-${index}:example.org`,
      accountId: 'primary',
      name: `Large room ${index.toString().padStart(5, '0')}`,
      preview: `Preview ${index}`,
      lastEventAt: 1793447100000 + index,
    }))
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, rooms })
    const { container } = renderApp()
    const search = await screen.findByRole('textbox', { name: 'Find a room' })
    const composer = await screen.findByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    fireEvent.change(composer, { target: { value: 'Keep this draft' } })
    const started = performance.now()
    fireEvent.change(search, { target: { value: 'Large room 04999' } })
    await waitFor(() => expect(container.querySelectorAll('.room-button')).toHaveLength(1))
    const elapsedMs = performance.now() - started
    expect(screen.getByText('Large room 04999')).toBeTruthy()
    expect(composer.value).toBe('Keep this draft')
    expect(container.querySelectorAll('*').length).toBeLessThan(5_000)
    console.info('Large-room WebView performance', JSON.stringify({ rooms: count, elapsedMs: Math.round(elapsedMs) }))
  }, 60_000)

  it('renders a multi-terabyte media cache and large per-chat catalog without freezing Settings', async () => {
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({ ...snapshot })
    serviceExtras.StorageUsage.mockResolvedValue({ databaseBytes: 12 * 1024 ** 4, walBytes: 512 * 1024 ** 3 })
    serviceExtras.MediaCacheUsage.mockResolvedValue({ bytes: 2 * 1024 ** 4, files: 250_000 })
    serviceExtras.AccountCleanupPending.mockResolvedValue(false)
    serviceExtras.RoomStorageUsage.mockResolvedValue(Array.from({ length: 2500 }, (_, index) => ({
      roomId: `!storage-${index}:example.org`,
      name: `Storage room ${index}`,
      messages: 100_000 + index,
      textBytes: 50 * 1024 ** 2,
      mediaBytes: 1024 ** 3,
      mediaFiles: 100 + index,
    })))
    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    fireEvent.click(within(settings).getByRole('tab', { name: 'Storage' }))
    await waitFor(() => expect(within(settings).getByText('2.0 TB · 250000 files')).toBeTruthy())
    fireEvent.click(within(settings).getByText('Advanced'))
    await waitFor(() => expect(within(settings).getByRole('table', { name: 'Storage used by each chat' })).toBeTruthy(), { timeout: 15_000 })
    expect(within(settings).getAllByRole('row').length).toBeLessThanOrEqual(101)
  }, 60_000)

  it('coalesces a long notification burst into one delivery per room', async () => {
    const snapshot = await service.Snapshot()
    const notificationPreferences = {
      'notifications.enabled': true,
      'notifications.direct': true,
      'notifications.group': true,
      'notifications.batch_seconds': 1,
      'notifications.only_when_unfocused': true,
      'notifications.sound': false,
    }
    service.NativeNotificationsSupported.mockResolvedValueOnce(true)
    serviceExtras.SendNotification.mockResolvedValue(undefined)
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, preferences: notificationPreferences })
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    try {
      renderApp()
      await screen.findByRole('region', { name: 'Message timeline' })
      await waitFor(() => expect(service.NativeNotificationsSupported).toHaveBeenCalled())
      const notifications = Array.from({ length: 10_000 }, (_, index) => ({
        roomId: snapshot.rooms[0].id,
        room: 'Burst room',
        sender: `Sender ${index % 7}`,
        senderAvatar: '',
        body: `Notification ${index}`,
        mention: false,
        category: 'direct',
      }))
      const started = performance.now()
      browserEvents.get('matrix:batch_update')?.({
        data: {
          room_deltas: [{
            update: {
              rooms: snapshot.rooms,
              roomsOmitted: false,
              notifications,
              notificationPreferences,
              initialSyncComplete: true,
              needsVerification: false,
              connectionState: 'connected',
            },
          }],
        },
      })
      await waitFor(() => expect(serviceExtras.SendNotification).toHaveBeenCalledTimes(1), { timeout: 10_000 })
      const elapsedMs = performance.now() - started
      expect(serviceExtras.SendNotification).toHaveBeenCalledWith(expect.objectContaining({ roomId: snapshot.rooms[0].id }))
      expect(elapsedMs).toBeLessThan(10_000)
      console.info('Long notification burst performance', JSON.stringify({ notifications: notifications.length, elapsedMs: Math.round(elapsedMs), deliveries: 1 }))
    } finally {
      focus.mockRestore()
    }
  }, 20_000)
})
