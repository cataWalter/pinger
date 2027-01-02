import { SYSTEM_THEME_NAME } from './themes'

const storageKey = 'pinger.startupTheme'

/**
 * The theme name to use before preferences load, so the loading, sign-in and
 * verification screens show the last theme the user chose instead of always
 * falling back to the system theme.
 */
export function startupThemeName(): string {
  try {
    return localStorage.getItem(storageKey) || SYSTEM_THEME_NAME
  } catch {
    return SYSTEM_THEME_NAME
  }
}

/** Remembers the theme name for the next launch. Storage may be unavailable, which only costs the cached theme. */
export function rememberStartupThemeName(name: string): void {
  if (!name) return
  try {
    localStorage.setItem(storageKey, name)
  } catch {
    // Ignored: the next launch falls back to the system theme.
  }
}
