import { describe, expect, it } from 'vitest'
import { SYSTEM_THEME_NAME, defaultAccentForTheme, defaultBubbleColorForTheme, findThemeByName, resolveThemeColors, themeCssVariables, themeIdForPreference, themeModeForPreference, themePaletteFor, themes } from './themes'
import { accentPaletteFor, contrastRatio, mixHex } from './accent'

describe('themes', () => {
  it('provides readable surfaces, syntax blocks, and custom accent roles in every theme', () => {
    for (const theme of themes) {
      const palette = themePaletteFor(theme.id)
      const defaultAccent = defaultAccentForTheme(theme.id)
      expect(contrastRatio(palette.text, palette.surface), theme.name).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(palette.sidebarText, palette.sidebar), theme.name).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(defaultAccent.base, theme.mode === 'dark' ? '#ffffff' : defaultAccent.base)).toBeGreaterThanOrEqual(1)
      expect(contrastRatio(themeCssVariables(theme.id, defaultAccent, theme.bubbleColor)['--on-bubble'], theme.bubbleColor), `${theme.name} default bubble`).toBeGreaterThanOrEqual(4.5)
      for (const color of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#00ffff', '#ff00ff']) {
        const variables = themeCssVariables(theme.id, accentPaletteFor(color), color)
        expect(contrastRatio(variables['--accent-text'], palette.surface), `${theme.name} ${color}`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--on-bubble'], color)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--sidebar-accent'], palette.sidebar)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--muted'], palette.surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--selected-text'], variables['--surface-selected'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--on-accent'], variables['--accent-hover'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--sidebar-muted'], variables['--sidebar-active'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--control-border'], palette.panel)).toBeGreaterThanOrEqual(3)
        expect(contrastRatio(variables['--on-signal'], variables['--signal'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--ink'], variables['--header-bg'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--notice-ink'], variables['--notice-bg'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--notice-action-ink'], variables['--notice-bg'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--on-accent-muted'], color)).toBeGreaterThanOrEqual(4.5)
        for (const text of ['--ink', '--muted', '--accent-text', '--danger']) {
          for (const surface of ['--paper', '--chat-bg', '--bubble-in']) {
            expect(contrastRatio(variables[text], variables[surface]), `${theme.name} ${text} on ${surface}`).toBeGreaterThanOrEqual(4.5)
          }
        }
        expect(contrastRatio(variables['--avatar-room-ink'], variables['--avatar-room-bg'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--tool-format'], palette.surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--tool-ai'], palette.surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--code-ink'], variables['--code-bg'])).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--code-muted'], variables['--code-toolbar-bg'])).toBeGreaterThanOrEqual(4.5)
        for (const hljsToken of ['--hljs-comment', '--hljs-keyword', '--hljs-string', '--hljs-number', '--hljs-title', '--hljs-built-in', '--hljs-attr']) {
          expect(contrastRatio(variables[hljsToken], variables['--code-bg']), `${theme.name} ${hljsToken}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('keeps sidebar text readable over pure black and pure white glass backdrops in every theme', () => {
    // Liquid glass sidebar: color-mix(in srgb, var(--sidebar-bg) 92%, transparent)
    // over the window backdrop. OLED black has no glass, so its solid sidebar is checked directly.
    for (const theme of themes) {
      const palette = themePaletteFor(theme.id)
      const variables = themeCssVariables(theme.id, defaultAccentForTheme(theme.id), theme.bubbleColor)
      const surfaces = theme.id === 'oled-black'
        ? [{ label: 'on its solid surface', effective: palette.sidebar }]
        : ['#000000', '#ffffff'].map((backdrop) => ({ label: `over ${backdrop}`, effective: mixHex(palette.sidebar, backdrop, 0.08) }))
      for (const { label, effective } of surfaces) {
        expect(contrastRatio(variables['--sidebar-ink'], effective), `${theme.name} sidebar ink ${label}`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(variables['--sidebar-muted'], effective), `${theme.name} sidebar muted ${label}`).toBeGreaterThanOrEqual(4.5)
      }
      // Local AI rows are tinted from the sidebar panel, so their text must read on it too.
      expect(contrastRatio(variables['--sidebar-ink'], variables['--sidebar-panel']), `${theme.name} sidebar ink on panel`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(variables['--sidebar-muted'], variables['--sidebar-panel']), `${theme.name} sidebar muted on panel`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('defines twelve unique themes that are each light or dark', () => {
    expect(themes).toHaveLength(12)
    expect(new Set(themes.map((theme) => theme.id)).size).toBe(12)
    expect(new Set(themes.map((theme) => theme.name)).size).toBe(12)
    expect(themes.every((theme) => theme.mode === 'light' || theme.mode === 'dark')).toBe(true)
    expect(themes.filter((theme) => theme.mode === 'light')).toHaveLength(5)
    expect(themes.filter((theme) => theme.mode === 'dark')).toHaveLength(7)
  })

  it('keeps ids compatible with legacy slugified preference values', () => {
    for (const theme of themes) {
      expect(theme.id).toBe(theme.name.toLowerCase().replace(/ /g, '-'))
      expect(themeIdForPreference(theme.name, false)).toBe(theme.id)
      expect(themeIdForPreference(theme.name, true)).toBe(theme.id)
    }
  })

  it('follows the system scheme for System default and degrades gracefully for unknown values', () => {
    expect(themeIdForPreference(SYSTEM_THEME_NAME, true)).toBe('dark')
    expect(themeIdForPreference(SYSTEM_THEME_NAME, false)).toBe('light')
    expect(themeModeForPreference(SYSTEM_THEME_NAME, true)).toBe('dark')
    expect(themeModeForPreference(SYSTEM_THEME_NAME, false)).toBe('light')
    expect(themeIdForPreference('Something else', true)).toBe('something-else')
    expect(defaultBubbleColorForTheme('something-else')).toBe('#236b52')
    expect(defaultAccentForTheme('light').name).toBe('Ocean')
    expect(defaultAccentForTheme('something-else').name).toBe('Ocean')
  })

  it('resolves modes, accents, and bubble colors per theme', () => {
    expect(findThemeByName('oled black')?.mode).toBe('dark')
    expect(findThemeByName('neon')?.mode).toBe('dark')
    expect(findThemeByName('vs code')?.id).toBe('vs-code')
    expect(findThemeByName('bosco')?.mode).toBe('light')
    expect(themeModeForPreference('Dracula', false)).toBe('dark')
    expect(themeModeForPreference('Sepia', true)).toBe('light')
    expect(defaultBubbleColorForTheme('bosco')).toBe('#276d4b')
    expect(defaultBubbleColorForTheme('rosa')).toBe('#ad3f60')
    expect(defaultBubbleColorForTheme('midnight')).toBe('#3e6fc2')
    expect(defaultBubbleColorForTheme('solarized')).toBe('#1c6ea8')
    expect(defaultBubbleColorForTheme('neon')).toBe('#b018c7')
    expect(defaultBubbleColorForTheme('vs-code')).toBe('#264f78')
    expect(defaultAccentForTheme('bosco').name).toBe('Forest')
    expect(defaultAccentForTheme('rosa').name).toBe('Rose')
    expect(defaultAccentForTheme('neon').name).toBe('Neon')
    expect(defaultAccentForTheme('dracula').base).toBe('#7e5fd4')
    expect(defaultAccentForTheme('vs-code').base).toBe('#0078d4')
  })

  it('dims the page behind a dialog more in dark themes', () => {
    for (const theme of themes) {
      const scrim = themeCssVariables(theme.id, accentPaletteFor('#236b52'), '#236b52')['--scrim']
      expect(scrim, theme.name).toBe(theme.mode === 'dark' ? 'rgba(0, 0, 0, 0.56)' : 'rgba(0, 0, 0, 0.3)')
    }
  })

  it('uses each theme signature accent and bubble unless overridden', () => {
    const lightDefault = resolveThemeColors('light', '', '')
    expect(lightDefault.accentPalette.name).toBe('Ocean')
    expect(lightDefault.bubbleColor).toBe('#28718f')
    expect(lightDefault.hasCustomColors).toBe(false)

    const draculaDefault = resolveThemeColors('dracula', '', '')
    expect(draculaDefault.accentPalette.base).toBe('#7e5fd4')
    expect(draculaDefault.bubbleColor).toBe('#7154c4')
    expect(draculaDefault.hasCustomColors).toBe(false)

    const draculaRose = resolveThemeColors('dracula', 'Rose', '')
    expect(draculaRose.accentPalette.name).toBe('Rose')
    expect(draculaRose.bubbleColor).toBe('#a74761')
    expect(draculaRose.hasCustomColors).toBe(true)

    const customBubble = resolveThemeColors('dracula', 'Rose', '#123456')
    expect(customBubble.bubbleColor).toBe('#123456')
    expect(customBubble.hasCustomColors).toBe(true)
  })

  it('keeps all 12 light and dark sender colors readable across every theme surface', () => {
    for (const theme of themes) {
      const surface = themePaletteFor(theme.id).surface
      const variables = themeCssVariables(theme.id, defaultAccentForTheme(theme.id), theme.bubbleColor)
      for (let index = 0; index < 12; index++) {
        const color = variables[`--sender-color-${index}`]
        expect(color, `${theme.name} --sender-color-${index}`).toMatch(/^#[0-9a-fA-F]{6}$/)
        expect(contrastRatio(color, surface), `${theme.name} --sender-color-${index} (${color})`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
