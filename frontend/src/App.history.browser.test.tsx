import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { page } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import { service } from './appBrowserMocks'
import { installAppBrowserCleanup, renderApp } from './appBrowserHarness'
import { TIMELINE_KEEP_COUNT } from './appConstants'

vi.mock('@wailsio/runtime', () => ({
  Call: { ByName: vi.fn(() => Promise.resolve()) },
  Clipboard: { SetText: vi.fn(() => Promise.resolve()) },
  Events: { On: vi.fn(() => () => { }) },
}))

vi.mock('../bindings/mychat/desktop', async () => ({
  AppService: (await import('./appBrowserMocks')).service,
  LanguageTutorService: { Analyze: vi.fn(() => Promise.resolve({})) },
}))

installAppBrowserCleanup()

describe('browser smoke: history', () => {
  it.each([100, 1000, 10000])('measures large history with %i messages without replacing rows while typing', async (count) => {
    await page.viewport(1100, 780)
    const history = await service.History()
    const template = history.messages[0]
    service.History.mockResolvedValueOnce({
      ...history,
      messages: Array.from({ length: count }, (_, index) => ({
        ...template,
        id: `$benchmark-${index}`,
        body: `Benchmark message ${index + 1}`,
        timestamp: template.timestamp + index * 1000,
        timelineCursor: index + 1,
      })),
    })
    const commits: number[] = []
    const started = performance.now()
    const { container } = renderApp((_id, _phase, actualDuration) => commits.push(actualDuration))
    await waitFor(() => expect(container.querySelector(`[data-event-id="$benchmark-${count - 1}"]`)).not.toBeNull(), { timeout: 45000 })
    const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await paint()
    const renderMs = performance.now() - started
    const trackedRowSelector = `[data-event-id="$benchmark-${count - 1}"]`
    const trackedRow = container.querySelector(trackedRowSelector)
    const rows = container.querySelectorAll('.message-row').length
    expect(rows).toBeGreaterThan(0)
    expect(rows).toBeLessThanOrEqual(Math.min(count, 200))
    const composer = container.querySelector<HTMLTextAreaElement>('.composer textarea')!
    const inputMs: number[] = []
    for (let sample = 0; sample < 5; sample++) {
      const inputStarted = performance.now()
      fireEvent.change(composer, { target: { value: `Draft ${sample}` } })
      await paint()
      inputMs.push(performance.now() - inputStarted)
      expect(container.querySelector(trackedRowSelector)).toBe(trackedRow)
    }
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
    console.info('Timeline performance', JSON.stringify({
      messages: count,
      rows,
      nodes: container.querySelectorAll('*').length,
      renderMs: Math.round(renderMs),
      inputMs: inputMs.map((value) => Math.round(value)),
      maxCommitMs: Math.round(Math.max(...commits)),
      heapBytes: memory?.usedJSHeapSize ?? null,
    }))
  }, 60000)

  it('navigates to unmounted virtual timeline rows with Home, End, and arrow keys', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    const template = history.messages[0]
    service.History.mockResolvedValueOnce({
      ...history, messages: Array.from({ length: 1000 }, (_, index) => ({
        ...template, id: `$keyboard-${index}`, body: `Virtual keyboard message ${index}`, timestamp: template.timestamp + index * 1000, timelineCursor: index + 1,
      }))
    })
    // Reaching the trimmed top requests the next older page; an empty page keeps the retained rows as the first rows.
    service.History.mockResolvedValueOnce({ ...history, messages: [], before: 0, hasMore: false })
    const { container } = renderApp()
    await waitFor(() => expect(container.querySelector('[data-event-id="$keyboard-999"]')).not.toBeNull())
    const timeline = screen.getByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4))
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const retainedStart = 1000 - TIMELINE_KEEP_COUNT
    fireEvent.keyDown(timeline, { key: 'Home' })
    await waitFor(() => expect((document.activeElement as HTMLElement)?.dataset.eventId).toBe(`$keyboard-${retainedStart}`))
    await waitFor(() => expect(service.History).toHaveBeenLastCalledWith('!browser-smoke:example.org', retainedStart + 1))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    await waitFor(() => expect((document.activeElement as HTMLElement)?.dataset.eventId).toBe(`$keyboard-${retainedStart + 1}`))
    fireEvent.keyDown(timeline, { key: 'End' })
    await waitFor(() => expect((document.activeElement as HTMLElement)?.dataset.eventId).toBe('$keyboard-999'))
    expect(container.querySelectorAll('.message-row').length).toBeLessThan(200)
  })

  it('retains the virtual reading anchor when an older negative-cursor page arrives', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    const template = history.messages[0]
    service.History.mockResolvedValueOnce({
      ...history, before: -1000, hasMore: true, messages: Array.from({ length: 1000 }, (_, index) => ({
        ...template, id: `$anchor-${index}`, body: `Anchor message ${index}`, timestamp: template.timestamp + index * 1000, timelineCursor: 0,
      }))
    })
    let resolveOlder!: (page: typeof history) => void
    service.History.mockReturnValueOnce(new Promise<typeof history>((resolve) => { resolveOlder = resolve }))
    const { container } = renderApp()
    await waitFor(() => expect(container.querySelector('[data-event-id="$anchor-999"]')).not.toBeNull())
    const timeline = screen.getByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4))
    await waitFor(() => expect(getComputedStyle(container.querySelector('[data-event-id="$anchor-999"]')!).visibility).toBe('visible'))
    fireEvent.keyDown(timeline, { key: 'Home' })
    await waitFor(() => expect((document.activeElement as HTMLElement)?.dataset.eventId).toBe('$anchor-0'))
    await waitFor(() => expect(service.History).toHaveBeenCalledWith('!browser-smoke:example.org', -1000))
    // Pin the reading position at the very top: Virtuoso skips its own prepend compensation at scrollTop 0.
    timeline.scrollTop = 0
    const original = container.querySelector<HTMLElement>('[data-event-id="$anchor-0"]')!
    let previousTop = original.getBoundingClientRect().top
    let stableFrames = 0
    for (let frame = 0; frame < 120 && stableFrames < 3; frame++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const currentTop = original.getBoundingClientRect().top
      stableFrames = Math.abs(currentTop - previousTop) < 0.5 ? stableFrames + 1 : 0
      previousTop = currentTop
    }
    expect(stableFrames).toBeGreaterThanOrEqual(3)
    const top = original.getBoundingClientRect().top
    resolveOlder({
      ...history, before: -1050, hasMore: true, messages: Array.from({ length: 50 }, (_, index) => ({
        ...template, id: `$older-${index}`, body: `Older message ${index}`, timestamp: template.timestamp - (50 - index) * 1000,
      }))
    })
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Load older messages' }).disabled).toBe(false))
    await waitFor(() => {
      const current = container.querySelector<HTMLElement>('[data-event-id="$anchor-0"]')
      expect(current).not.toBeNull()
      expect(Math.abs(current!.getBoundingClientRect().top - top)).toBeLessThanOrEqual(4)
    }, { timeout: 5000 })
  })

  it('steps past the oldest loaded image by loading older history', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    const template = history.messages[0]
    const image = (name: string, timestamp: number) => ({
      ...template, id: `$${name}`, body: `${name}.png`, mediaUri: `mxc://example.org/${name}`, mediaType: 'm.image', mediaMime: 'image/png', timestamp,
    })
    service.History.mockResolvedValueOnce({ ...history, before: -20, hasMore: true, messages: [image('newer', template.timestamp + 1000)] })
    service.History.mockResolvedValueOnce({ ...history, before: -30, hasMore: false, messages: [image('older', template.timestamp - 60_000)] })
    renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    fireEvent.click(await within(timeline).findByRole('button', { name: 'Open newer.png' }))
    fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Preview newer.png' }), { key: 'ArrowLeft' })
    expect(await screen.findByRole('dialog', { name: 'Preview older.png' }, { timeout: 5000 })).toBeTruthy()
    expect(service.History).toHaveBeenLastCalledWith('!browser-smoke:example.org', -20)
  })

  it.each([40, 250])('keeps visible images loaded while scrolling back to partially visible messages (%i messages)', async (count) => {
    await page.viewport(768, 900)
    const history = await service.History()
    const template = history.messages[0]
    const lastImageID = `$scroll-img-${Math.floor((count - 1) / 6) * 6}`
    const messages = Array.from({ length: count }, (_, index) => ({
      ...template,
      id: `$scroll-img-${index}`,
      body: index % 6 === 0 ? '[https://www.instagram.com/reel/example/]' : `Message ${index}`,
      mediaUri: index % 6 === 0 ? `mxc://example.org/img-${index}` : '',
      mediaType: index % 6 === 0 ? 'm.image' : '',
      mediaMime: index % 6 === 0 ? 'image/png' : '',
      mediaSize: index % 6 === 0 ? 152576 : 0,
      mediaWidth: index % 6 === 0 ? 720 : 0,
      mediaHeight: index % 6 === 0 ? 1280 : 0,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 1,
    }))
    service.History.mockResolvedValueOnce({ ...history, messages, before: 0, hasMore: false })
    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector(`[data-event-id="${lastImageID}"] .media-frame.is-image`)).not.toBeNull(), { timeout: 5000 })

    // Scroll to the top, then scroll down past the first image, then back so it is partially clipped at the top edge.
    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    const firstAttachment = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('[data-event-id="$scroll-img-0"] .message-attachment')
      expect(element).not.toBeNull()
      expect(element!.querySelector('.media-frame.is-image')).not.toBeNull()
      return element!
    }, { timeout: 5000 })
    const topClipTarget = firstAttachment.getBoundingClientRect().top - timeline.getBoundingClientRect().top + timeline.scrollTop + 120

    timeline.scrollTop = timeline.scrollHeight - timeline.clientHeight
    fireEvent.scroll(timeline)
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

    timeline.scrollTop = topClipTarget
    fireEvent.scroll(timeline)
    await waitFor(() => {
      const attachment = container.querySelector<HTMLElement>('[data-event-id="$scroll-img-0"] .message-attachment')
      expect(attachment).not.toBeNull()
      expect(attachment!.querySelector('.media-frame.is-image')).not.toBeNull()
      expect(attachment!.querySelector('.media-placeholder-card')).toBeNull()
    }, { timeout: 5000 })
  })

})
