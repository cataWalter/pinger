import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { page } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import { LanguageTutorService } from '../bindings/mychat/desktop'
import { contrastRatio } from './accent'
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

// openTutorDraft types a draft, opens Language Tutor on it, and waits for the correction to render.
async function openTutorDraft(width: number, height: number, preferences: Record<string, string> = {}) {
  const user = userEvent.setup()
  await page.viewport(width, height)
  const snapshot = await service.Snapshot()
  service.Snapshot.mockResolvedValueOnce({ ...snapshot, rooms: [{ ...snapshot.rooms[0], name: 'Nora Bennett' }], preferences: { ...snapshot.preferences, 'ai.endpoint': 'http://localhost:11434', ...preferences } })
  vi.mocked(LanguageTutorService.Analyze).mockResolvedValueOnce({ detected_language: 'it', corrected_text: 'Merhaba, nasılsın?', translation: '', grammar_notes: [], vocabulary: [], text_to_insert: '' })
  renderApp()
  const roomList = await screen.findByRole('navigation', { name: 'Rooms' })
  await user.click(await within(roomList).findByRole('button', { name: /Nora Bennett/ }))
  await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Ciao, come stai? Spero che tu stia bene oggi.')
  await user.click(within(screen.getByRole('group', { name: 'AI tools' })).getByRole('button', { name: 'Analyze draft with Language Tutor' }))
  const dialog = await screen.findByRole('dialog', { name: 'Tutor this draft' })
  await waitFor(() => expect(within(dialog).getByText('Merhaba, nasılsın?')).toBeTruthy())
  await document.fonts.ready
  await settleSurfaces()
  return dialog
}

describe('browser smoke: chat layout', () => {
  it.each([
    [390, 844, 100, 'Light', false],
    [760, 600, 125, 'Dark', false],
    [1440, 900, 100, 'Light', true],
  ] as const)('keeps the refreshed chat view readable at %i x %i and %i percent zoom in %s', async (width, height, zoom, theme, oneLine) => {
    const user = userEvent.setup()
    await page.viewport(width, height)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    const historyImplementation = service.History.getMockImplementation()!
    const conversation = [
      [false, 'Found a lovely place for Saturday.'],
      [false, 'Small tables, good coffee, and a terrace by the water.'],
      [true, 'That sounds perfect.'],
      [true, 'Shall we go after the market?'],
      [false, 'Yes! I can be there around 11.'],
      [false, 'I saved the address for us.'],
      [true, 'See you there.'],
    ] as const
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, rooms: [{ ...snapshot.rooms[0], name: 'Nora Bennett', topic: 'Coffee, markets, and weekend plans' }], preferences: { 'appearance.theme': theme, 'appearance.zoom': String(zoom), 'appearance.font_size': zoom === 125 ? 'Large' : 'Medium' } })
    service.History.mockResolvedValue({
      ...history, messages: conversation.map(([own, body], index) => ({
        ...history.messages[index === 1 ? 1 : 0], id: `$chat-preview-${index}`, own, body,
        sender: own ? '@me:example.org' : '@nora:example.org', senderName: own ? 'Me' : 'Nora Bennett',
        timestamp: history.messages[0].timestamp + index * 20000, timelineCursor: index + 1,
        replyToEventId: index === 6 ? '$chat-preview-4' : '', replyToSender: index === 6 ? 'Nora Bennett' : '', replyToPreview: index === 6 ? conversation[4][1] : '',
      }))
    })
    try {
      const { container } = renderApp()
      const roomList = await screen.findByRole('navigation', { name: 'Rooms' })
      await user.click(await within(roomList).findByRole('button', { name: /Nora Bennett/ }))
      await screen.findByText('See you there.')
      await document.fonts.ready
      await settleSurfaces()
      const draft = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
      await user.type(draft, 'I will bring my camera.')
      const toolButtons = Array.from(container.querySelectorAll<HTMLElement>('.composer-tool-button'))
      if (oneLine) {
        expect(new Set(toolButtons.map((button) => Math.round(button.getBoundingClientRect().top))).size).toBe(1)
        expect(new Set(toolButtons.map((button) => Math.round(button.getBoundingClientRect().bottom))).size).toBe(1)
        const headerActions = screen.getByRole('group', { name: 'Room controls' })
        const headerButtons = within(headerActions).getAllByRole('button')
        expect(new Set(headerButtons.map((button) => Math.round(button.getBoundingClientRect().top))).size).toBe(1)
        expect(new Set(headerButtons.map((button) => Math.round(button.getBoundingClientRect().bottom))).size).toBe(1)
        expect(getComputedStyle(screen.getByRole('button', { name: 'Room actions' })).backgroundColor).toBe(getComputedStyle(screen.getByRole('button', { name: 'Search messages' })).backgroundColor)
      }
      expect(screen.queryByRole('toolbar', { name: 'Formatting' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Formatting' })).toBeTruthy()
      expect(draft.value).toBe('I will bring my camera.')
      const composer = container.querySelector<HTMLElement>('.composer')!
      const composerBounds = composer.getBoundingClientRect()
      if (oneLine) {
        const timeline = screen.getByRole('region', { name: 'Message timeline' })
        const incoming = timeline.querySelector('.message-row:not(.is-own)')!.getBoundingClientRect()
        const outgoing = timeline.querySelector('.message-row.is-own')!.getBoundingClientRect()
        expect(composerBounds.width).toBeLessThanOrEqual(940)
        expect(Math.abs(incoming.left - composerBounds.left)).toBeLessThanOrEqual(2)
        expect(Math.abs(outgoing.right - composerBounds.right)).toBeLessThanOrEqual(2)
      }
      expect(composerBounds.left).toBeGreaterThanOrEqual(0)
      expect(composerBounds.right).toBeLessThanOrEqual(width + 1)
      expect(composerBounds.bottom).toBeLessThanOrEqual(height + 1)
      expect(composer.scrollWidth).toBeLessThanOrEqual(composer.clientWidth)
      const aiButtons = within(screen.getByRole('group', { name: 'AI tools' })).getAllByRole('button')
      for (const button of aiButtons) expect(button.querySelector<HTMLElement>('.composer-tool-caption')!.getBoundingClientRect().width).toBeGreaterThan(0)
      if (oneLine) {
        const attachCaption = screen.getByRole('button', { name: 'Attach file' }).querySelector('.composer-tool-caption')!
        expect(attachCaption.getBoundingClientRect().width).toBe(0)
      }
      const controls = [...['Attach file', 'Emoji picker', 'Record voice note', 'Record video message', 'Send message'].map((name) => screen.getByRole('button', { name })), ...aiButtons]
      for (const control of controls) {
        const bounds = control.getBoundingClientRect()
        expect(bounds.width).toBeGreaterThanOrEqual(32)
        expect(bounds.height).toBeGreaterThanOrEqual(32)
        expect(bounds.left).toBeGreaterThanOrEqual(composerBounds.left)
        expect(bounds.right).toBeLessThanOrEqual(composerBounds.right)
        expect(bounds.top).toBeGreaterThanOrEqual(draft.getBoundingClientRect().bottom)
      }
      for (const button of aiButtons) {
        const bounds = button.getBoundingClientRect()
        const style = getComputedStyle(button)
        const contentTop = bounds.top + parseFloat(style.paddingTop)
        const contentBottom = bounds.bottom - parseFloat(style.paddingBottom)
        for (const part of Array.from(button.children) as HTMLElement[]) {
          if (getComputedStyle(part).display === 'none') continue
          const partBounds = part.getBoundingClientRect()
          expect(partBounds.top).toBeGreaterThanOrEqual(contentTop - 1)
          expect(partBounds.bottom).toBeLessThanOrEqual(contentBottom + 1)
          expect(partBounds.left).toBeGreaterThanOrEqual(bounds.left - 1)
          expect(partBounds.right).toBeLessThanOrEqual(bounds.right + 1)
        }
      }
      const bodies = Array.from(container.querySelectorAll<HTMLElement>('.timeline .message-body'))
      expect(bodies).toHaveLength(conversation.length)
      for (let index = 0; index < bodies.length; index++) {
        expect(parseFloat(getComputedStyle(bodies[index]).fontSize)).toBe(zoom === 125 ? 20 : 14)
        expect(bodies[index].scrollWidth).toBeLessThanOrEqual(bodies[index].clientWidth + 1)
        if (index > 0) expect(bodies[index].getBoundingClientRect().top).toBeGreaterThanOrEqual(bodies[index - 1].getBoundingClientRect().bottom + 3)
      }
      expect(container.querySelector('.reply-preview')?.textContent).toContain(conversation[4][1])
    } finally {
      service.History.mockImplementation(historyImplementation)
    }
  })

  it.each([
    [390, 844, 100, 'Light'],
    [760, 600, 125, 'Dark'],
    [1100, 780, 100, 'Light'],
  ] as const)('keeps exclusive room filters aligned with labels shown only on the active control at %i x %i and %i percent zoom in %s', async (width, height, zoom, theme) => {
    const user = userEvent.setup()
    await page.viewport(width, height)
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, rooms: snapshot.rooms.map((room) => ({ ...room, unanswered: room.needsReply })), preferences: { 'appearance.theme': theme, 'appearance.zoom': String(zoom), 'appearance.font_size': zoom === 125 ? 'Large' : 'Medium' } })
    renderApp()
    await screen.findByRole('button', { name: /Browser smoke room/ })
    await document.fonts.ready
    await settleSurfaces()
    const filters = screen.getByRole('group', { name: 'Filter rooms' })
    const filtersBounds = filters.getBoundingClientRect()
    const buttons = within(filters).getAllByRole('button')
    const initialBounds = buttons.map((button) => button.getBoundingClientRect())
    const searchInput = screen.getByRole('textbox', { name: 'Find a room' })
    const searchControl = searchInput.closest('.room-search')!
    const settingsButton = screen.getByRole('button', { name: 'Settings' })
    const searchBounds = searchControl.getBoundingClientRect()
    const settingsBounds = settingsButton.getBoundingClientRect()
    expect(filtersBounds.right).toBeLessThanOrEqual(width + 1)
    expect(Math.abs(searchBounds.top - filtersBounds.top)).toBeLessThanOrEqual(2)
    expect(Math.abs(settingsBounds.top - filtersBounds.top)).toBeLessThanOrEqual(2)
    expect(filtersBounds.left).toBeGreaterThanOrEqual(searchBounds.right - 1)
    expect(settingsBounds.left).toBeGreaterThanOrEqual(filtersBounds.right - 1)
    expect(settingsBounds.right).toBeLessThanOrEqual(width + 1)
    expect(filters.scrollWidth).toBeLessThanOrEqual(filters.clientWidth + 1)
    expect(buttons).toHaveLength(6)
    expect(filters.querySelector('.filter-count')?.textContent).toBe('1')
    for (const button of buttons) {
      const buttonBounds = button.getBoundingClientRect()
      const label = button.querySelector<HTMLElement>('.filter-label')!
      const symbol = button.querySelector<HTMLElement>('.filter-symbol')!
      const active = button.getAttribute('aria-pressed') === 'true'
      // Hidden labels are 1px (about 1.25px under 125 percent zoom); active labels show their text.
      expect(label.getBoundingClientRect().width > 4).toBe(active)
      if (active) expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1)
      expect(button.getAttribute('aria-label')).toBeTruthy()
      expect(button.getAttribute('title')).toBeTruthy()
      expect(buttonBounds.height).toBeGreaterThanOrEqual(28)
      expect(buttonBounds.left).toBeGreaterThanOrEqual(filtersBounds.left - 1)
      expect(buttonBounds.right).toBeLessThanOrEqual(filtersBounds.right + 1)
      expect(symbol.getBoundingClientRect().bottom).toBeLessThanOrEqual(buttonBounds.bottom)
      const badge = button.querySelector('.filter-count')
      if (badge) {
        const badgeBounds = badge.getBoundingClientRect()
        expect(Math.abs(badgeBounds.right - buttonBounds.right)).toBeLessThanOrEqual(6)
        expect(Math.abs(badgeBounds.top - buttonBounds.top)).toBeLessThanOrEqual(6)
      }
    }
    for (const name of ['Unanswered rooms', 'Needs reply', 'Favorite rooms', 'Archived rooms', 'AI chats', 'All']) {
      const button = within(filters).getByRole('button', { name })
      await user.click(button)
      expect(button.getAttribute('aria-pressed')).toBe('true')
      expect(filters.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1)
      expect(filters.getBoundingClientRect().right).toBeLessThanOrEqual(width + 1)
      buttons.forEach((category, index) => {
        expect(Math.abs(category.getBoundingClientRect().height - initialBounds[index].height)).toBeLessThanOrEqual(1)
      })
    }
    await user.click(within(filters).getByRole('button', { name: 'Needs reply' }))
    await user.click(searchInput)
    expect(searchControl.getBoundingClientRect().width).toBeGreaterThan(searchBounds.width + 20)
    expect(Math.abs(searchControl.getBoundingClientRect().top - settingsButton.getBoundingClientRect().top)).toBeLessThanOrEqual(2)
    await user.keyboard('{Escape}')
    expect(document.activeElement).not.toBe(searchInput)
  })

  it.each([
    [390, 844, 100],
    [760, 600, 125],
    [1100, 780, 100],
  ])('keeps AI shortcuts bounded without automatic text suggestions at %i x %i and %i percent zoom', async (width, height, zoom) => {
    const user = userEvent.setup()
    await page.viewport(width, height)
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, preferences: { 'ai.endpoint': 'http://localhost:8080', 'appearance.zoom': String(zoom), 'appearance.font_size': zoom === 125 ? 'Large' : 'Medium' } })
    renderApp()
    const roomButton = await screen.findByRole('button', { name: /Browser smoke room/ })
    if (width < 521) await user.click(roomButton)
    const composer = await screen.findByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
    await user.type(composer, 'I arrived')
    await new Promise<void>((resolve) => window.setTimeout(resolve, 500))
    expect(document.querySelector('.composer-ghost')).toBeNull()
    expect(service.AIComplete).not.toHaveBeenCalled()
    expect(composer.value).toBe('I arrived')

    const aiTools = screen.getByRole('group', { name: 'AI tools' })
    await document.fonts.ready
    await settleSurfaces()
    const bounds = aiTools.getBoundingClientRect()
    expect(aiTools.querySelector('.composer-ai-shortcut-prefix')?.textContent).toMatch(/^(?:⌘⇧|Ctrl\+Shift)$/)
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width + 1)
    expect(bounds.top).toBeGreaterThanOrEqual(0)
    expect(bounds.bottom).toBeLessThanOrEqual(height + 1)
    const aiButtons = within(aiTools).getAllByRole('button')
    expect(aiButtons).toHaveLength(7)
    for (const button of aiButtons) {
      const buttonBounds = button.getBoundingClientRect()
      expect(buttonBounds.left).toBeGreaterThanOrEqual(bounds.left)
      expect(buttonBounds.right).toBeLessThanOrEqual(bounds.right + 1)
      expect(button.getAttribute('aria-keyshortcuts')).toContain('Control+Shift+')
      expect(button.getAttribute('aria-keyshortcuts')).toContain('Meta+Shift+')
      expect(button.getAttribute('title')).toMatch(/\((?:⌘⇧|Ctrl\+Shift\+)[A-Z]\)$/)
      expect(getComputedStyle(button.querySelector('.composer-tool-shortcut')!, '::after').content.replace(/"/g, '')).toMatch(/^[A-Z]$/)
      const label = button.querySelector('.composer-tool-caption')!.getBoundingClientRect()
      const icon = button.querySelector('svg')!.getBoundingClientRect()
      if (width === 1100) {
        expect(icon.right).toBeLessThan(label.left)
        const captionGroup = button.querySelector('.composer-tool-caption-group')!.getBoundingClientRect()
        const iconCenter = (icon.top + icon.bottom) / 2
        const captionCenter = (captionGroup.top + captionGroup.bottom) / 2
        const buttonCenter = (buttonBounds.top + buttonBounds.bottom) / 2
        expect(Math.abs(iconCenter - captionCenter)).toBeLessThanOrEqual(1.5)
        expect(Math.abs(iconCenter - buttonCenter)).toBeLessThanOrEqual(1.5)
        expect(buttonBounds.height).toBeLessThanOrEqual(34)
      } else {
        expect(icon.bottom).toBeLessThan(label.top)
        expect(buttonBounds.height).toBeLessThanOrEqual(42)
      }
    }
    // Single-row pill matches the 36px send button; compact widths stack into a 2-row grid without wrapping to a third row.
    expect(bounds.height).toBeLessThanOrEqual(width === 1100 ? 38 : 92)
  })

  it('moves room details and chat languages into the room menu on phone widths', async () => {
    const user = userEvent.setup()
    await page.viewport(390, 844)
    renderApp()
    await user.click(await screen.findByRole('button', { name: /Browser smoke room/ }))
    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('button', { name: 'Room details' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Chat languages' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Room actions' }))
    expect(screen.getByRole('menuitem', { name: 'Room details' })).toBeTruthy()
    await user.click(screen.getByRole('menuitem', { name: 'Chat languages' }))
    const languages = await screen.findByRole('dialog', { name: 'Chat language settings' })
    await settleSurfaces()
    const header = document.querySelector('.conversation-header')!.getBoundingClientRect()
    const bounds = languages.getBoundingClientRect()
    expect(bounds.left).toBeGreaterThanOrEqual(header.left)
    expect(bounds.right).toBeLessThanOrEqual(header.right)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chat language settings' })).toBeNull())
  })

  it.each([
    [1100, 780],
    [390, 844],
  ] as const)('keeps the Language Tutor draft editor and correction inside the viewport at %i x %i', async (width, height) => {
    const dialog = await openTutorDraft(width, height)
    const dialogBounds = dialog.getBoundingClientRect()
    const editor = dialog.querySelector<HTMLElement>('.language-tutor-editor')!
    const editorBounds = editor.getBoundingClientRect()
    const contentBounds = dialog.querySelector('.language-tutor-content')!.getBoundingClientRect()
    expect(dialogBounds.left).toBeGreaterThanOrEqual(-1)
    expect(dialogBounds.right).toBeLessThanOrEqual(width + 1)
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth + 1)
    expect(within(editor).getByRole('textbox', { name: 'Your text' }).getBoundingClientRect().right).toBeLessThanOrEqual(editorBounds.right + 1)
    if (width > 760) {
      expect(dialogBounds.width).toBeLessThanOrEqual(481)
    }
    expect(contentBounds.top).toBeGreaterThanOrEqual(editorBounds.bottom - 1)
  })

  it.each([
    [1100, 780],
    [390, 844],
  ] as const)('keeps Check in the Language Tutor editor and the footer actions readable at %i x %i', async (width, height) => {
    const dialog = await openTutorDraft(width, height)
    const dialogBounds = dialog.getBoundingClientRect()
    const editor = dialog.querySelector<HTMLElement>('.language-tutor-editor')!
    const footer = dialog.querySelector<HTMLElement>('.language-tutor-footer')!
    expect(within(editor).getByRole('button', { name: 'Check' })).toBeTruthy()
    expect(within(footer).queryByRole('button', { name: 'Check' })).toBeNull()
    const keep = within(footer).getByRole('button', { name: 'Keep my draft' }).getBoundingClientRect()
    const replace = within(footer).getByRole('button', { name: 'Replace draft with Turkish' }).getBoundingClientRect()
    for (const bounds of [keep, replace]) {
      expect(bounds.left).toBeGreaterThanOrEqual(dialogBounds.left)
      expect(bounds.right).toBeLessThanOrEqual(dialogBounds.right + 1)
      expect(bounds.height).toBeLessThanOrEqual(41)
    }
    if (width > 480) {
      expect(Math.abs(keep.top - replace.top)).toBeLessThanOrEqual(1)
      expect(keep.right).toBeLessThanOrEqual(replace.left)
    } else {
      expect(keep.bottom).toBeLessThanOrEqual(replace.top)
    }
  })

  it('fills the Language Tutor primary action with the accent in dark theme', async () => {
    const dialog = await openTutorDraft(1100, 780, { 'appearance.theme': 'Dark' })
    const footer = dialog.querySelector<HTMLElement>('.language-tutor-footer')!
    const keep = getComputedStyle(within(footer).getByRole('button', { name: 'Keep my draft' }))
    const replace = getComputedStyle(within(footer).getByRole('button', { name: 'Replace draft with Turkish' }))
    expect(replace.backgroundColor).not.toBe(keep.backgroundColor)
    expect(contrastRatio(rgbHex(replace.color), rgbHex(replace.backgroundColor))).toBeGreaterThanOrEqual(4.5)
  })

})
