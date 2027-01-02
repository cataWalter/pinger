import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { harness, snapshot } from './appTestSetup'
import { startupThemeName } from './startupTheme'
import { SYSTEM_THEME_NAME } from './themes'

vi.mock('@wailsio/runtime', async () => {
  const { clipboardSetText, harness } = await import('./appTestSetup')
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

vi.mock('../bindings/mychat/desktop', async () => {
  const { harness } = await import('./appTestSetup')
  return {
    AppService: harness.service,
    LanguageTutorService: harness.tutorService,
  }
})

const originalMatchMedia = window.matchMedia

/** Makes the system report dark or light mode for the color-scheme query only. */
function setSystemDark(dark: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' ? dark : false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

describe('startup screens follow the last app theme', () => {
  beforeEach(() => {
    window.localStorage.clear()
    harness.eventHandlers.clear()
    harness.service.NativeNotificationsSupported.mockResolvedValue(false)
    harness.service.RoomMembers.mockResolvedValue([])
    harness.service.SearchMessages.mockResolvedValue({ results: [], nextBatch: '' })
    harness.service.SetActiveRoom.mockResolvedValue(undefined)
    harness.service.SetRoomUnanswered.mockResolvedValue(undefined)
    harness.service.SetTyping.mockResolvedValue(undefined)
    harness.service.MarkRead.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    window.matchMedia = originalMatchMedia
    window.localStorage.clear()
  })

  it.each([
    // The app theme is the opposite of the system theme, so the cache must win over the system.
    { cached: 'Dark', systemDark: false, expected: 'dark' },
    { cached: 'Light', systemDark: true, expected: 'light' },
  ])('boot screen uses cached $cached with system dark=$systemDark', async ({ cached, systemDark, expected }) => {
    window.localStorage.setItem('pinger.startupTheme', cached)
    setSystemDark(systemDark)
    // Never resolves, so the boot screen stays up while the page reads the cache.
    harness.service.Snapshot.mockReturnValue(new Promise(() => undefined))

    render(<App />)

    await waitFor(() => expect(document.documentElement.dataset.themeMode).toBe(expected))
  })

  it('uses System default once preferences load, not the cached theme', async () => {
    window.localStorage.setItem('pinger.startupTheme', 'Dark')
    setSystemDark(false)
    harness.service.Snapshot.mockResolvedValue({ ...snapshot, preferences: {} })

    render(<App />)

    await waitFor(() => expect(document.documentElement.dataset.themeMode).toBe('light'))
    // The loaded preference replaces the cached one for the next launch.
    expect(startupThemeName()).toBe(SYSTEM_THEME_NAME)
  })
})
