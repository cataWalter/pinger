import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rememberStartupThemeName, startupThemeName } from './startupTheme'
import { SYSTEM_THEME_NAME } from './themes'

describe('startupThemeName', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('falls back to the system theme before any theme is remembered', () => {
    expect(startupThemeName()).toBe(SYSTEM_THEME_NAME)
  })

  it('returns the theme the user last chose, so startup screens match the app', () => {
    rememberStartupThemeName('Bosco')
    expect(startupThemeName()).toBe('Bosco')
  })

  it('keeps the cached theme when the user switches back to the system theme', () => {
    rememberStartupThemeName('Light')
    rememberStartupThemeName(SYSTEM_THEME_NAME)
    expect(startupThemeName()).toBe(SYSTEM_THEME_NAME)
  })

  it('ignores empty names instead of caching them', () => {
    rememberStartupThemeName('Dark')
    rememberStartupThemeName('')
    expect(startupThemeName()).toBe('Dark')
  })

  it('falls back to the system theme when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    expect(startupThemeName()).toBe(SYSTEM_THEME_NAME)
  })

  it('does not throw when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage full')
    })
    expect(() => rememberStartupThemeName('Dark')).not.toThrow()
  })
})
