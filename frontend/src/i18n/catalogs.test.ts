import { createElement } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import de from './de'
import en from './en'
import es from './es'
import fr from './fr'
import italian from './it'
import { i18n } from './index'
import { localizedSettingsEntries, searchSettings } from '../settings'
import { DeviceVerificationScreen, SignInScreen } from '../AuthScreens'
import { ErrorBoundary } from '../ErrorBoundary'

function leafEntries(value: object, prefix = ''): Array<[string, string]> {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof child === 'object' && child !== null
      ? leafEntries(child, path)
      : [[path, String(child)] as [string, string]]
  }).sort(([a], [b]) => a.localeCompare(b))
}

function interpolationTokens(value: string): string[] {
  return Array.from(value.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g), (match) => match[1]).sort()
}

describe('translation catalogs', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('finds localized settings labels and keeps their English search terms', () => {
    const entries = localizedSettingsEntries(i18n.getFixedT('de'))
    expect(searchSettings('Sprache', entries)[0]).toMatchObject({ id: 'general.language', title: 'Sprache' })
    expect(searchSettings('language', entries)).toContainEqual(expect.objectContaining({ id: 'general.language' }))
    expect(searchSettings('Tastatur', entries).slice(0, 3).map((entry) => entry.tab)).toEqual(['Keyboard', 'Keyboard', 'Keyboard'])
  })

  it('keeps every locale in parity with English including interpolation placeholders', () => {
    const englishEntries = leafEntries(en)
    const englishKeys = englishEntries.map(([key]) => key)
    const englishMap = new Map(englishEntries)
    for (const [locale, catalog] of Object.entries({ it: italian, es, de, fr })) {
      const entries = leafEntries(catalog)
      expect(entries.map(([key]) => key), `${locale} catalog keys`).toEqual(englishKeys)
      for (const [key, value] of entries) {
        expect(value.trim().length, `${locale}.${key} non-empty`).toBeGreaterThan(0)
        expect(interpolationTokens(value), `${locale}.${key} placeholders`).toEqual(
          interpolationTokens(englishMap.get(key) ?? ''),
        )
      }
    }
  })

  it('renders auth and error boundary screens in the active locale', async () => {
    await i18n.changeLanguage('fr')
    const { unmount } = render(
      createElement(SignInScreen, {
        homeserver: '',
        setHomeserver: vi.fn(),
        username: '',
        setUsername: vi.fn(),
        password: '',
        setPassword: vi.fn(),
        error: '',
        setError: vi.fn(),
        busy: false,
        onSubmit: vi.fn(),
      }),
    )
    expect(screen.getByRole('heading', { name: fr.auth.signInTitle })).toBeTruthy()
    expect(screen.getByRole('button', { name: fr.auth.continue })).toBeTruthy()
    unmount()

    const { unmount: unmountVerify } = render(
      createElement(DeviceVerificationScreen, {
        recoveryKey: '',
        setRecoveryKey: vi.fn(),
        error: '',
        busy: false,
        onSubmit: vi.fn(),
        onContinueUnverified: vi.fn(),
        onLogout: vi.fn(),
      }),
    )
    expect(screen.getByRole('heading', { name: fr.auth.verifyTitle })).toBeTruthy()
    expect(screen.getByRole('button', { name: fr.auth.continueWithoutVerifying })).toBeTruthy()
    unmountVerify()

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const Exploding = () => {
      throw new Error('boom')
    }
    render(createElement(ErrorBoundary, null, createElement(Exploding)))
    expect(screen.getByRole('heading', { name: fr.boundary.defaultTitle })).toBeTruthy()
    errorSpy.mockRestore()
  })
})