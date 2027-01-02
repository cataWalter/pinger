import { Flags } from '@wailsio/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markLiquidGlassWhenReady } from './nativeBackdrop'

vi.mock('@wailsio/runtime', () => ({
  Flags: { GetFlag: vi.fn() },
}))

const getFlag = vi.mocked(Flags.GetFlag)

interface FakeMediaQuery {
  matches: boolean
  listeners: Set<() => void>
}

// Stands in for window.matchMedia, which jsdom does not provide.
const mediaQueries = new Map<string, FakeMediaQuery>()

function mediaQuery(query: string): FakeMediaQuery {
  let entry = mediaQueries.get(query)
  if (!entry) {
    entry = { matches: false, listeners: new Set() }
    mediaQueries.set(query, entry)
  }
  return entry
}

function setMediaQuery(query: string, matches: boolean): void {
  const entry = mediaQuery(query)
  entry.matches = matches
  for (const listener of entry.listeners) {
    listener()
  }
}

describe('markLiquidGlassWhenReady', () => {
  beforeEach(() => {
    delete document.documentElement.dataset.liquidGlass
    getFlag.mockReset()
    mediaQueries.clear()
    window.matchMedia = ((query: string) => ({
      media: query,
      get matches() {
        return mediaQuery(query).matches
      },
      addEventListener: (_type: string, listener: () => void) => {
        mediaQuery(query).listeners.add(listener)
      },
      removeEventListener: (_type: string, listener: () => void) => {
        mediaQuery(query).listeners.delete(listener)
      },
    })) as unknown as typeof window.matchMedia
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia')
  })

  it('marks the root when the flag is already set', () => {
    getFlag.mockReturnValue(true)

    markLiquidGlassWhenReady()

    expect(getFlag).toHaveBeenCalledWith('macLiquidGlass')
    expect(document.documentElement.dataset.liquidGlass).toBe('true')
  })

  it('marks the root once the runtime reports its config is ready', () => {
    getFlag.mockImplementation(() => {
      throw new Error('runtime not injected yet')
    })
    markLiquidGlassWhenReady()
    expect(document.documentElement.dataset.liquidGlass).toBeUndefined()

    getFlag.mockReturnValue(true)
    window.dispatchEvent(new Event('wails:runtime-config-ready'))

    expect(document.documentElement.dataset.liquidGlass).toBe('true')
  })

  it('leaves the page opaque when the flag is not enabled', () => {
    getFlag.mockReturnValue(undefined)

    markLiquidGlassWhenReady()
    window.dispatchEvent(new Event('wails:runtime-config-ready'))

    expect(document.documentElement.dataset.liquidGlass).toBeUndefined()
  })

  it('leaves the page opaque while reduced transparency is requested', () => {
    getFlag.mockReturnValue(true)
    setMediaQuery('(prefers-reduced-transparency: reduce)', true)

    markLiquidGlassWhenReady()

    expect(document.documentElement.dataset.liquidGlass).toBeUndefined()
  })

  it('leaves the page opaque while increased contrast is requested', () => {
    getFlag.mockReturnValue(true)
    setMediaQuery('(prefers-contrast: more)', true)

    markLiquidGlassWhenReady()

    expect(document.documentElement.dataset.liquidGlass).toBeUndefined()
  })

  it('turns glass off and back on as reduced transparency changes', () => {
    getFlag.mockReturnValue(true)
    markLiquidGlassWhenReady()
    expect(document.documentElement.dataset.liquidGlass).toBe('true')

    setMediaQuery('(prefers-reduced-transparency: reduce)', true)
    expect(document.documentElement.dataset.liquidGlass).toBeUndefined()

    setMediaQuery('(prefers-reduced-transparency: reduce)', false)
    expect(document.documentElement.dataset.liquidGlass).toBe('true')
  })
})
