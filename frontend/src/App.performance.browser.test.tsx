import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { page } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import type { Room } from '../bindings/mychat/desktop/models.js'
import { service } from './appBrowserMocks'
import { captureScreenshot, installAppBrowserCleanup, renderApp } from './appBrowserHarness'
import { LOW_SPEC_TIMELINE_KEEP_COUNT, TIMELINE_KEEP_COUNT } from './appConstants'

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

describe('browser smoke: performance', () => {
  it.each([
    { zoom: 75, lowSpec: false },
    { zoom: 100, lowSpec: false },
    { zoom: 125, lowSpec: false },
    { zoom: 100, lowSpec: true },
  ])('fills the visible timeline while scrolling at $zoom percent zoom (low-spec: $lowSpec)', async ({ zoom, lowSpec }) => {
    await page.viewport(1100, 900)
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, preferences: { ...snapshot.preferences, 'appearance.zoom': String(zoom), 'appearance.low_spec_mode': lowSpec } })
    const history = await service.History()
    const template = history.messages[0]
    const historyMessages = Array.from({ length: 1000 }, (_, index) => ({
      ...template,
      id: `$coverage-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: Array.from({ length: index % 4 + 1 }, () => `Visible history message ${index}.`).join('\n'),
      timestamp: template.timestamp + index * 1000,
      timelineCursor: index + 1,
    }))
    service.History.mockResolvedValueOnce({ ...history, messages: historyMessages })
    // Scrolling to the trimmed top requests the next older page; an empty page keeps the retained rows as the first rows.
    service.History.mockResolvedValueOnce({ ...history, messages: [], before: 0, hasMore: false })
    const { container } = renderApp()
    await waitFor(() => {
      const tail = container.querySelector('[data-event-id="$coverage-999"]')
      expect(tail).not.toBeNull()
      expect(getComputedStyle(tail!).visibility).toBe('visible')
    }, { timeout: 15000 })
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const retainedStart = historyMessages.length - (lowSpec ? LOW_SPEC_TIMELINE_KEEP_COUNT : TIMELINE_KEEP_COUNT)
    const timeline = screen.getByRole('region', { name: 'Message timeline' })
    let previousFirstIndex = -1
    for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
      let settledFirstIndex = -1
      timeline.scrollTop = (timeline.scrollHeight - timeline.clientHeight) * fraction
      fireEvent.scroll(timeline)
      await waitFor(() => {
        const viewport = timeline.getBoundingClientRect()
        const visibleRows = Array.from(timeline.querySelectorAll<HTMLElement>('.message-row'))
          .filter((row) => {
            const bounds = row.getBoundingClientRect()
            return getComputedStyle(row).visibility === 'visible' && bounds.bottom > viewport.top && bounds.top < viewport.bottom
          })
        expect(visibleRows.length).toBeGreaterThan(2)
        expect(visibleRows[0].getBoundingClientRect().top - viewport.top).toBeLessThanOrEqual(fraction === 0 ? 80 : 8)
        expect(viewport.bottom - visibleRows[visibleRows.length - 1].getBoundingClientRect().bottom).toBeLessThanOrEqual(60)
        const firstIndex = historyMessages.findIndex((message) => message.id === visibleRows[0].dataset.eventId)
        const lastIndex = historyMessages.findIndex((message) => message.id === visibleRows[visibleRows.length - 1].dataset.eventId)
        expect(firstIndex).toBeGreaterThan(previousFirstIndex)
        if (fraction === 0) expect(firstIndex).toBe(retainedStart)
        if (fraction === 1) expect(lastIndex).toBe(historyMessages.length - 1)
        else expect(lastIndex).toBeLessThan(historyMessages.length - 1)
        expect(Math.abs(visibleRows[0].getBoundingClientRect().height / visibleRows[0].offsetHeight - 1)).toBeLessThan(0.05)
        expect(parseFloat(getComputedStyle(visibleRows[0].querySelector('.message-body')!).fontSize)).toBeCloseTo((14 * zoom) / 100, 1)
        for (let index = 1; index < visibleRows.length; index++) {
          expect(visibleRows[index].getBoundingClientRect().top - visibleRows[index - 1].getBoundingClientRect().bottom).toBeLessThanOrEqual(20)
        }
        expect(timeline.querySelectorAll('.message-row').length).toBeLessThan(200)
        settledFirstIndex = firstIndex
      }, { timeout: 5000 })
      previousFirstIndex = settledFirstIndex
    }
    await waitFor(() => expect(service.History).toHaveBeenLastCalledWith('!browser-smoke:example.org', retainedStart + 1))
    if (!lowSpec) await captureScreenshot({ path: `../.vitest/ui/timeline-scroll-coverage-${zoom}.png` })
  })

  it.each([
    { width: 760, count: 4 },
    { width: 2048, count: 4 },
    { width: 760, count: 1000 },
    { width: 2048, count: 1000 },
  ])('aligns incoming and outgoing messages across the timeline at $width pixels with $count messages', async ({ width, count }) => {
    await page.viewport(width, 780)
    const history = await service.History()
    const template = history.messages[0]
    service.History.mockResolvedValueOnce({
      ...history, messages: Array.from({ length: count }, (_, index) => ({
        ...template,
        id: `$alignment-${index}`,
        own: index % 2 === 1,
        sender: index % 2 === 1 ? '@me:example.org' : template.sender,
        body: 'A conversation should use both sides of the available timeline.',
        timestamp: template.timestamp + index * 1000,
        timelineCursor: index + 1,
      }))
    })
    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => {
      const outgoing = container.querySelector<HTMLElement>(`[data-event-id="$alignment-${count - 1}"] .message-body`)
      const incoming = container.querySelector<HTMLElement>(`[data-event-id="$alignment-${count - 2}"] .message-body`)
      expect(outgoing).not.toBeNull()
      expect(incoming).not.toBeNull()
      expect(getComputedStyle(outgoing!).visibility).toBe('visible')
      const bounds = timeline.getBoundingClientRect()
      const style = getComputedStyle(timeline)
      const right = bounds.right - parseFloat(style.paddingRight) - (timeline.offsetWidth - timeline.clientWidth)
      const left = bounds.left + parseFloat(style.paddingLeft)
      expect(Math.abs(outgoing!.getBoundingClientRect().right - right)).toBeLessThanOrEqual(2)
      expect(Math.abs(incoming!.getBoundingClientRect().left - left)).toBeLessThanOrEqual(2)
      expect(timeline.scrollWidth).toBeLessThanOrEqual(timeline.clientWidth)
    }, { timeout: 15000 })
    const tools = screen.getByRole('group', { name: 'Message tools' }).getBoundingClientRect()
    expect(tools.height).toBeLessThanOrEqual(160)
    if (width > 1000) {
      expect(container.querySelector('.composer')!.getBoundingClientRect().height).toBeLessThan(160)
    }
    expect(container.querySelector('.composer')!.scrollWidth).toBeLessThanOrEqual(container.querySelector('.composer')!.clientWidth)
    await captureScreenshot({ path: `../.vitest/ui/timeline-alignment-${width}-${count}.png` })
  })

  it.each([100, 500, 1000])('measures room lists with %i rooms without disturbing the conversation', async (count) => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    const rooms: Room[] = Array.from({ length: count }, (_, index) => ({
      ...snapshot.rooms[0],
      id: `!benchmark-room-${index}:example.org`,
      accountId: 'primary',
      name: `Room ${index + 1}`,
      preview: `Preview ${index + 1}`,
      lastEventAt: 1793447100000 + index * 1000,
      lastEventSeenAt: 0,
    }))
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, rooms })
    const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const commits: number[] = []
    const started = performance.now()
    const { container } = renderApp((_id, _phase, actualDuration) => commits.push(actualDuration))
    const roomList = await screen.findByRole('navigation', { name: 'Rooms' })
    const composer = await screen.findByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    await waitFor(() => expect(container.querySelectorAll('.room-button').length).toBeGreaterThan(0))
    await document.fonts.ready
    await paint()
    const renderMs = performance.now() - started
    fireEvent.change(composer, { target: { value: 'Warm draft' } })
    await paint()
    const historyCalls = service.History.mock.calls.length
    const trackedRoom = container.querySelector('.room-button')!
    const trackedMessage = container.querySelector('.message-row')!
    const roomRows = container.querySelectorAll('.room-button').length
    const nodes = container.querySelectorAll('*').length
    expect(roomRows).toBeGreaterThan(0)
    expect(roomRows).toBeLessThanOrEqual(Math.min(count, 100))
    const inputMs: number[] = []
    for (let sample = 0; sample < 5; sample++) {
      const inputStarted = performance.now()
      fireEvent.change(composer, { target: { value: `Draft ${sample}` } })
      await paint()
      inputMs.push(performance.now() - inputStarted)
      expect(trackedRoom.isConnected).toBe(true)
      expect(trackedMessage.isConnected).toBe(true)
    }
    const search = screen.getByRole('textbox', { name: 'Find a room' })
    const searchMs: number[] = []
    for (const query of ['Room 1', 'Room 10', 'Preview 99', 'no matching room', '']) {
      const searchStarted = performance.now()
      fireEvent.change(search, { target: { value: query } })
      await paint()
      searchMs.push(performance.now() - searchStarted)
      const expected = rooms.filter((room) => `${room.name} ${room.id} ${room.preview}`.toLowerCase().includes(query.toLowerCase())).length
      expect(container.querySelectorAll('.room-button').length === 0).toBe(expected === 0)
      expect(composer.value).toBe('Draft 4')
    }
    expect(service.History.mock.calls.length).toBe(historyCalls)
    expect(composer.value).toBe('Draft 4')
    expect(roomList.scrollWidth).toBeLessThanOrEqual(roomList.clientWidth)
    console.info('Room-list performance', JSON.stringify({
      rooms: count,
      roomRows,
      nodes,
      renderMs: Math.round(renderMs),
      inputMs: inputMs.map((value) => Math.round(value)),
      searchMs: searchMs.map((value) => Math.round(value)),
      maxCommitMs: Math.round(Math.max(...commits)),
    }))
  }, 60000)

  it('turns off decorative effects but keeps spinners and focus rings in low-spec mode', async () => {
    await page.viewport(1100, 900)
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, preferences: { ...snapshot.preferences, 'appearance.low_spec_mode': true } })
    renderApp()
    await waitFor(() => expect(document.documentElement.dataset.lowSpec).toBe('true'))

    const decorative = document.createElement('div')
    decorative.style.animation = 'screen-enter 300ms ease'
    decorative.style.backdropFilter = 'blur(8px)'
    decorative.style.boxShadow = '0 0 0 2px red'
    const spinner = document.createElement('div')
    spinner.className = 'loading-mark'
    const focusTarget = document.createElement('input')
    focusTarget.style.boxShadow = '0 0 0 2px red'
    document.body.append(decorative, spinner, focusTarget)
    try {
      focusTarget.focus()
      expect(getComputedStyle(decorative).animationName).toBe('none')
      expect(getComputedStyle(decorative).backdropFilter).toBe('none')
      expect(getComputedStyle(decorative).boxShadow).toBe('none')
      expect(getComputedStyle(spinner).animationName).toBe('spin')
      expect(getComputedStyle(focusTarget).boxShadow).not.toBe('none')
    } finally {
      decorative.remove()
      spinner.remove()
      focusTarget.remove()
      delete document.documentElement.dataset.lowSpec
    }
  })

  it('uses fewer room and message rows and loads image previews only on demand', async () => {
    const snapshot = await service.Snapshot()
    const rooms: Room[] = Array.from({ length: 60 }, (_, index) => ({
      ...snapshot.rooms[0],
      id: index === 0 ? snapshot.rooms[0].id : `!low-spec-${index}:example.org`,
      name: `Low-spec room ${index + 1}`,
    }))
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot, rooms,
      preferences: { ...snapshot.preferences, 'appearance.low_spec_mode': true, 'appearance.chat_wallpaper': 'Meadow', 'appearance.balanced_text': true },
    })
    const linkURL = 'https://example.org/low-spec-preview'
    const history = await service.History()
    const template = history.messages[0]
    const messages = Array.from({ length: 240 }, (_, index) => ({
      ...template,
      id: `$low-spec-${index}`,
      body: `Low-spec message ${index}.`,
      timestamp: template.timestamp + index * 1000,
      timelineCursor: index + 1,
    }))
    messages.push(
      { ...template, id: '$image', body: 'photo.png', mediaUri: 'mxc://example.org/photo', mediaType: 'm.image', mediaMime: 'image/png', timelineCursor: 241, timestamp: template.timestamp + 240_000 },
      { ...template, id: '$link', body: linkURL, timelineCursor: 242, timestamp: template.timestamp + 241_000 },
    )
    service.History.mockResolvedValueOnce({ ...history, messages })
    service.URLPreview.mockClear()
    service.SetBooleanPreference.mockClear()
    service.RestartApp.mockClear()
    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    const roomList = screen.getByRole('navigation', { name: 'Rooms' })
    const link = await within(timeline).findByRole('link', { name: linkURL })
    expect(link.getAttribute('href')).toBe(linkURL)
    expect(service.URLPreview).not.toHaveBeenCalled()
    expect(container.querySelector('.local-ai-chat')).toBeNull()
    const lowSpecMessageRows = timeline.querySelectorAll('.message-row').length
    expect(roomList.querySelectorAll('.room-button').length).toBeLessThan(30)
    expect(timeline.querySelector('.media-preview')).toBeNull()
    expect(getComputedStyle(timeline).backgroundImage).toBe('none')

    fireEvent.click(await within(timeline).findByRole('button', { name: 'Open image photo.png' }, { timeout: 5000 }))
    const viewer = screen.getByRole('dialog', { name: 'Preview photo.png' })
    const encodedRoom = encodeURIComponent(rooms[0].id)
    expect(within(viewer).getByRole('img', { name: 'photo.png' }).getAttribute('src')).toBe(`/media/matrix/${encodedRoom}/%24image`)
    fireEvent.error(within(viewer).getByRole('img', { name: 'photo.png' }))
    expect(within(viewer).getByRole('img', { name: 'photo.png' }).getAttribute('src')).toBe(`/media/matrix/${encodedRoom}/%24image?size=preview`)
    fireEvent.error(within(viewer).getByRole('img', { name: 'photo.png' }))
    expect(within(viewer).getByRole('img', { name: 'photo.png' }).getAttribute('src')).toBe('/media/mxc/example.org/photo')
    fireEvent.error(within(viewer).getByRole('img', { name: 'photo.png' }))
    expect(within(viewer).getByRole('alert').textContent).toBe('This image could not be loaded.')
    fireEvent.click(within(viewer).getByRole('button', { name: 'Retry image' }))
    expect(within(viewer).getByRole('img', { name: 'photo.png' }).getAttribute('src')).toBe(`/media/matrix/${encodedRoom}/%24image?reload=1`)
    expect(within(viewer).getByRole('button', { name: 'Download' })).toBeTruthy()
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close image preview' }))
    expect(timeline.querySelector('.media-preview')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    fireEvent.click(within(settings).getByRole('tab', { name: 'Appearance' }))
    expect(within(settings).queryByRole('button', { name: /Restart Pinger/i })).toBeNull()
    const toggle = within(settings).getByRole('checkbox', { name: 'Low-spec mode' })
    fireEvent.click(toggle)
    expect(service.SetBooleanPreference).toHaveBeenLastCalledWith('appearance.low_spec_mode', false)
    const restartButton = await within(settings).findByRole('button', { name: /Restart Pinger/i })
    fireEvent.click(restartButton)
    expect(service.RestartApp).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(roomList.querySelectorAll('.room-button')).toHaveLength(rooms.length)
      expect(service.URLPreview).toHaveBeenCalledWith(linkURL)
      expect(getComputedStyle(timeline).backgroundImage).not.toBe('none')
      expect(container.querySelector('.app-shell')?.getAttribute('data-balanced-text')).toBe('true')
      expect(container.querySelector('.local-ai-chat')).not.toBeNull()
      expect(timeline.querySelectorAll('.message-row').length).toBeGreaterThan(lowSpecMessageRows)
    })
    const normalMessageRows = timeline.querySelectorAll('.message-row').length
    fireEvent.click(toggle)
    expect(service.SetBooleanPreference).toHaveBeenLastCalledWith('appearance.low_spec_mode', true)
    await waitFor(() => {
      expect(timeline.querySelectorAll('.message-row').length).toBeLessThan(normalMessageRows)
      expect(roomList.querySelectorAll('.room-button').length).toBeLessThan(30)
      expect(within(timeline).getByRole('button', { name: 'Open image photo.png' })).toBeTruthy()
      expect(container.querySelector('.local-ai-chat')).toBeNull()
      expect(within(settings).queryByRole('button', { name: /Restart Pinger/i })).toBeNull()
    }, { timeout: 5000 })
    fireEvent.click(within(settings).getByRole('button', { name: 'Close settings' }))
    roomList.scrollTop = roomList.scrollHeight
    fireEvent.scroll(roomList)
    await waitFor(() => expect(roomList.querySelector('[data-room-index="59"]')).not.toBeNull())
  })

  it('minimizes in-memory room and message rows in low-RAM disk cache mode', async () => {
    const snapshot = await service.Snapshot()
    const rooms: Room[] = Array.from({ length: 40 }, (_, index) => ({
      ...snapshot.rooms[0],
      id: index === 0 ? snapshot.rooms[0].id : `!disk-cache-${index}:example.org`,
      name: `Disk-cache room ${index + 1}`,
    }))
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      rooms,
      preferences: { ...snapshot.preferences, 'storage.disk_cache_mode': true },
    })
    const history = await service.History()
    const template = history.messages[0]
    const messages = Array.from({ length: 120 }, (_, index) => ({
      ...template,
      id: `$disk-cache-${index}`,
      body: `Disk-cache message ${index}.`,
      timestamp: template.timestamp + index * 1000,
      timelineCursor: index + 1,
    }))
    service.History.mockResolvedValueOnce({ ...history, messages })
    service.SetBooleanPreference.mockClear()

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    const roomList = screen.getByRole('navigation', { name: 'Rooms' })
    await waitFor(() => {
      expect(document.documentElement.dataset.diskCache).toBe('true')
      expect(timeline.getAttribute('data-virtualized')).toBe('true')
      expect(roomList.querySelectorAll('.room-button').length).toBeLessThan(25)
      expect(container.querySelector('.local-ai-chat')).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    fireEvent.click(within(settings).getByRole('tab', { name: 'Appearance' }))
    const toggle = within(settings).getByRole('checkbox', { name: 'Low-RAM disk cache mode' }) as HTMLInputElement
    expect(toggle.checked).toBe(true)
    fireEvent.click(toggle)
    expect(service.SetBooleanPreference).toHaveBeenLastCalledWith('storage.disk_cache_mode', false)
    await waitFor(() => {
      expect(document.documentElement.dataset.diskCache).toBe('false')
      expect(roomList.querySelectorAll('.room-button')).toHaveLength(rooms.length)
      expect(within(settings).getByRole('button', { name: /Restart Pinger/i })).toBeTruthy()
    })
  })

})
