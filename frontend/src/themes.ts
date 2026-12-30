import { DEFAULT_ACCENT_NAME, accentPaletteFor, accessibleColor, contrastRatio, mixHex, readableForeground, type AccentPalette } from './accent'

export type ThemeMode = 'light' | 'dark'

export interface ThemeDefinition {
  /** Stored preference value, e.g. "OLED black". */
  name: string
  /** Value used for the `data-theme` attribute, e.g. "oled-black". */
  id: string
  /** Whether the theme is a light or dark theme. */
  mode: ThemeMode
  /** Default outgoing message bubble color for this theme. */
  bubbleColor: string
}

export const SYSTEM_THEME_NAME = 'System default'

export const themes: ThemeDefinition[] = (
  [
    ['Light', 'l', '236b52'],
    ['Dark', 'd', '236b52'],
    ['VS Code', 'd', '264f78'],
    ['OLED black', 'd', '1e5c47'],
    ['Bosco', 'l', '276d4b'],
    ['Rosa', 'l', 'ad3f60'],
    ['Dracula', 'd', '7154c4'],
    ['Midnight', 'd', '3e6fc2'],
    ['Slate', 'd', '4b7391'],
    ['Solarized', 'l', '1c6ea8'],
    ['Sepia', 'l', '7d4e22'],
    ['Neon', 'd', 'b018c7'],
  ] as const
).map(([name, m, bubble]) => ({
  name,
  id: name.toLowerCase().replace(/ /g, '-'),
  mode: m === 'l' ? 'light' : 'dark',
  bubbleColor: `#${bubble}`,
}))

export interface ThemeCodePalette {
  bg: string
  toolbar: string
  border: string
  text: string
  muted: string
  comment: string
  keyword: string
  string: string
  number: string
  title: string
  builtIn: string
  attr: string
}

export interface ThemePalette {
  canvas: string
  surface: string
  panel: string
  text: string
  muted: string
  border: string
  sidebar: string
  sidebarText: string
  sidebarMuted: string
  danger: string
  signal: string
  toolFormat: string
  toolAi: string
  shadowInk: string
  code: ThemeCodePalette
}

const accentSpecs = [
  DEFAULT_ACCENT_NAME, DEFAULT_ACCENT_NAME, '0078d43794ff', '2c856652c99e',
  'Forest', 'Rose', '7e5fd4bd93f9', '3b70cc7aa2f7',
  '4c7c9988c0d0', '1d75b52aa198', '8a5a2bb87e44', 'Neon',
]

const paletteRows = [
  'f2f5f8ffffffebf0f518202c556070d6dde7e7ecf218202c556070bd313ac87a142868b87346c4111923f6f8fbedf1f7d6dee95a6678c023360b4d8c0c52a3733bc79a3e0014662c',
  '1415191c1e24252830f0f2f59ea6b43438420f1014f0f2f59ea6b4ff7b82e8a23a6ea8efa98af00000000d0f1315181f2c303a8d96a6ff7d789ad0ff7ac2ffd4aaffffb0677ee78d',
  '1f1f1f2525262d2d30eaeaea9d9fa638383c181818e6e6e69a9ca4f48771d9b2264da6ffc586c00000001717181f1f213434387cb5645da6e3da9b81b8d4abe0dfaa54cfb69cdcfe',
  '000000090a0d12141af6f7fa9ca3b2262830000000f6f7fa9ca3b2ff858df0b44373b4ffb594ff0000000000000a0b0e2427318f97a8ff85938ee3ff85baffd9b5ffffba7576eba0',
  'e9f0ebfdfefde0ebe31b312551685bc8d9ce132e22eef6f0a9c0b1b5353cc77e1d1e687a6944940d2217f2f7f3e5efe8c5d7cb51695ba62d421b643f1b5d7a6643968e4d12246635',
  'f6ebeffffcfdf1dfe6371d2c745466e3c9d4311928fff0f6d4b5c6b82a3bc96f324c579c9c2d6e2c1121fbf3f6f4e4ebe2c6d2705163a6244e206354563e968b411e78347827613d',
  '282a363033443a3d52f8f8f2a8b0d64d516c1f2029f8f8f2a8b0d6ff6e6effb86c8be9fdff79c6090a101d1e2724253044475a8f98c7ff79c6f1fa8cbd93f950fa7b8be9fdffb86c',
  '0d15241420361c2c48eaf1fc9db4d82c4166090f1beaf1fc9db4d8ff8b94f2b9507aa2f7bb9af7020610080e1a0e172a2538597e95bd7aa2f79ece6aff9e64bb9af77dcfffe0af68',
  '2429332e344038404eeceff4adb9cc4953651d222beceff4adb9cceb7c87ebcb8b88c0d0b48ead090d141b20292228333d47598998b38ab0d6a6c48ec49dc088c0d08ec4c2ebcb8b',
  'eee8d5fdf6e3f4edd82e4750536b72d6ceb5073642fdf6e3a2bab9c93330cb4b161e6fa86c52b52e240ef8f1dceee7d2d5cdb3566c735e6f00167069b0246a19669eb341127c5d00',
  'efe4d1fcf7ede7dac33f31246d5a47d7c6ab38291ffbf1e2cfbda3ab342fc4761c2b5f7a7643732d1e10f5ecdaeadec7d4c2a66d5a479a34253e6126275875763b6e914d1450601f',
  '0b0a141312221c1b32f6f4ffa9a6cf322f5607060df6f4ffa9a6cfff528600e5ff4df3ffff5ec400000006060b0d0c182f2a52908bbfff5ec452f2ffc996ff66ffaaffd166ff8a80',
]

function unpackPalette(row: string): ThemePalette {
  const h = (row.match(/.{6}/g) ?? []).map((hex) => `#${hex}`)
  return {
    canvas: h[0], surface: h[1], panel: h[2], text: h[3], muted: h[4], border: h[5],
    sidebar: h[6], sidebarText: h[7], sidebarMuted: h[8], danger: h[9], signal: h[10], toolFormat: h[11], toolAi: h[12], shadowInk: h[13],
    code: { bg: h[14], toolbar: h[15], border: h[16], text: h[3], muted: h[4], comment: h[17], keyword: h[18], string: h[19], number: h[20], title: h[21], builtIn: h[22], attr: h[23] },
  }
}

const themePalettes: Record<string, ThemePalette> = Object.fromEntries(
  themes.map((theme, index) => [theme.id, unpackPalette(paletteRows[index])]),
)

export function themePaletteFor(themeID: string): ThemePalette {
  return themePalettes[themeID] ?? themePalettes.light
}

/** Curated accent palette used for a theme when the user has not chosen an accent override. */
export function defaultAccentForTheme(themeID: string): AccentPalette {
  const index = themes.findIndex((theme) => theme.id === themeID)
  const spec = index >= 0 ? accentSpecs[index] : DEFAULT_ACCENT_NAME
  if (!/^[0-9a-f]{12}$/.test(spec)) return accentPaletteFor(spec)
  const base = `#${spec.slice(0, 6)}`
  return {
    name: 'Theme',
    base,
    bright: `#${spec.slice(6)}`,
    soft: withAlpha(base, 0.16),
    sidebarDeep: mixHex('#0b120f', base, 0.3),
  }
}

function hexChannels(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ]
}

function withAlpha(hex: string, alpha: number): string {
  const [red, green, blue] = hexChannels(hex)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

const senderColorsLight = [
  '#b42336', '#ad4117', '#8c5600', '#5f6600',
  '#1e6e3f', '#0f6a6c', '#0d628c', '#264eb8',
  '#5440b8', '#7b2fa8', '#a3247e', '#963358',
] as const

const senderColorsDark = [
  '#ff8793', '#ff9d73', '#f0b859', '#b8cc60',
  '#66d99a', '#58d1d4', '#63c2f5', '#8caeff',
  '#b09cff', '#d199ff', '#f28cd1', '#f087ab',
] as const

export function themeCssVariables(themeID: string, accent: AccentPalette, bubbleColor: string): Record<string, string> {
  const palette = themePaletteFor(themeID)
  const muted = accessibleColor(palette.muted, palette.surface)
  const isDark = themes.find((theme) => theme.id === themeID)?.mode === 'dark'
  const sidebarActive = mixHex(mixHex(palette.sidebar, palette.sidebarText, 0.11), accent.base, isDark ? 0.14 : 0.1)
  const sidebarMuted = accessibleColor(palette.sidebarMuted, sidebarActive)
  const signal = accessibleColor(palette.signal, palette.surface)
  const selected = mixHex(palette.surface, accent.base, isDark ? 0.16 : 0.12)
  const headerBg = mixHex(palette.surface, palette.canvas, isDark ? 0.3 : 0.14)
  const sidebarHasDarkBg = contrastRatio('#ffffff', palette.sidebar) >= 4.5
  const noticeBg = isDark
    ? mixHex(palette.panel, accent.base, 0.16)
    : sidebarHasDarkBg
      ? mixHex(palette.sidebar, accent.base, 0.18)
      : mixHex('#0b1812', accent.base, 0.3)
  const avatarRoomBg = mixHex(palette.panel, accent.base, isDark ? 0.42 : 0.56)
  // Scrims dim whatever sits behind a dialog. Light themes use a deep green-black so the
  // wash still reads as part of the palette; dark themes use pure black so nothing turns
  // into a muddy tint over already-dark surfaces.
  const scrim = isDark ? '#000000' : '#0b1812'
  const scrimAlpha = isDark ? 0.64 : 0.42
  const { code } = palette
  const danger = accessibleColor(palette.danger, palette.surface)
  const accentText = accessibleColor(accent.base, palette.surface)
  const codeMuted = accessibleColor(code.muted, code.toolbar)
  const ac = (color: string) => accessibleColor(color, code.bg)
  return {
    '--canvas': palette.canvas,
    '--paper': palette.surface,
    '--header-bg': headerBg,
    '--canvas-warm': palette.panel,
    '--ink': palette.text,
    '--muted': muted,
    '--line': palette.border,
    '--line-soft': mixHex(palette.surface, palette.border, 0.52),
    '--surface-hover': palette.panel,
    '--surface-selected': selected,
    '--selected-text': accessibleColor(accent.base, selected),
    '--control-border': accessibleColor(palette.border, palette.panel, 3),
    '--accent-text': accentText,
    '--focus-ring': accessibleColor(accent.base, palette.surface, 3),
    '--on-accent': readableForeground(accent.base),
    '--accent-hover': mixHex(accent.base, readableForeground(accent.base) === '#ffffff' ? '#000000' : '#ffffff', 0.08),
    '--on-bubble': readableForeground(bubbleColor),
    '--danger': danger,
    '--signal': signal,
    '--on-signal': readableForeground(signal),
    '--sidebar-attention': accessibleColor(signal, palette.sidebar, 3),
    '--signal-soft': mixHex(palette.surface, signal, isDark ? 0.18 : 0.12),
    '--forest-deep': noticeBg,
    '--notice-ink': readableForeground(noticeBg) === '#ffffff' ? '#f5f8f6' : palette.text,
    '--notice-action-ink': accessibleColor(accent.bright, noticeBg),
    '--avatar-room-bg': avatarRoomBg,
    '--avatar-room-ink': readableForeground(avatarRoomBg),
    '--tool-format': accessibleColor(palette.toolFormat, palette.surface),
    '--tool-ai': accessibleColor(palette.toolAi, palette.surface),
    '--sidebar-bg': palette.sidebar,
    '--sidebar-ink': palette.sidebarText,
    '--sidebar-muted': sidebarMuted,
    '--sidebar-border': mixHex(palette.sidebar, palette.sidebarText, palette.sidebar === '#000000' ? 0.16 : 0.14),
    '--sidebar-panel': mixHex(palette.sidebar, palette.sidebarText, 0.06),
    '--sidebar-hover': mixHex(palette.sidebar, palette.sidebarText, 0.09),
    '--sidebar-active': sidebarActive,
    '--sidebar-accent': accessibleColor(sidebarHasDarkBg ? accent.bright : accent.base, palette.sidebar),
    '--scrollbar-thumb': mixHex(palette.surface, palette.text, 0.28),
    '--scrollbar-hover': mixHex(palette.surface, palette.text, 0.44),
    '--scrim': withAlpha(scrim, scrimAlpha),
    '--scrim-soft': withAlpha(scrim, scrimAlpha * 0.57),
    '--scrim-strong': withAlpha(scrim, Math.min(scrimAlpha + 0.2, 0.86)),
    '--shadow-ink': hexChannels(palette.shadowInk).join(' '),
    '--selection': withAlpha(accent.base, isDark ? 0.38 : 0.22),
    '--sidebar-scrollbar-thumb': withAlpha(palette.sidebarText, 0.18),
    '--sidebar-scrollbar-hover': withAlpha(palette.sidebarText, 0.32),
    '--code-bg': code.bg,
    '--code-toolbar-bg': code.toolbar,
    '--code-border': code.border,
    '--code-ink': ac(code.text),
    '--code-muted': codeMuted,
    '--code-button-hover': withAlpha(code.text, isDark ? 0.14 : 0.09),
    '--hljs-comment': ac(code.comment),
    '--hljs-keyword': ac(code.keyword),
    '--hljs-string': ac(code.string),
    '--hljs-number': ac(code.number),
    '--hljs-title': ac(code.title),
    '--hljs-built-in': ac(code.builtIn),
    '--hljs-attr': ac(code.attr),
    ...Object.fromEntries((isDark ? senderColorsDark : senderColorsLight).map((color, index) => [`--sender-color-${index}`, color])),
  }
}

export function findThemeByName(name: string): ThemeDefinition | undefined {
  const normalized = name.trim().toLowerCase()
  return themes.find((theme) => theme.name.toLowerCase() === normalized)
}

export function findThemeById(id: string): ThemeDefinition | undefined {
  return themes.find((theme) => theme.id === id)
}

export function isSystemTheme(name: string): boolean {
  return name.trim().toLowerCase() === SYSTEM_THEME_NAME.toLowerCase()
}

/** Resolve a stored theme preference into the `data-theme` slug applied to the app shell. */
export function themeIdForPreference(preference: string, systemPrefersDark: boolean): string {
  const theme = findThemeByName(preference)
  if (theme) return theme.id
  if (isSystemTheme(preference)) return systemPrefersDark ? 'dark' : 'light'
  return preference.trim().toLowerCase().replace(/ /g, '-')
}

/** Default outgoing message bubble color for the active theme. */
export function defaultBubbleColorForTheme(themeId: string): string {
  return findThemeById(themeId)?.bubbleColor ?? '#236b52'
}

/** Resolve active accent palette, outgoing bubble color, and whether either was overridden from theme defaults. */
export function resolveThemeColors(themeID: string, explicitAccent: string, explicitBubble: string): {
  accentPalette: AccentPalette
  bubbleColor: string
  hasCustomColors: boolean
} {
  const hasCustomAccent = Boolean(explicitAccent)
  const accentPalette = hasCustomAccent ? accentPaletteFor(explicitAccent) : defaultAccentForTheme(themeID)
  const hasCustomBubble = /^#[0-9a-fA-F]{6}$/.test(explicitBubble)
  const bubbleColor = hasCustomBubble
    ? explicitBubble
    : hasCustomAccent || themeID === 'light' || themeID === 'dark'
      ? accentPalette.base
      : defaultBubbleColorForTheme(themeID)
  return {
    accentPalette,
    bubbleColor,
    hasCustomColors: hasCustomAccent || hasCustomBubble,
  }
}

/** Whether the given theme preference resolves to a light or dark theme. */
export function themeModeForPreference(preference: string, systemPrefersDark: boolean): ThemeMode {
  const theme = findThemeByName(preference)
  if (theme) return theme.mode
  return systemPrefersDark ? 'dark' : 'light'
}
