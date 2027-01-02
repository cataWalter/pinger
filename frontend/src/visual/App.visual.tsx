import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { commands, page } from 'vitest/browser'
import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi, type Mock } from 'vitest'
import { LanguageTutorService } from '../../bindings/mychat/desktop'
import { service } from '../appBrowserMocks'
import { installAppBrowserCleanup, renderApp, settleSurfaces } from '../appBrowserHarness'
import { SETTINGS_TABS } from '../settings'
import { themes } from '../themes'
import { auditScene, type AuditIssue } from './audit'
import { devices, historyFor, invites, localChatMessages, localChats, ME, members, NOW, rooms, searchResults, threadMessages, tutorAnalysis } from './fixtures'

declare module 'vitest/browser' {
  interface BrowserCommands {
    mockMedia(): Promise<void>
  }
}

vi.mock('@wailsio/runtime', () => ({
  Call: { ByName: vi.fn(() => Promise.resolve()) },
  Clipboard: { SetText: vi.fn(() => Promise.resolve()) },
  Events: { On: vi.fn(() => () => { }) },
}))

vi.mock('../../bindings/mychat/desktop', async () => ({
  AppService: (await import('../appBrowserMocks')).service,
  LanguageTutorService: { Analyze: vi.fn(() => Promise.resolve({})) },
}))

const mocks = service as unknown as Record<string, Mock>
const sizes = { small: [760, 600], default: [1100, 780], wide: [1440, 900] } as const
const modes = ['Light', 'Dark'] as const
const output = `.vitest/visual/${import.meta.env.VISUAL_LABEL}/${navigator.userAgent.includes('Chrome') ? 'chromium' : 'webkit'}`
const audit: Record<string, AuditIssue[]> = {}

type Scene = { user: UserEvent; shell: HTMLElement }
type SceneOptions = { theme: string; size?: keyof typeof sizes; preferences?: Record<string, unknown>; snapshot?: Record<string, unknown> }

installAppBrowserCleanup()

beforeAll(() => commands.mockMedia())

afterAll(() => commands.writeFile(`${output}/audit.json`, JSON.stringify(audit, null, 1)))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  const still = document.createElement('style')
  still.textContent = '* { caret-color: transparent !important }'
  document.head.append(still)
  mocks.History.mockImplementation((roomID: string) => Promise.resolve({ messages: historyFor(roomID), before: 0, hasMore: false }))
  mocks.RoomMembers.mockResolvedValue(members)
  mocks.ThreadMessages.mockResolvedValue(threadMessages)
  mocks.ListLocalAIChats.mockResolvedValue(localChats)
  mocks.LoadLocalAIChatMessages.mockResolvedValue(localChatMessages)
  mocks.URLPreview.mockResolvedValue({ url: 'https://example.org/terrace', title: 'The Terrace, coffee by the water', description: 'Open every day from eight. Small tables outside, fresh bread on Saturdays.', siteName: 'example.org', image: 'mxc://example.org/preview', imageWidth: 960, imageHeight: 640 })
  mocks.AIComplete.mockResolvedValue('Priya wants to know if Thursday morning still works for the release review.\n\nShe needs an answer before Wednesday evening, because Tomás prepares the notes the night before.')
  mocks.SearchMessages.mockResolvedValue({ results: searchResults, nextBatch: 'more' })
  mocks.AISuggestReplies = vi.fn(() => Promise.resolve({ inferredGoal: 'Agree on a time for the review', language: 'English', suggestions: [
    { tone: 'Friendly', text: 'Thursday works for me. See you at 9:30!', translation: '' },
    { tone: 'Direct', text: 'Confirmed for Thursday, 9:30.', translation: '' },
    { tone: 'Careful', text: 'I think Thursday is fine, but let me check my calendar first.', translation: '' },
  ] }))
  mocks.AIInferDraftGoal = vi.fn(() => Promise.resolve('Offer to take photos during the review'))
  mocks.AIImproveDraft = vi.fn(() => Promise.resolve({ openQuestions: ['Which meeting room did you mean?'], variants: [
    { text: 'I will bring my camera, and I can take photos of the whiteboard for the notes.', rationale: 'Says why the camera helps.' },
    { text: 'I will bring my camera.', rationale: 'Short and clear.' },
  ] }))
  mocks.Devices = vi.fn(() => Promise.resolve(devices))
  mocks.StorageUsage.mockResolvedValue({ databaseBytes: 184_000_000, walBytes: 4_200_000 })
  mocks.MediaCacheUsage.mockResolvedValue({ bytes: 612_000_000, files: 1840 })
  mocks.RoomStorageUsage.mockResolvedValue(rooms.slice(0, 5).map((room, index) => ({ roomId: room.id, name: room.name, messages: 4200 - index * 700, textBytes: 2_400_000 - index * 300_000, mediaBytes: 184_000_000 - index * 30_000_000, mediaFiles: 420 - index * 60 })))
  mocks.AppVersion = vi.fn(() => Promise.resolve('0.65'))
  mocks.AppBuildInfo = vi.fn(() => Promise.resolve({ version: '0.65', commit: '747cd560', buildDate: '2026-10-30T09:00:00Z', platform: 'darwin/arm64' }))
  vi.mocked(LanguageTutorService.Analyze).mockResolvedValue(tutorAnalysis)
})

afterEach(() => {
  delete document.documentElement.dataset.liquidGlass
  document.querySelector('.visual-desktop')?.remove()
  vi.useRealTimers()
})

async function mockSnapshot({ theme, preferences = {}, snapshot = {} }: SceneOptions) {
  const base = await service.Snapshot()
  mocks.Snapshot.mockResolvedValueOnce({
    ...base,
    rooms,
    profile: { ...base.profile, userId: ME, displayName: 'Robin Vale' },
    preferences: { 'appearance.theme': theme, 'ai.endpoint': 'http://localhost:11434', ...preferences },
    ...snapshot,
  })
}

async function openApp(options: SceneOptions): Promise<Scene> {
  const [width, height] = sizes[options.size ?? 'default']
  await page.viewport(width, height)
  await mockSnapshot(options)
  renderApp()
  await screen.findByRole('navigation', { name: 'Rooms' })
  await screen.findAllByText('See you there.')
  return { user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }), shell: document.querySelector<HTMLElement>('.app-shell')! }
}

async function openStudio({ user }: Scene) {
  await user.click(within(screen.getByRole('navigation', { name: 'Rooms' })).getByRole('button', { name: /Studio planning/ }))
  await screen.findByText('Adding the notes now.')
}

async function openMessageMenu(text: string | RegExp, x = 520, y = 300) {
  const [body] = await screen.findAllByText(text, { selector: '.message-body *' })
  fireEvent.contextMenu(body, { clientX: x, clientY: y })
  return within(await screen.findByRole('menu', { name: 'Message actions' }))
}

async function openAIMenu({ user }: Scene) {
  await user.click(screen.getByRole('button', { name: 'AI tools' }))
  return within(await screen.findByRole('menu', { name: 'AI tools' }))
}

async function capture(name: string) {
  await document.fonts.ready
  await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => { })))
  await settleSurfaces()
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().iterations !== Infinity) continue
    animation.pause()
    animation.currentTime = 600
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  await page.screenshot({ path: `../../${output}/${name}.png` })
  audit[name] = await auditScene()
}

const scenes: Record<string, (scene: Scene) => Promise<unknown>> = {
  'chat-direct': () => Promise.resolve(),
  'chat-group': openStudio,
  'chat-empty': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: /Quiet room/ }))
    await screen.findByText('No messages yet')
  },
  'composer-busy': async (scene) => {
    const { user } = scene
    const menu = await openMessageMenu(/Small tables/)
    await user.click(menu.getByRole('menuitem', { name: 'Reply to Nora Bennett' }))
    const photo = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#2b7389"/></svg>'], 'plan.svg', { type: 'image/svg+xml' })
    await user.upload(document.querySelector<HTMLInputElement>('.composer input[type="file"]')!, photo)
    await user.upload(document.querySelector<HTMLInputElement>('.composer input[type="file"]')!, new File(['Notes'], 'market-list.txt', { type: 'text/plain' }))
    await user.click(screen.getByRole('button', { name: 'Formatting' }))
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'I will bring my camera.')
  },
  'suggested-replies': async (scene) => {
    await openStudio(scene)
    await scene.user.click((await openAIMenu(scene)).getByRole('menuitem', { name: 'Suggest replies' }))
    await screen.findByText('Confirmed for Thursday, 9:30.')
  },
  'message-menu': () => openMessageMenu('That sounds perfect.', 700, 180),
  'room-menu': async () => {
    fireEvent.contextMenu(screen.getByRole('button', { name: /Studio planning/ }), { clientX: 120, clientY: 190 })
    await screen.findByRole('menu')
  },
  'header-menu': ({ user }) => user.click(screen.getByRole('button', { name: 'Room actions' })),
  'language-menu': ({ user }) => user.click(screen.getByRole('button', { name: 'Chat languages' })),
  'ai-menu': openAIMenu,
  'emoji-picker': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: 'Emoji picker' }))
    await screen.findByRole('dialog', { name: 'Choose an emoji' })
    await waitFor(() => { if (!document.querySelector('.epr-main')) throw new Error('emoji picker is loading') }, { timeout: 5000 })
  },
  'reaction-picker': async ({ user }) => {
    await user.click((await openMessageMenu('See you there.')).getByRole('menuitem', { name: 'Add reaction' }))
    await waitFor(() => { if (!document.querySelector('.reaction-picker')) throw new Error('reaction picker is closed') })
  },
  'answered-toast': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: /Lena Fischer/ }))
    await user.click(await screen.findByRole('button', { name: 'Mark room answered' }))
    await screen.findByText(/Marked Lena Fischer answered/)
  },
  'room-details': async (scene) => {
    await openStudio(scene)
    await scene.user.click(screen.getByRole('button', { name: 'Room details' }))
    await screen.findByRole('dialog', { name: 'Studio planning' })
  },
  thread: async (scene) => {
    await openStudio(scene)
    await scene.user.click(await screen.findByRole('button', { name: 'Open thread, 3 replies' }))
    await within(await screen.findByRole('dialog', { name: '3 replies' })).findByText('Great, booking 9:30.')
  },
  'ai-result': async (scene) => {
    await openStudio(scene)
    await scene.user.click((await openMessageMenu(/Can you confirm the slot/)).getByRole('menuitem', { name: 'Explain message with AI' }))
    await screen.findByText(/She needs an answer/)
  },
  'language-tutor': async (scene) => {
    await scene.user.type(screen.getByRole('textbox', { name: 'Message' }), 'Ciao, come stai? Spero che tu stia bene oggi.')
    await scene.user.click((await openAIMenu(scene)).getByRole('menuitem', { name: 'Analyze draft with Language Tutor' }))
    await screen.findByText(tutorAnalysis.corrected_text)
  },
  'improve-draft': async (scene) => {
    await scene.user.type(screen.getByRole('textbox', { name: 'Message' }), 'I will bring my camera.')
    await scene.user.click((await openAIMenu(scene)).getByRole('menuitem', { name: 'Improve draft with AI' }))
    await screen.findByRole('dialog', { name: 'Improve draft' })
    await screen.findByText('Short and clear.')
  },
  'quick-switcher': async ({ user }) => {
    screen.getByRole('region', { name: 'Message timeline' }).focus()
    await user.keyboard('{Control>}k{/Control}')
    await screen.findByRole('dialog', { name: 'Quick switcher' })
  },
  'message-search': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: 'Search messages' }))
    await user.type(await screen.findByPlaceholderText('Search downloaded history'), 'long{Enter}')
    await screen.findByText('2 results shown')
  },
  'media-gallery': async (scene) => {
    await openStudio(scene)
    await scene.user.click(screen.getByRole('button', { name: 'Room actions' }))
    await scene.user.click(screen.getByRole('menuitem', { name: 'Media gallery' }))
    await screen.findByRole('dialog', { name: 'Media in Studio planning' })
  },
  'media-viewer': async ({ user }) => {
    await user.click(await screen.findByRole('button', { name: 'Open terrace.jpg' }))
    await screen.findByRole('dialog', { name: 'Preview terrace.jpg' })
  },
  'forward-message': async ({ user }) => {
    await user.click((await openMessageMenu('That sounds perfect.')).getByRole('menuitem', { name: 'Forward message' }))
    await screen.findByRole('dialog', { name: 'Forward message' })
  },
  'delete-message': async ({ user }) => {
    await user.click((await openMessageMenu('That sounds perfect.')).getByRole('menuitem', { name: 'Delete' }))
    await screen.findByRole('alertdialog', { name: 'Delete message?' })
  },
  'local-ai-new': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: 'AI chats' }))
    await user.click(await screen.findByRole('button', { name: /New private chat/ }))
    await screen.findByRole('textbox', { name: 'Message AI' })
  },
  'local-ai-chat': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: 'AI chats' }))
    await user.click(await screen.findByRole('button', { name: /Origin of the word/ }))
    await screen.findByText('Give me one more example.')
    await screen.findByText('Merak etme', { selector: 'em' })
  },
  'text-snippets': async ({ user }) => {
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const settings = within(await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 5000 }))
    await user.click(settings.getByRole('tab', { name: 'Keyboard' }))
    await user.click(settings.getByRole('button', { name: 'Manage text snippets' }))
    await screen.findByRole('dialog', { name: 'Text snippets' })
  },
}

describe('visual: workspace', () => {
  describe.each(modes)('%s', (theme) => {
    it.each(Object.entries(scenes))('%s', async (name, act) => {
      await act(await openApp({ theme }))
      await capture(`${name}-${theme.toLowerCase()}`)
    })

    it('invitations', async () => {
      await openApp({ theme, snapshot: { invites } })
      await capture(`invitations-${theme.toLowerCase()}`)
    })

    it.each(['small', 'wide'] as const)('chat at the %s size', async (size) => {
      await openApp({ theme, size })
      await capture(`chat-${size}-${theme.toLowerCase()}`)
    })

    it('chat with the largest text', async () => {
      await openApp({ theme, preferences: { 'appearance.zoom': '125', 'appearance.font_size': 'Large' } })
      await capture(`chat-large-text-${theme.toLowerCase()}`)
    })

    it('chat over simulated glass', async () => {
      const desktop = document.createElement('div')
      desktop.className = 'visual-desktop'
      desktop.style.cssText = 'position:fixed;inset:-60px;z-index:-1;filter:blur(36px);background:conic-gradient(from 40deg,#ff7a59,#ffd36e,#3bb273,#2b7fff,#8f5bff,#ff7a59)'
      document.body.append(desktop)
      document.documentElement.dataset.liquidGlass = 'true'
      await openApp({ theme })
      await capture(`chat-glass-${theme.toLowerCase()}`)
    })

    it('settings', async () => {
      const { user } = await openApp({ theme })
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      const settings = within(await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 5000 }))
      for (const tab of SETTINGS_TABS) {
        await user.click(settings.getByRole('tab', { name: tab }))
        await capture(`settings-${tab.toLowerCase()}-${theme.toLowerCase()}`)
      }
    })
  })

  it.each(themes.map((theme) => theme.name))('%s theme', async (theme) => {
    await openApp({ theme })
    await capture(`theme-${theme.toLowerCase().replace(/ /g, '-')}`)
  })
})

describe('visual: signed out', () => {
  it('starting', async () => {
    await page.viewport(...sizes.default)
    mocks.Snapshot.mockReturnValueOnce(new Promise(() => { }))
    renderApp()
    await screen.findByRole('status', { name: 'Loading Pinger' })
    await capture('starting')
  })

  it('sign in', async () => {
    await page.viewport(...sizes.default)
    await mockSnapshot({ theme: 'Light', snapshot: { loggedIn: false } })
    renderApp()
    await screen.findByRole('heading', { name: 'Sign in' })
    await capture('sign-in')
  })

  it('device verification', async () => {
    await page.viewport(...sizes.default)
    await mockSnapshot({ theme: 'Light', snapshot: { needsVerification: true } })
    renderApp()
    await screen.findByRole('heading', { name: 'Verify this device' })
    await capture('device-verification')
  })
})
