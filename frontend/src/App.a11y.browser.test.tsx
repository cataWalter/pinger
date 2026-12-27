import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { page, userEvent } from 'vitest/browser'
import axe, { type AxeResults, type Result } from 'axe-core'
import { describe, expect, it, vi } from 'vitest'
import { service } from './appBrowserMocks'
import { installAppBrowserCleanup, renderApp, rgbHex, settleSurfaces } from './appBrowserHarness'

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

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const BLOCKING_IMPACTS = new Set(['serious', 'critical'])

function blockingViolations(results: AxeResults): Result[] {
  return results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ''))
}

function describeViolations(violations: Result[]) {
  return violations
    .map((violation) => [
      `${violation.id} (${violation.impact}): ${violation.help}`,
      ...violation.nodes.slice(0, 5).map((node) => `  ${node.target.join(' ')} ${node.html.slice(0, 200)}`),
    ].join('\n'))
    .join('\n')
}

describe('accessibility: workspace', () => {
  it('has no serious or critical WCAG 2.1 AA violations with pinned, favorite, unread, and muted rooms', async () => {
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      rooms: snapshot.rooms.map((room) => (room.id === '!release:example.org' ? { ...room, pinned: true } : room)),
    })
    renderApp()
    await screen.findByRole('button', { name: 'Room actions' })
    await settleSurfaces()

    const root = document.getElementById('root')
    if (!root) throw new Error('App root is missing')
    const results = await axe.run(root, { runOnly: { type: 'tag', values: WCAG_TAGS } })
    expect(describeViolations(blockingViolations(results))).toBe('')
  })

  it('draws borders and shadows with the dark theme values', async () => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, preferences: { 'appearance.theme': 'Dark' } })
    renderApp()
    await screen.findByText(/Perfect. Here is the checklist/)
    await settleSurfaces()

    const shell = document.querySelector('.app-shell')!
    const bubble = getComputedStyle(document.querySelector('.message-row:not(.is-own) .message-body')!)
    expect(rgbHex(bubble.borderTopColor)).toBe(getComputedStyle(shell).getPropertyValue('--line').trim())
    expect(bubble.boxShadow).toContain('0.36')
  })

  it('keeps the back button out of wide windows', async () => {
    await page.viewport(1100, 780)
    renderApp()
    await screen.findByRole('button', { name: 'Room actions' })
    expect(screen.queryByRole('button', { name: 'Back to rooms' })).toBeNull()
  })

  it('draws a single focus ring around each search box', async () => {
    await page.viewport(1100, 780)
    renderApp()
    const expectSingleRing = async (input: HTMLElement, box: string) => {
      input.focus()
      await settleSurfaces()
      expect.soft(getComputedStyle(input).outlineStyle, `${box} input outline`).toBe('none')
      expect(getComputedStyle(input.closest(box)!).boxShadow).not.toBe('none')
    }

    await expectSingleRing(await screen.findByRole('textbox', { name: 'Find a room' }), '.room-search')
    fireEvent.click(await screen.findByRole('button', { name: 'Search messages' }))
    await expectSingleRing(await screen.findByPlaceholderText('Search downloaded history'), '.message-search-form')
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    // Wait for the dialog's initial focus, so that it cannot take focus from the input.
    const close = await screen.findByRole('button', { name: 'Close settings' }, { timeout: 5000 })
    await waitFor(() => expect(document.activeElement).toBe(close))
    await expectSingleRing(await screen.findByRole('searchbox', { name: 'Search settings' }), '.settings-search')
  })

  it.each(['light', 'dark'])('keeps receipt details and keyboard focus visible in the %s theme', async (theme) => {
    await page.viewport(760, 600)
    const snapshot = await service.Snapshot()
    const sentAt = new Date(2026, 9, 20, 16, 40).getTime()
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      preferences: { 'appearance.theme': theme, 'appearance.time_24_hour': true },
      rooms: snapshot.rooms.map((room, index) => index === 0 ? {
        ...room, preview: 'I checked the keyboard focus.', lastEventId: '$answer', lastEventSender: snapshot.profile.userId, lastEventSeenAt: sentAt,
      } : room),
    })
    renderApp()
    const seen = await screen.findByRole('img', { name: 'Seen' })
    const roomButton = seen.closest('button')!
    const seenTime = roomButton.querySelector('.room-preview-seen-time')!
    expect(getComputedStyle(seenTime).visibility).toBe('hidden')
    expect(getComputedStyle(roomButton.querySelector('.room-meta')!).display).not.toBe('none')

    await page.getByRole('img', { name: 'Seen', exact: true }).hover()
    expect(getComputedStyle(seenTime).visibility).toBe('visible')
    expect(seenTime.textContent).toBe('Seen at 16:40')
    await page.getByRole('button', { name: 'Room actions' }).hover()
    await userEvent.keyboard('{Tab}')
    roomButton.focus()
    expect(getComputedStyle(seenTime).visibility).toBe('visible')
    expect(getComputedStyle(roomButton).outlineStyle).toBe('solid')

    fireEvent.contextMenu(roomButton, { clientX: 120, clientY: 165 })
    const menu = await screen.findByRole('menu')
    const items = within(menu).getAllByRole('menuitem')
    const lastItem = items[items.length - 1]
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(items[0], { key: 'ArrowUp' })
    expect(document.activeElement).toBe(lastItem)
    fireEvent.keyDown(lastItem, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(items[0], { key: 'Escape' })
    expect(document.activeElement).toBe(roomButton)

    const opener = screen.getByRole('button', { name: 'Room actions' })
    opener.focus()
    await userEvent.keyboard('{ArrowUp}')
    const actions = await screen.findByRole('menu', { name: 'Room actions' })
    const galleryItem = within(actions).getByRole('menuitem', { name: 'Media gallery' })
    galleryItem.focus()
    expect(getComputedStyle(galleryItem).outlineStyle).toBe('solid')
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: /Media in/ })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })
})
