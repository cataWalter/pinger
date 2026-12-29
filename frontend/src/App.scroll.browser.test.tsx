import { fireEvent, screen, waitFor } from '@testing-library/react'
import { page } from 'vitest/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

const defaultHistoryImpl = service.History.getMockImplementation()!
const defaultSnapshotImpl = service.Snapshot.getMockImplementation()!
const defaultPreviewImpl = service.URLPreview.getMockImplementation()!
const defaultSearchImpl = service.SearchMessages.getMockImplementation()!
const defaultSendImpl = service.SendMessage.getMockImplementation()!
const defaultReplyImpl = service.SendReply.getMockImplementation()!

afterEach(() => {
  browserEvents.clear()
  service.History.mockReset().mockImplementation(defaultHistoryImpl)
  service.Snapshot.mockReset().mockImplementation(defaultSnapshotImpl)
  service.URLPreview.mockReset().mockImplementation(defaultPreviewImpl)
  service.SearchMessages.mockReset().mockImplementation(defaultSearchImpl)
  service.SendMessage.mockReset().mockImplementation(defaultSendImpl)
  service.SendReply.mockReset().mockImplementation(defaultReplyImpl)
})

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function settleFrames(count = 12) {
  for (let i = 0; i < count; i++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
}

describe('browser regression: timeline scrolling', () => {
  it('shows the latest message at the bottom when opening a 250-message chat with varied heights, markdown, link previews, and unread divider without spurious older loads', async () => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    service.Snapshot.mockClear()
    service.History.mockClear()
    const unreadRoom = { ...snapshot.rooms[0], unread: 8 }
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      rooms: [unreadRoom, ...snapshot.rooms.slice(1)],
      preferences: {
        ...snapshot.preferences,
        'appearance.font_size': 'Large',
        'history.initial_messages': '250',
        'privacy.link_previews': true,
      },
    })
    const template = history.messages[0]
    const messages = Array.from({ length: 250 }, (_, index) => {
      const isBottomRich = index >= 232
      return {
        ...template,
        id: `$rich-${index}`,
        own: index % 2 === 1,
        sender: index % 2 === 1 ? '@me:example.org' : template.sender,
        body: isBottomRich
          ? index === 247
            ? 'Check https://example.com/article for full context\n\n```ts\nconst x = 1\nconst y = 2\nconst z = 3\nconst w = 4\n```\n\n- item one\n- item two\n- item three'
            : Array.from({ length: (index % 5) + 2 }, (_, line) => `Bottom message ${index} line ${line + 1} with realistic wrapped text across the bubble`).join('\n')
          : `Older message ${index}`,
        timestamp: template.timestamp + index * 180_000,
        timelineCursor: index + 501,
      }
    })
    service.History.mockImplementation(async (_roomID?: string, before?: number) => {
      if (!before) return { ...history, messages, before: 501, hasMore: true }
      const older = Array.from({ length: 100 }, (_, index) => ({
        ...template,
        id: `$older-${index}`,
        body: `Even older ${index}`,
        timestamp: template.timestamp - (100 - index) * 60_000,
        timelineCursor: 401 + index,
      }))
      return { ...history, messages: older, before: 401, hasMore: true }
    })
    service.URLPreview.mockImplementation(async (url: string) => {
      await new Promise((resolve) => setTimeout(resolve, 250))
      return {
        url,
        title: 'Delayed Preview Title That Expands The Card',
        description: 'A long preview description that increases message height asynchronously after initial paint and pushes the bottom down.',
        siteName: 'Example',
        imageUri: '',
      } as never
    })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$rich-249"]')).not.toBeNull(), { timeout: 5000 })
    // Wait past delayed URLPreview (250ms) and Virtuoso settle windows
    await new Promise((resolve) => setTimeout(resolve, 450))
    await settleFrames(8)

    const gapFromBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight
    const lastRow = container.querySelector<HTMLElement>('[data-event-id="$rich-249"]')
    expect(lastRow).not.toBeNull()
    const lastRect = lastRow!.getBoundingClientRect()
    const timelineRect = timeline.getBoundingClientRect()
    expect(service.History).toHaveBeenCalledTimes(1)
    expect(gapFromBottom).toBeLessThanOrEqual(4)
    expect(lastRect.bottom).toBeLessThanOrEqual(timelineRect.bottom + 2)
    expect(lastRect.top).toBeGreaterThanOrEqual(timelineRect.top)
    expect(screen.queryByRole('button', { name: 'Jump to latest messages' })).toBeNull()
  })

  it('keeps the latest message at the bottom when opening a chat whose last messages have delayed images and link previews (non-virtualized)', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    service.History.mockClear()
    const snapshot = await service.Snapshot()
    service.Snapshot.mockClear()
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      preferences: { ...snapshot.preferences, 'privacy.link_previews': true },
    })
    const template = history.messages[0]
    const messages = Array.from({ length: 45 }, (_, index) => ({
      ...template,
      id: `$nonvirt-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: index >= 42
        ? `Check https://example.com/item/${index}\n\n\`\`\`js\nconsole.log(${index})\n\`\`\``
        : `Regular message ${index}`,
      mediaUri: index === 44 ? TINY_PNG_DATA_URL : '',
      mediaType: index === 44 ? 'm.image' : '',
      mediaMime: index === 44 ? 'image/png' : '',
      mediaWidth: 0,
      mediaHeight: 0,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 100,
    }))
    service.History.mockImplementation(async (_roomID?: string, before?: number) => {
      if (!before) return { ...history, messages, before: 100, hasMore: true }
      return { ...history, messages: [], before: 0, hasMore: false }
    })
    service.URLPreview.mockImplementation(async (url: string) => {
      await new Promise((resolve) => setTimeout(resolve, 250))
      return { url, title: 'Preview', description: 'Expands card height', siteName: 'Example', imageUri: '' } as never
    })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$nonvirt-44"]')).not.toBeNull(), { timeout: 5000 })
    await new Promise((resolve) => setTimeout(resolve, 400))
    await settleFrames(8)

    expect(service.History).toHaveBeenCalledTimes(1)
    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4)
  })

  it('keeps the latest message at the bottom when switching into a virtualized room with tall audio/image messages', async () => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    service.Snapshot.mockClear()
    service.History.mockClear()
    const template = history.messages[0]
    const roomB = snapshot.rooms[1]
    const roomBMessages = Array.from({ length: 180 }, (_, index) => ({
      ...template,
      id: `$b-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: index >= 165
        ? `Tall message ${index}\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7`
        : `Short message ${index}`,
      mediaUri: index === 178 ? TINY_PNG_DATA_URL : index === 176 ? 'mxc://example.org/voice' : '',
      mediaType: index === 178 ? 'm.image' : index === 176 ? 'm.audio' : '',
      mediaMime: index === 178 ? 'image/png' : index === 176 ? 'audio/ogg' : '',
      mediaDurationMs: index === 176 ? 12_000 : 0,
      timestamp: template.timestamp + index * 120_000,
      timelineCursor: index + 201,
    }))
    service.History.mockImplementation(async (roomID?: string, before?: number) => {
      if (roomID === roomB.id && !before) return { ...history, messages: roomBMessages, before: 201, hasMore: true }
      if (roomID === roomB.id && before) {
        return {
          ...history,
          messages: Array.from({ length: 50 }, (_, index) => ({
            ...template,
            id: `$b-old-${index}`,
            body: `Old ${index}`,
            timestamp: template.timestamp - (50 - index) * 60_000,
            timelineCursor: 151 + index,
          })),
          before: 151,
          hasMore: true,
        }
      }
      return history
    })

    const { container } = renderApp()
    await waitFor(() => expect(container.querySelector('[data-event-id="$next"]')).not.toBeNull())

    fireEvent.click(container.querySelector(`.room-button[title="${roomB.name}"]`)!)
    await waitFor(() => expect(container.querySelector('[data-event-id="$b-179"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(14)

    const timeline = screen.getByRole('region', { name: 'Message timeline' })
    const gapFromBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight
    expect((service.History.mock.calls as unknown[][]).filter(([id]) => id === roomB.id)).toHaveLength(1)
    expect(gapFromBottom).toBeLessThanOrEqual(4)
    expect(screen.queryByRole('button', { name: 'Jump to latest messages' })).toBeNull()
  })

  it('jumps all the way to the newest message when clicking Jump to latest in a virtualized chat with unmeasured tall bottom rows', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    service.History.mockClear()
    const template = history.messages[0]
    const messages = Array.from({ length: 200 }, (_, index) => ({
      ...template,
      id: `$jump-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: index >= 175
        ? Array.from({ length: 10 }, (_, line) => `Tall bottom message ${index} line ${line + 1}`).join('\n')
        : `Normal message ${index}`,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 1,
    }))
    service.History.mockResolvedValueOnce({ ...history, messages, before: 0, hasMore: false })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$jump-199"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(8)

    fireEvent.keyDown(timeline, { key: 'Home' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$jump-0"]')).not.toBeNull())
    await settleFrames(6)

    const jump = await screen.findByRole('button', { name: 'Jump to latest messages' })
    fireEvent.click(jump)
    await waitFor(() => expect(container.querySelector('[data-event-id="$jump-199"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(14)

    const gapFromBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight
    expect(gapFromBottom).toBeLessThanOrEqual(4)
  })

  it('does not jump back to the bottom if loading older messages crosses the virtualization threshold while scrolled up', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    service.History.mockClear()
    const template = history.messages[0]
    const initial = Array.from({ length: 80 }, (_, index) => ({
      ...template,
      id: `$grow-${index + 50}`,
      body: `Initial message ${index + 50}\nsecond line`,
      timestamp: template.timestamp + (index + 50) * 60_000,
      timelineCursor: index + 51,
    }))
    const older = Array.from({ length: 50 }, (_, index) => ({
      ...template,
      id: `$grow-${index}`,
      body: `Older message ${index}\nsecond line`,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 1,
    }))
    let resolveOlder!: (page: typeof history) => void
    service.History
      .mockResolvedValueOnce({ ...history, messages: initial, before: 50, hasMore: true })
      .mockReturnValueOnce(new Promise((resolve) => { resolveOlder = resolve }))

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$grow-129"]')).not.toBeNull())
    await settleFrames(6)

    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    await waitFor(() => expect(service.History).toHaveBeenCalledTimes(2))

    resolveOlder({ ...history, messages: older, before: 0, hasMore: false })
    await waitFor(() => expect(timeline.getAttribute('data-virtualized')).toBe('true'))
    await settleFrames(10)

    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeGreaterThan(200)
  })

  it('does not load older messages on room open when the bottom scrollTop is within the top tolerance, and loads once scrolled to 0', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    service.History.mockClear()
    const template = history.messages[0]
    // 10 messages gives ~700px scrollHeight against ~594px clientHeight, so bottom scrollTop is ~100 <= 240.
    const shortOverflow = Array.from({ length: 10 }, (_, index) => ({
      ...template,
      id: `$short-${index}`,
      body: `Short overflow message ${index}`,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 100,
    }))
    const older = [{ ...template, id: '$short-older', body: 'Older short message', timestamp: template.timestamp - 60_000, timelineCursor: 99 }]
    service.History
      .mockResolvedValueOnce({ ...history, messages: shortOverflow, before: 100, hasMore: true })
      .mockResolvedValueOnce({ ...history, messages: older, before: 0, hasMore: false })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$short-9"]')).not.toBeNull())
    await settleFrames(8)

    expect(timeline.scrollHeight).toBeGreaterThan(timeline.clientHeight)
    expect(timeline.scrollTop).toBeLessThanOrEqual(240)
    expect(service.History).toHaveBeenCalledTimes(1)

    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    await waitFor(() => expect(container.querySelector('[data-event-id="$short-older"]')).not.toBeNull())
    expect(service.History).toHaveBeenCalledTimes(2)
  })

  it('opens a Local AI chat pinned to the latest message even with tall markdown and code blocks', async () => {
    await page.viewport(1100, 780)
    const chatID = 'ai-scroll-chat'
    service.ListLocalAIChats.mockResolvedValueOnce([{
      id: chatID,
      title: 'Long AI Chat',
      agentId: '',
      kind: 'chat',
      pinned: false,
      folderId: '',
      archived: false,
      createdAt: 1793447000000,
      updatedAt: 1793447200000,
      preview: 'Final code answer',
      messageCount: 16,
    } as never])
    service.LoadLocalAIChatMessages.mockResolvedValueOnce(
      Array.from({ length: 16 }, (_, index) => ({
        seq: index + 1,
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: index === 15
          ? 'Final answer:\n\n```ts\nexport function solve() {\n  return 42\n}\n```\n\n- point A\n- point B\n- point C'
          : `Turn ${index + 1} with enough content to fill the transcript vertically across lines.\n\nSecond paragraph of turn ${index + 1}.`,
        status: 'complete',
        createdAt: 1793447000000 + index * 1000,
        attachments: [],
      })) as never,
    )

    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'AI chats' }))
    fireEvent.click(await screen.findByRole('button', { name: /Long AI Chat/ }))
    await waitFor(() => expect(screen.getByText('point C')).toBeTruthy(), { timeout: 5000 })
    await settleFrames(10)

    const transcript = document.querySelector<HTMLElement>('.local-ai-transcript')!
    expect(transcript).not.toBeNull()
    expect(transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight).toBeLessThanOrEqual(4)
  })

  it('opens a virtualized room to a search match without overwriting to bottom, then jumps cleanly to the unmeasured bottom', async () => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    const template = history.messages[0]
    const targetRoom = snapshot.rooms[1]
    const roomMessages = Array.from({ length: 200 }, (_, index) => ({
      ...template,
      id: `$hit-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: index === 3
        ? 'Needle search match here'
        : index >= 175
          ? Array.from({ length: 10 }, (_, line) => `Unmeasured tall tail ${index} line ${line + 1}`).join('\n')
          : `Message ${index}`,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 1,
    }))
    service.History.mockImplementation(async (roomID?: string) => {
      if (roomID === targetRoom.id) return { ...history, messages: roomMessages, before: 0, hasMore: false }
      return history
    })
    service.SearchMessages.mockResolvedValueOnce({
      results: [{
        roomID: targetRoom.id,
        roomName: targetRoom.name,
        message: roomMessages[3],
        context: [],
      }],
      nextBatch: '',
    } as never)

    const { container } = renderApp()
    await waitFor(() => expect(container.querySelector('[data-event-id="$next"]')).not.toBeNull())

    fireEvent.click(await screen.findByRole('button', { name: 'Search messages' }))
    const searchInput = await screen.findByRole('textbox', { name: 'Search local message history' })
    fireEvent.change(searchInput, { target: { value: 'Needle' } })
    fireEvent.submit(searchInput.closest('form')!)
    const matchButton = await screen.findByRole('button', { name: `Open message in ${targetRoom.name}` })
    expect(matchButton.textContent).toContain('Needle search match here')
    expect(matchButton.querySelector('mark')?.textContent).toBe('Needle')
    fireEvent.click(matchButton)

    await waitFor(() => expect(container.querySelector('[data-event-id="$hit-3"]')).not.toBeNull(), { timeout: 5000 })
    const timeline = screen.getByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeGreaterThan(200))
    const jump = await screen.findByRole('button', { name: 'Jump to latest messages' })
    fireEvent.click(jump)
    await waitFor(() => expect(container.querySelector('[data-event-id="$hit-199"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(14)
    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4)
  })

  it('keeps scrolling smooth and reaches the true bottom across unsized images and tall messages', async () => {
    await page.viewport(1100, 780)
    const history = await service.History()
    const template = history.messages[0]
    const messages = Array.from({ length: 180 }, (_, index) => ({
      ...template,
      id: `$mix-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: index % 11 === 0 ? `Mixed image ${index}` : `Mixed message ${index}\n${'extra line\n'.repeat(index % 4)}`,
      mediaUri: index % 11 === 0 ? TINY_PNG_DATA_URL : '',
      mediaType: index % 11 === 0 ? 'm.image' : '',
      mediaMime: index % 11 === 0 ? 'image/png' : '',
      mediaWidth: 0,
      mediaHeight: 0,
      timestamp: template.timestamp + index * 60_000,
      timelineCursor: index + 1,
    }))
    service.History.mockResolvedValueOnce({ ...history, messages, before: 0, hasMore: false })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$mix-179"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(10)
    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4)

    // Scroll up into middle, then scroll back down to bottom
    timeline.scrollTop = Math.round((timeline.scrollHeight - timeline.clientHeight) * 0.4)
    fireEvent.scroll(timeline)
    await settleFrames(8)
    expect(container.querySelector('[data-event-id="$mix-179"]')).toBeNull()

    const jump = await screen.findByRole('button', { name: 'Jump to latest messages' })
    fireEvent.click(jump)
    await waitFor(() => expect(container.querySelector('[data-event-id="$mix-179"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(12)
    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4)
  })

  it('sends a message cleanly without scroll bounce across optimistic echo, local publish, server confirmation, and trim boundary', async () => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    const template = history.messages[0]
    let currentMessages = Array.from({ length: 250 }, (_, index) => ({
      ...template,
      id: `$send-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: `Message ${index}\n${'wrapped line '.repeat(index % 4)}`,
      timestamp: Date.now() - (250 - index) * 60_000,
      timelineCursor: index + 1,
    }))
    service.Snapshot.mockResolvedValueOnce({
      ...snapshot,
      preferences: { ...snapshot.preferences, 'appearance.message_animations': true, 'history.initial_messages': '250' },
    })
    service.History.mockImplementation(async (_roomID?: string, before?: number) => {
      if (!before) return { ...history, messages: currentMessages, before: 1, hasMore: true }
      return { ...history, messages: [], before: 0, hasMore: false }
    })
    service.SendMessage.mockImplementation(async (roomID: string, text: string) => {
      await new Promise((resolve) => setTimeout(resolve, 60))
      const localEvt = {
        ...template,
        id: '~txn-local-1',
        transactionId: 'txn-local-1',
        sender: '@me:example.org',
        senderName: 'Me',
        own: true,
        sending: true,
        body: text,
        timestamp: Date.now(),
        timelineCursor: 0,
      }
      currentMessages = [...currentMessages, localEvt]
      browserEvents.get('matrix:batch_update')?.({
        data: {
          new_messages: [],
          read_receipts: [],
          typing_updates: [],
          room_deltas: [{ update: { rooms: [{ ...snapshot.rooms[0], preview: text, lastEventId: '~txn-local-1', lastEventSender: '@me:example.org', lastEventAt: localEvt.timestamp, lastSeen: localEvt.timestamp }], timelineChangedRoomId: [roomID], initialSyncComplete: true, needsVerification: false, connectionState: 'connected', error: '' } }],
        },
      })
      setTimeout(() => {
        const finalEvt = { ...localEvt, id: '$server-final-1', sending: false, timelineCursor: 251 }
        currentMessages = [...currentMessages.slice(0, -1), finalEvt]
        browserEvents.get('matrix:batch_update')?.({
          data: {
            new_messages: [{ roomId: roomID, message: finalEvt }],
            read_receipts: [],
            typing_updates: [],
            room_deltas: [{ update: { rooms: [{ ...snapshot.rooms[0], preview: text, lastEventId: '$server-final-1', lastEventSender: '@me:example.org', lastEventAt: finalEvt.timestamp, lastSeen: finalEvt.timestamp }], timelineChangedRoomId: [roomID], initialSyncComplete: true, needsVerification: false, connectionState: 'connected', error: '' } }],
          },
        })
      }, 90)
    })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$send-249"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(8)

    const samples: Array<{ top: number; height: number; client: number; gap: number }> = []
    let recording = true
    const sampleFrame = () => {
      if (!recording) return
      samples.push({
        top: timeline.scrollTop,
        height: timeline.scrollHeight,
        client: timeline.clientHeight,
        gap: timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight,
      })
      requestAnimationFrame(sampleFrame)
    }
    const onScroll = () => sampleFrame()
    timeline.addEventListener('scroll', onScroll, { passive: true })
    requestAnimationFrame(sampleFrame)

    const composer = screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(composer, { target: { value: 'Hello\nLine 2\nLine 3\nLine 4' } })
    fireEvent.submit(composer.closest('form')!)
    await waitFor(() => expect(container.querySelector('[data-event-id="$server-final-1"]')).not.toBeNull(), { timeout: 5000 })
    await new Promise((resolve) => setTimeout(resolve, 150))
    await settleFrames(6)
    recording = false
    timeline.removeEventListener('scroll', onScroll)

    // No large downward-then-upward jump or unpinned gap while sending and reconciling.
    const maxGap = Math.max(...samples.map((sample) => sample.gap))
    const maxClientJump = Math.max(...samples.map((sample) => sample.client)) - Math.min(...samples.map((sample) => sample.client))
    const sentRow = container.querySelector<HTMLElement>('[data-event-id="$server-final-1"]')!
    expect(maxClientJump).toBeLessThan(80)
    expect(maxGap).toBeLessThanOrEqual(160)
    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4)
    expect(sentRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(timeline.getBoundingClientRect().bottom + 2)
  })

  it('keeps timeline smooth without height jump when sending crosses the virtualization threshold', async () => {
    await page.viewport(1100, 780)
    const snapshot = await service.Snapshot()
    const history = await service.History()
    const template = history.messages[0]
    let currentMessages = Array.from({ length: 100 }, (_, index) => ({
      ...template,
      id: `$cross-${index}`,
      own: index % 2 === 1,
      sender: index % 2 === 1 ? '@me:example.org' : template.sender,
      body: `Message ${index}\nline 2\nline 3`,
      timestamp: Date.now() - (100 - index) * 60_000,
      timelineCursor: index + 1,
    }))
    service.History.mockImplementation(async () => ({ ...history, messages: currentMessages, before: 0, hasMore: false }))
    service.SendMessage.mockImplementation(async (roomID: string, text: string) => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      const finalEvt = { ...template, id: '$cross-final', transactionId: 'txn-c', sender: '@me:example.org', senderName: 'Me', own: true, sending: false, body: text, timestamp: Date.now(), timelineCursor: 101 }
      currentMessages = [...currentMessages, finalEvt]
      browserEvents.get('matrix:batch_update')?.({
        data: {
          new_messages: [{ roomId: roomID, message: finalEvt }],
          read_receipts: [],
          typing_updates: [],
          room_deltas: [{ update: { rooms: [{ ...snapshot.rooms[0], preview: text, lastEventId: '$cross-final', lastEventSender: '@me:example.org', lastEventAt: finalEvt.timestamp, lastSeen: finalEvt.timestamp }], timelineChangedRoomId: [roomID], initialSyncComplete: true, needsVerification: false, connectionState: 'connected', error: '' } }],
        },
      })
    })

    const { container } = renderApp()
    const timeline = await screen.findByRole('region', { name: 'Message timeline' })
    await waitFor(() => expect(container.querySelector('[data-event-id="$cross-99"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(8)

    const samples: Array<{ top: number; height: number; gap: number }> = []
    let recording = true
    const record = () => {
      if (!recording) return
      samples.push({ top: timeline.scrollTop, height: timeline.scrollHeight, gap: timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight })
      requestAnimationFrame(record)
    }
    requestAnimationFrame(record)

    const composer = screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(composer, { target: { value: 'Crossing threshold!\nline 2' } })
    fireEvent.submit(composer.closest('form')!)
    await waitFor(() => expect(container.querySelector('[data-event-id="$cross-final"]')).not.toBeNull(), { timeout: 5000 })
    await settleFrames(10)
    recording = false

    expect(Math.min(...samples.map((sample) => sample.height))).toBeGreaterThan(2000)
    expect(Math.min(...samples.map((sample) => sample.top))).toBeGreaterThan(1500)
    expect(timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight).toBeLessThanOrEqual(4)
  })
})
