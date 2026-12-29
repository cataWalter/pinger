import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, RotateCw } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { accentPresets, isAccentHex } from './accent'
import { SYSTEM_THEME_NAME, defaultAccentForTheme, findThemeByName, resolveThemeColors, themeIdForPreference, themePaletteFor, themes as appearanceThemes } from './themes'
import { chatWallpapers, describeError, preferenceBoolean, preferenceNumber, preferenceString } from './appShared'
import { diskCacheRestartRequired, lowSpecRestartRequired } from './dom'
import { DISK_CACHE_PREFERENCE, LOW_SPEC_PREFERENCE } from './preferences'
import { PreferenceRange, PreferenceToggle, SettingRow, SettingsGroup, SettingsSection, type PreferenceTabProps } from './SettingsControls'
import { ErrorNotice } from './ErrorNotice'

export function AppearanceSettingsTab({ preferences, onPreferenceChange }: PreferenceTabProps) {
  const { t } = useTranslation()
  const [restarting, setRestarting] = useState(false)
  const [restartError, setRestartError] = useState('')
  const lowSpecEnabled = preferenceBoolean(preferences, LOW_SPEC_PREFERENCE)
  const diskCacheEnabled = preferenceBoolean(preferences, DISK_CACHE_PREFERENCE)
  const needsRestart = lowSpecRestartRequired(lowSpecEnabled) || diskCacheRestartRequired(diskCacheEnabled)

  async function restartForLowSpec() {
    if (restarting) return
    setRestarting(true)
    setRestartError('')
    try {
      await AppService.RestartApp()
    } catch (error) {
      setRestartError(describeError(error))
      setRestarting(false)
    }
  }
  const theme = preferenceString(preferences, 'appearance.theme', SYSTEM_THEME_NAME)
  const systemPrefersDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
  const resolvedThemeID = themeIdForPreference(theme, systemPrefersDark)
  const activeTheme = findThemeByName(theme)
  const themeDescription = activeTheme
    ? t('settingsExtra.appearance.themeModeDescription', { name: activeTheme.name, mode: activeTheme.mode })
    : theme === SYSTEM_THEME_NAME
      ? t('settingsExtra.appearance.themeSystemDescription')
      : ''
  const fontSize = preferenceString(preferences, 'appearance.font_size', 'Medium')
  const accentPreference = preferenceString(preferences, 'appearance.accent_color', '')
  const explicitBubble = preferenceString(preferences, 'appearance.bubble_color', '')
  const { accentPalette: activeAccentPalette, bubbleColor: safeBubbleColor, hasCustomColors } = resolveThemeColors(resolvedThemeID, accentPreference, explicitBubble)
  const activeWallpaper = chatWallpapers.find((wallpaper) => wallpaper.name === preferenceString(preferences, 'appearance.chat_wallpaper', 'None')) ?? chatWallpapers[0]

  return (
    <SettingsSection title={t('settingsLabels.appearance.title')}>
      <SettingsGroup title={t('settingsLabels.appearance.themeGroup')}>
        <SettingRow label={t('settingsLabels.appearance.theme')} hint={t('settingsExtra.appearance.themeHint', { description: themeDescription })}>
          <select aria-label={t('settingsLabels.appearance.theme')} value={theme} onChange={(event) => onPreferenceChange('appearance.theme', event.target.value)}>
            <option value={SYSTEM_THEME_NAME}>{SYSTEM_THEME_NAME}</option>
            {appearanceThemes.map((entry) => <option key={entry.id} value={entry.name}>{entry.name} ({entry.mode})</option>)}
          </select>
        </SettingRow>
        <div className="theme-previews" role="group" aria-label={t('settingsLabels.appearance.themePreviews')}>
          {appearanceThemes.map((entry) => {
            const palette = themePaletteFor(entry.id)
            const entryAccent = defaultAccentForTheme(entry.id)
            const entryBubble = entry.id === 'light' || entry.id === 'dark' ? entryAccent.base : entry.bubbleColor
            return <button key={entry.id} className={`theme-preview${theme === entry.name ? ' is-selected' : ''}`} type="button" aria-label={t('settingsLabels.appearance.themeOption', { name: entry.name })} aria-pressed={theme === entry.name} onClick={() => onPreferenceChange('appearance.theme', entry.name)}>
              <span className="theme-preview-art" aria-hidden="true" style={{
                '--p-bg': palette.canvas,
                '--p-sb': palette.sidebar,
                '--p-si': palette.sidebarText,
                '--p-sf': palette.surface,
                '--p-bd': palette.border,
                '--p-ac': entryAccent.bright,
                '--p-sg': palette.signal,
                '--p-bb': entryBubble,
              } as CSSProperties}>
                <span className="theme-preview-sidebar" />
                <span className="theme-preview-conversation">
                  <span className="theme-preview-composer" />
                </span>
              </span>
              <span className="theme-preview-label">
                <span>{entry.name}</span>
                <small className="theme-preview-mode">{entry.mode}</small>
              </span>
            </button>
          })}
        </div>
        <SettingRow label={t('settingsLabels.appearance.fontSize')} hint={t('settingsLabels.appearance.fontSizeHint')}>
          <select aria-label={t('settingsLabels.appearance.fontSize')} value={fontSize} onChange={(event) => onPreferenceChange('appearance.font_size', event.target.value)}>
            {([['Small', 'small'], ['Medium', 'medium'], ['Large', 'large']] as const).map(([value, key]) => <option key={value} value={value}>{t(`settingsLabels.appearance.${key}`)}</option>)}
          </select>
        </SettingRow>
        <SettingRow label={t('settingsLabels.appearance.zoom')} hint={t('settingsLabels.appearance.zoomHint')}>
          <PreferenceRange label={t('settingsLabels.appearance.zoom')} min={75} max={125} step={5} value={preferenceNumber(preferences, 'appearance.zoom', 100, 75, 125)} onChange={(value) => onPreferenceChange('appearance.zoom', value)} />
        </SettingRow>
        <PreferenceToggle label={t('settingsLabels.appearance.pointerCursor')} checked={preferenceBoolean(preferences, 'appearance.pointer_cursor', true)} onChange={(value) => onPreferenceChange('appearance.pointer_cursor', value)} />
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.appearance.colorsGroup')}>
        <SettingRow label={t('settingsLabels.appearance.bubbleColor')} hint={t('settingsLabels.appearance.bubbleColorHint')}>
          <input className="color-input" type="color" value={safeBubbleColor} onChange={(event) => onPreferenceChange('appearance.bubble_color', event.target.value)} aria-label={t('settingsLabels.appearance.bubbleColor')} />
        </SettingRow>
        <SettingRow label={t('settingsLabels.appearance.accent')} hint={t('settingsLabels.appearance.accentHint')} className="accent-setting-row" interactive={false}>
          <div className="accent-palette" role="group" aria-label={t('settingsLabels.appearance.accentGroup')}>
            {accentPresets.map((palette) => <button key={palette.name} className="accent-swatch" type="button" aria-label={t('settingsLabels.appearance.accentOption', { name: palette.name })} aria-pressed={activeAccentPalette.name === palette.name} title={palette.name} style={{ '--swatch': palette.base } as CSSProperties} onClick={() => onPreferenceChange('appearance.accent_color', palette.name)}>
              {activeAccentPalette.name === palette.name && <Check size={14} />}
            </button>)}
            <label className={`accent-swatch accent-swatch-custom${isAccentHex(accentPreference) ? ' is-selected' : ''}`} title={t('settingsLabels.appearance.customColor')} style={{ '--swatch': activeAccentPalette.base } as CSSProperties}>
              <input type="color" value={activeAccentPalette.base} aria-label={t('settingsLabels.appearance.customAccent')} onChange={(event) => onPreferenceChange('appearance.accent_color', event.target.value)} />
              {isAccentHex(accentPreference) && <Check size={14} />}
            </label>
          </div>
        </SettingRow>
        {hasCustomColors && (
          <SettingRow label={t('settingsLabels.appearance.themeColors')} hint={t('settingsLabels.appearance.themeColorsHint')} interactive={false}>
            <button
              className="settings-command"
              type="button"
              onClick={() => {
                if (accentPreference) void onPreferenceChange('appearance.accent_color', '')
                if (explicitBubble) void onPreferenceChange('appearance.bubble_color', '')
              }}
            >
              {t('settingsLabels.appearance.useThemeColors')}
            </button>
          </SettingRow>
        )}
        <SettingRow label={t('settingsLabels.appearance.wallpaper')} hint={t('settingsLabels.appearance.wallpaperHint')} className="accent-setting-row" interactive={false}>
          <div className="wallpaper-picker" role="group" aria-label={t('settingsLabels.appearance.wallpaper')}>
            {chatWallpapers.map((wallpaper) => <button key={wallpaper.name} className="wallpaper-swatch" data-wallpaper={wallpaper.name.toLowerCase()} type="button" aria-label={t('settingsLabels.appearance.wallpaperOption', { name: wallpaper.name })} aria-pressed={activeWallpaper.name === wallpaper.name} title={wallpaper.name} onClick={() => onPreferenceChange('appearance.chat_wallpaper', wallpaper.name)}>
              {activeWallpaper.name === wallpaper.name && <Check size={13} />}
            </button>)}
          </div>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.appearance.roomListGroup')}>
        <PreferenceToggle label={t('settingsLabels.appearance.showPreviews')} checked={preferenceBoolean(preferences, 'sidebar.show_previews', true)} onChange={(value) => onPreferenceChange('sidebar.show_previews', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.showUnreadCounts')} checked={preferenceBoolean(preferences, 'sidebar.show_unread_counts', true)} onChange={(value) => onPreferenceChange('sidebar.show_unread_counts', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.compactList')} checked={preferenceBoolean(preferences, 'sidebar.compact_chat_list')} onChange={(value) => onPreferenceChange('sidebar.compact_chat_list', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.networkLabels')} checked={preferenceBoolean(preferences, 'sidebar.network_icons')} onChange={(value) => onPreferenceChange('sidebar.network_icons', value)} />
        <SettingRow label={t('settingsLabels.appearance.favoriteChats')} hint={t('settingsLabels.appearance.favoriteChatsHint')}>
          <select aria-label={t('settingsLabels.appearance.favoriteChats')} value={preferenceString(preferences, 'sidebar.pinned_style', 'Top of list')} onChange={(event) => onPreferenceChange('sidebar.pinned_style', event.target.value)}>
            <option value="Top of list">{t('settingsLabels.appearance.topOfList')}</option>
            <option value="Star only">{t('settingsLabels.appearance.starOnly')}</option>
          </select>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.appearance.messagesGroup')}>
        <PreferenceToggle label={t('settingsLabels.appearance.animateMessages')} checked={preferenceBoolean(preferences, 'appearance.message_animations', true)} onChange={(value) => onPreferenceChange('appearance.message_animations', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.showTimestamps')} checked={preferenceBoolean(preferences, 'appearance.show_timestamps', true)} onChange={(value) => onPreferenceChange('appearance.show_timestamps', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.hideMedia')} checked={preferenceBoolean(preferences, 'appearance.hide_images_and_videos')} onChange={(value) => onPreferenceChange('appearance.hide_images_and_videos', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.urlPreviews')} checked={preferenceBoolean(preferences, 'messages.url_previews', true)} onChange={(value) => onPreferenceChange('messages.url_previews', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.urlPreviewsEncrypted')} checked={preferenceBoolean(preferences, 'messages.url_previews_encrypted')} onChange={(value) => onPreferenceChange('messages.url_previews_encrypted', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.hideDeleted')} checked={preferenceBoolean(preferences, 'appearance.hide_deleted_messages')} onChange={(value) => onPreferenceChange('appearance.hide_deleted_messages', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.balancedText')} checked={preferenceBoolean(preferences, 'appearance.balanced_text')} onChange={(value) => onPreferenceChange('appearance.balanced_text', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.time24Hour')} checked={preferenceBoolean(preferences, 'appearance.time_24_hour')} onChange={(value) => onPreferenceChange('appearance.time_24_hour', value)} />
        <PreferenceToggle label={t('settingsLabels.appearance.relativeTimestamps')} checked={preferenceBoolean(preferences, 'appearance.relative_timestamps')} onChange={(value) => onPreferenceChange('appearance.relative_timestamps', value)} />
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.appearance.performanceGroup')}>
        <PreferenceToggle label={t('settingsLabels.appearance.lowSpec')} checked={lowSpecEnabled} onChange={(value) => {
          setRestartError('')
          onPreferenceChange(LOW_SPEC_PREFERENCE, value)
        }} />
        <p className="settings-note">{t('settingsExtra.appearance.lowSpecNote')}</p>
        <PreferenceToggle label={t('settingsLabels.appearance.diskCache')} checked={diskCacheEnabled} onChange={(value) => {
          setRestartError('')
          onPreferenceChange(DISK_CACHE_PREFERENCE, value)
        }} />
        <p className="settings-note">{t('settingsExtra.appearance.diskCacheNote')}</p>
        {needsRestart && (
          <button className="settings-command" type="button" disabled={restarting} onClick={() => void restartForLowSpec()}>
            <RotateCw size={15} />
            {restarting ? t('settingsExtra.appearance.restarting') : t('settingsExtra.appearance.restartAction')}
          </button>
        )}
        {restartError && <ErrorNotice message={restartError} onDismiss={() => setRestartError('')} />}
      </SettingsGroup>
    </SettingsSection>
  )
}
