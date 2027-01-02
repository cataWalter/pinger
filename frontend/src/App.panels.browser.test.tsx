import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { page } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import type { Invite } from '../bindings/mychat/desktop/models.js'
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

// The sidebar is transparent over the app shell's material, so read the first opaque background above an element.
function opaqueBackground(element: Element): string {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor
    if (color !== 'rgba(0, 0, 0, 0)') return color
  }
  throw new Error('No opaque background found above the element')
}

installAppBrowserCleanup()

describe('browser smoke: panels', () => {
  it('keeps media, quick switching, and private chat usable at minimum width', async () => {
    const user = userEvent.setup()
    await page.viewport(760, 600)
    renderApp()
    await screen.findByRole('button', { name: 'Room actions' })

    await user.click(screen.getByRole('button', { name: 'Room actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Media gallery' }))
    const gallery = await screen.findByRole('dialog', { name: 'Media in Browser smoke room' })
    await settleSurfaces()
    expect(gallery.getBoundingClientRect().bottom).toBeLessThanOrEqual(601)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Media in Browser smoke room' })).toBeNull())

    await user.keyboard('{Control>}k{/Control}')
    const switcher = await screen.findByRole('dialog', { name: 'Quick switcher' })
    await user.type(within(switcher).getByRole('textbox', { name: 'Search rooms' }), 'design')
    await user.keyboard('{Enter}')
    await screen.findByRole('heading', { name: 'Design review and accessibility working group' })
    expect(screen.getByRole('button', { name: 'Room actions' }).getBoundingClientRect().right).toBeLessThanOrEqual(761)

    await user.click(screen.getByRole('button', { name: 'AI chats' }))
    await user.click(screen.getByRole('button', { name: 'New private chat' }))
    const composer = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Message AI' })
    expect(screen.getByText('Local model')).toBeTruthy()
    const empty = getComputedStyle(screen.getByText('No private model chats yet'))
    expect(contrastRatio(rgbHex(empty.color), rgbHex(opaqueBackground(screen.getByText('No private model chats yet'))))).toBeGreaterThanOrEqual(4.5)
    expect(screen.getByRole('button', { name: 'Send to AI' }).getBoundingClientRect().bottom).toBeLessThanOrEqual(601)
    await user.click(screen.getByRole('button', { name: 'Explain a concept' }))
    expect(composer.value).toBe('Explain this concept simply, then give one practical example: ')
    expect(document.activeElement).toBe(composer)
    await page.viewport(1100, 780)
  })

  it('adapts the settings navigation and clears search before dismissing', async () => {
    const user = userEvent.setup()
    await page.viewport(1200, 820)
    renderApp()
    const opener = await screen.findByRole('button', { name: 'Settings' })
    await user.click(opener)
    // The dialog is lazy-loaded, and its first load can exceed the default wait.
    const settings = await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 5000 })
    const tabs = within(settings).getByRole('tablist')
    const panel = within(settings).getByRole('tabpanel')
    await settleSurfaces()
    expect(tabs.getAttribute('aria-orientation')).toBe('vertical')
    expect(tabs.getBoundingClientRect().right).toBeLessThanOrEqual(panel.getBoundingClientRect().left + 1)

    const general = within(tabs).getByRole('tab', { name: 'General' })
    general.focus()
    await user.keyboard('{ArrowDown}')
    const account = await within(tabs).findByRole('tab', { name: 'Account', selected: true })
    expect(document.activeElement).toBe(account)

    await page.viewport(760, 600)
    // Render frames after the resize so WebKit delivers the media query change before the assertion polls.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await waitFor(() => expect(tabs.getAttribute('aria-orientation')).toBe('horizontal'), { timeout: 5000 })
    expect(tabs.getBoundingClientRect().bottom).toBeLessThanOrEqual(panel.getBoundingClientRect().top + 1)
    await user.keyboard('/')
    const search = within(settings).getByRole<HTMLInputElement>('searchbox', { name: 'Search settings' })
    expect(document.activeElement).toBe(search)
    await user.type(search, 'unread')
    await user.keyboard('{Escape}')
    expect(search.value).toBe('')
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBe(settings)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })

  it('shows the local model and keeps AI chats separate from Matrix rooms', async () => {
    const user = userEvent.setup()
    await page.viewport(390, 844)
    renderApp()
    await user.click(await screen.findByRole('button', { name: 'AI chats' }))
    await user.click(await screen.findByRole('button', { name: 'New private chat' }))
    expect(await screen.findByText('Local model')).toBeTruthy()
    expect(screen.getByText('Not shared with Matrix rooms')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back to rooms' }).getBoundingClientRect().width).toBeGreaterThan(0)
  })

  it('renders a room and opens the snippet manager', async () => {
    const user = userEvent.setup()
    await page.viewport(1100, 780)
    renderApp()

    expect(await screen.findByRole('navigation', { name: 'Rooms' })).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'Browser smoke room' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    await user.click(within(settings).getByRole('tab', { name: 'Keyboard' }))
    await user.click(within(settings).getByRole('button', { name: 'Manage text snippets' }))

    const snippets = await screen.findByRole('dialog', { name: 'Text snippets' })
    expect(within(snippets).getByText('Say thanks')).toBeTruthy()
    expect(within(snippets).queryByText('Imported 1 snippet.')).toBeNull()
  })

  it.each([
    [390, 844],
    [760, 600],
    [1100, 780],
  ] as const)('keeps the thread panel inside %i x %i', async (width, height) => {
    const user = userEvent.setup()
    await page.viewport(width, height)
    const history = await service.History()
    const root = { ...history.messages[0], id: '$thread-root', body: 'Thread starter', threadRootId: '' }
    const replies = [
      { ...root, id: '$thread-one', body: 'First thread reply', timestamp: root.timestamp + 1_000, threadRootId: root.id },
      { ...root, id: '$thread-two', body: 'Second thread reply', timestamp: root.timestamp + 2_000, threadRootId: root.id },
    ]
    const threadPage = {
      ...history,
      messages: [root, ...replies, { ...root, id: '$thread-after', body: 'Main conversation continues', timestamp: root.timestamp + 3_000, threadRootId: '' }],
    }
    service.History.mockResolvedValueOnce(threadPage).mockResolvedValueOnce(threadPage)
    service.ThreadMessages.mockResolvedValueOnce([root, ...replies])
    const { container } = renderApp()

    await waitFor(() => expect(container.querySelector('[data-event-id="$thread-after"]')).not.toBeNull())
    const rooms = await screen.findByRole('navigation', { name: 'Rooms' })
    await user.click(within(rooms).getByRole('button', { name: /Browser smoke room/ }))
    await user.click(await screen.findByRole('button', { name: 'Open thread, 2 replies' }))
    const panel = await screen.findByRole('dialog', { name: '2 replies' })
    await within(panel).findByText('First thread reply')
    await settleSurfaces()
    const bounds = panel.getBoundingClientRect()
    expect(bounds.width).toBeGreaterThan(0)
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width + 1)
    expect(bounds.top).toBeGreaterThanOrEqual(0)
    expect(bounds.bottom).toBeLessThanOrEqual(height + 1)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width + 1)
    await user.click(within(panel).getByRole('button', { name: 'Close thread' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '2 replies' })).toBeNull())
  })

  it('docks the thread beside the conversation and keeps the conversation clickable', async () => {
    const user = userEvent.setup()
    await page.viewport(1280, 800)
    const history = await service.History()
    const root = { ...history.messages[0], id: '$dock-root', body: 'Docked starter', threadRootId: '' }
    const replies = [
      { ...root, id: '$dock-one', body: 'First docked reply', timestamp: root.timestamp + 1_000, threadRootId: root.id },
      { ...root, id: '$dock-two', body: 'Second docked reply', timestamp: root.timestamp + 2_000, threadRootId: root.id },
    ]
    const dockPage = {
      ...history,
      messages: [root, ...replies, { ...root, id: '$dock-after', body: 'Dock conversation continues', timestamp: root.timestamp + 3_000, threadRootId: '' }],
    }
    service.History.mockResolvedValueOnce(dockPage).mockResolvedValueOnce(dockPage)
    service.ThreadMessages.mockResolvedValueOnce([root, ...replies])
    const { container } = renderApp()

    await waitFor(() => expect(container.querySelector('[data-event-id="$dock-after"]')).not.toBeNull())
    const rooms = await screen.findByRole('navigation', { name: 'Rooms' })
    await user.click(within(rooms).getByRole('button', { name: /Browser smoke room/ }))
    await user.click(await screen.findByRole('button', { name: 'Open thread, 2 replies' }))
    const panel = await screen.findByRole('dialog', { name: '2 replies' })
    await within(panel).findByText('First docked reply')
    await settleSurfaces()

    const scrim = panel.closest<HTMLElement>('.dialog-scrim--docked')
    expect(scrim).not.toBeNull()
    expect(scrim && getComputedStyle(scrim).pointerEvents).toBe('none')
    const conversation = document.querySelector<HTMLElement>('.conversation')
    if (!conversation) throw new Error('conversation missing')
    const conversationBounds = conversation.getBoundingClientRect()
    const panelBounds = panel.getBoundingClientRect()
    expect(panelBounds.width).toBeCloseTo(380, 0)
    expect(panelBounds.right).toBeLessThanOrEqual(1280 + 1)
    expect(conversationBounds.right).toBeLessThanOrEqual(panelBounds.left + 1)
    const hit = document.elementFromPoint(conversationBounds.left + conversationBounds.width / 2, conversationBounds.top + conversationBounds.height / 2)
    expect(hit?.closest('.conversation')).not.toBeNull()

    await user.click(within(panel).getByRole('button', { name: 'Close thread' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '2 replies' })).toBeNull())
  })

  it.each([
    [390, 844],
    [760, 600],
    [1100, 780],
  ] as const)('keeps invitation actions visible at %i x %i', async (width, height) => {
    const user = userEvent.setup()
    await page.viewport(width, height)
    const snapshot = await service.Snapshot()
    const invite: Invite = {
      roomId: '!design-invite:example.org',
      name: 'Design review and accessibility working group',
      topic: '',
      avatar: '',
      inviter: '@morgan:example.org',
      inviterName: 'Morgan Lee',
      direct: false,
      invitedAt: 1,
    }
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, invites: [invite] })
    const { container } = renderApp()

    const invites = await screen.findByRole('region', { name: 'Invitations' })
    await settleSurfaces()
    const accept = within(invites).getByRole('button', { name: `Accept invitation to ${invite.name}` })
    const decline = within(invites).getByRole('button', { name: `Decline invitation to ${invite.name}` })
    for (const button of [accept, decline]) {
      const bounds = button.getBoundingClientRect()
      expect(bounds.width).toBeGreaterThan(0)
      expect(bounds.left).toBeGreaterThanOrEqual(0)
      expect(bounds.right).toBeLessThanOrEqual(width + 1)
    }
    expect(container.querySelector('.invite-row')?.scrollWidth).toBeLessThanOrEqual(container.querySelector('.invite-row')?.clientWidth ?? 0)
    await user.click(decline)
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Invitations' })).toBeNull())
    expect(service.DeclineInvite).toHaveBeenCalledWith(invite.roomId)
  })

  it.each([
    [390, 844],
    [760, 600],
    [1100, 780],
  ] as const)('keeps the unread jump usable at %i x %i', async (width, height) => {
    const user = userEvent.setup()
    await page.viewport(width, height)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    const room = snapshot.rooms[0]
    const unreadHistory = {
      ...history,
      messages: Array.from({ length: 30 }, (_, index) => ({
        ...history.messages[0],
        id: `$unread-${index}`,
        transactionId: '',
        body: `Unread timeline message ${index}`,
        timestamp: history.messages[0].timestamp + index * 1_000,
        timelineCursor: index + 1,
        own: false,
      })),
    }
    service.Snapshot.mockResolvedValueOnce({ ...snapshot, rooms: [{ ...room, unread: 30 }] })
    service.History.mockResolvedValueOnce(unreadHistory).mockResolvedValueOnce(unreadHistory)
    const { container } = renderApp()

    await waitFor(() => expect(container.querySelector('[data-event-id="$unread-29"]')).not.toBeNull())
    const rooms = await screen.findByRole('navigation', { name: 'Rooms' })
    expect(rooms.querySelector('.unread-count')?.textContent).toBe('30')
    await user.click(within(rooms).getByRole('button', { name: /Browser smoke room/ }))
    await screen.findByRole('region', { name: 'Message timeline' })
    await screen.findByRole('separator', { name: 'New messages' })
    const jump = await screen.findByRole('button', { name: '30 new messages' })
    const bounds = jump.getBoundingClientRect()
    expect(bounds.width).toBeGreaterThan(0)
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width + 1)
    expect(bounds.top).toBeGreaterThanOrEqual(0)
    expect(bounds.bottom).toBeLessThanOrEqual(height + 1)
    await user.click(jump)
    await waitFor(() => expect(document.activeElement?.getAttribute('data-event-id')).toBe('$unread-0'))
    expect(screen.queryByRole('button', { name: '30 new messages' })).toBeNull()
  })

  it('centers the local AI reading column and pads user bubbles with images', async () => {
    const user = userEvent.setup()
    await page.viewport(1360, 820)
    const snapshot = await service.Snapshot()
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      preferences: { ...snapshot.preferences, 'appearance.theme': 'OLED black', 'appearance.accent_color': 'Rose' },
    })
    service.ListLocalAIChats.mockResolvedValueOnce([
      { id: 'chat-ui', title: 'Takım Sunumu Hakkında', agentId: 'tutor', folderId: '', kind: 'chat', preview: '**Traduzione in Italiano:** "La presentazione del team"', unanswered: false, updatedAt: Date.now() - 60_000 },
      { id: 'chat-log', title: 'Gemma 4 Model Startup', agentId: '', folderId: '', kind: 'chat', preview: 'This is a terminal log showing llama-server loading locally.', unanswered: false, updatedAt: Date.now() - 3600_000 },
      { id: 'chat-think', title: '</think>**Origine della parola**', agentId: '', folderId: '', kind: 'chat', preview: '</think><attached_file># L\'origine della parola **"merak"**', unanswered: false, updatedAt: Date.now() - 86_400_000 },
    ])
    const samplePng = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12Ng+M+ACwAAfAAH/2y6pAAAAABJRU5ErkJggg=='
    service.LoadLocalAIChatMessages.mockResolvedValueOnce([
      {
        seq: 1,
        role: 'user',
        content: 'whats this about',
        status: 'complete',
        createdAt: 1,
        attachments: [{ name: 'terminal.png', kind: 'image', mediaType: 'image/png', data: samplePng, size: 128 }],
      },
      {
        seq: 2,
        role: 'assistant',
        content: 'This is a terminal log showing `llama-server` loading **Gemma-4-12B** locally.\n\n- **Software**: `llama.cpp` running on consumer hardware.\n- **Speculative Decoding**: uses `mtp-gemma-4-12b-it.gguf` as a draft model.',
        status: 'complete',
        createdAt: 2,
        attachments: [],
      },
    ])
    const { container } = renderApp()
    await user.click(await screen.findByRole('button', { name: 'AI chats' }))
    expect(screen.queryByText(/<\/think>/)).toBeNull()
    expect(await screen.findByText('Traduzione in Italiano: "La presentazione del team"')).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: /Takım Sunumu Hakkında/ }))

    const userBubble = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.local-ai-message.is-user')
      expect(el).not.toBeNull()
      return el!
    })
    const inner = container.querySelector<HTMLElement>('.local-ai-transcript-inner')!
    const composer = container.querySelector<HTMLElement>('.local-ai-composer')!
    const userStyle = getComputedStyle(userBubble)
    expect(parseFloat(userStyle.paddingLeft)).toBeGreaterThanOrEqual(12)
    expect(parseFloat(userStyle.paddingRight)).toBeGreaterThanOrEqual(12)
    expect(inner.getBoundingClientRect().width).toBeLessThanOrEqual(822)
    expect(composer.getBoundingClientRect().width).toBeLessThanOrEqual(822)
    expect(Math.abs(inner.getBoundingClientRect().left - composer.getBoundingClientRect().left)).toBeLessThanOrEqual(2)
  })
})
