import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { languageOptions } from './i18n'
import { builtInQuickReactions } from './appConstants'
import { customQuickReactionsError } from './preferences'
import { describeError, preferenceBoolean, preferenceString } from './appShared'
import { PreferenceToggle, SettingRow, SettingsGroup, SettingsSection, type PreferenceTabProps } from './SettingsControls'
import { ErrorNotice } from './ErrorNotice'

function defaultReactionChoices(saved: string) {
  return builtInQuickReactions.includes(saved) ? builtInQuickReactions : [saved, ...builtInQuickReactions]
}

function CustomQuickReactionsRow({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState('')
  return (
    <SettingRow label={t('settingsLabels.general.customQuickReactions')} hint={error ? <ErrorNotice message={error} onDismiss={() => setError('')} /> : t('settingsLabels.general.customQuickReactionsHint')}>
      <input
        type="text"
        aria-label={t('settingsLabels.general.customQuickReactions')}
        aria-invalid={Boolean(error)}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(customQuickReactionsError(event.target.value))
        }}
        onBlur={() => {
          const message = customQuickReactionsError(draft)
          setError(message)
          const normalized = draft.trim().split(/\s+/).filter(Boolean).join(' ')
          if (!message && normalized !== value) onCommit(normalized)
        }}
      />
    </SettingRow>
  )
}

type GeneralSettingsTabProps = PreferenceTabProps & {
  audioInputDevices: MediaDeviceInfo[]
  selectedAudioInputDeviceId: string
  onArchiveInactiveRooms: () => Promise<void>
}

export function GeneralSettingsTab({ preferences, onPreferenceChange, audioInputDevices, selectedAudioInputDeviceId, onArchiveInactiveRooms }: GeneralSettingsTabProps) {
  const { t } = useTranslation()
  const downloadFolder = preferenceString(preferences, 'downloads.folder', '')
  const [downloadError, setDownloadError] = useState('')
  const [archiveAgeDraft, setArchiveAgeDraft] = useState(preferenceString(preferences, 'archive.older_than_days', '90'))
  const [archiveAgeError, setArchiveAgeError] = useState('')

  async function chooseDownloadFolder() {
    setDownloadError('')
    try {
      const folder = await AppService.ChooseDownloadFolder()
      if (folder) onPreferenceChange('downloads.folder', folder)
    } catch (folderError) {
      setDownloadError(describeError(folderError))
    }
  }

  function saveArchiveAge(draft: string) {
    const days = Number(draft)
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      setArchiveAgeError(t('settingsLabels.general.inactiveAgeError'))
      return
    }
    const value = String(days)
    setArchiveAgeDraft(value)
    setArchiveAgeError('')
    void onPreferenceChange('archive.older_than_days', value)
  }

  return (
    <SettingsSection title={t('settings.general')}>
      <SettingsGroup title={t('settingsLabels.general.languageGroup')}>
        <SettingRow label={t('settings.language')} hint={t('settings.languageHint')}>
          <select aria-label={t('settings.language')} value={preferenceString(preferences, 'general.language', 'system')} onChange={(event) => onPreferenceChange('general.language', event.target.value)}>
            {languageOptions.map((option) => <option key={option.value} value={option.value}>{t(option.labelKey)}</option>)}
          </select>
        </SettingRow>
        <p className="settings-note" role="note">{t('settings.translationNotice')}</p>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.general.windowGroup')}>
        <PreferenceToggle label={t('settingsLabels.general.launchAtLogin')} checked={preferenceBoolean(preferences, 'system.launch_at_startup')} onChange={(value) => onPreferenceChange('system.launch_at_startup', value)} />
        <PreferenceToggle label={t('settingsLabels.general.minimizeToTray')} checked={preferenceBoolean(preferences, 'window.minimize_to_tray', true)} onChange={(value) => onPreferenceChange('window.minimize_to_tray', value)} />
        <PreferenceToggle label={t('settingsLabels.general.startMinimized')} checked={preferenceBoolean(preferences, 'window.start_minimized')} onChange={(value) => onPreferenceChange('window.start_minimized', value)} />
        <PreferenceToggle label={t('settingsLabels.general.quitOnClose')} checked={preferenceBoolean(preferences, 'window.quit_on_close')} onChange={(value) => onPreferenceChange('window.quit_on_close', value)} />
        <PreferenceToggle label={t('settingsLabels.general.showMenuBarIcon')} checked={preferenceBoolean(preferences, 'window.menu_bar_icon', true)} onChange={(value) => onPreferenceChange('window.menu_bar_icon', value)} />
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.general.downloadsGroup')}>
        <SettingRow label={t('settingsLabels.general.downloadFolder')} hint={downloadFolder || t('settingsLabels.general.defaultDownloadFolder')} interactive={false}>
          <span>
            <button type="button" className="settings-command" onClick={() => void chooseDownloadFolder()}>{t('settingsLabels.general.choose')}</button>
            {downloadFolder && <button type="button" className="settings-command" onClick={() => onPreferenceChange('downloads.folder', '')}>{t('settingsLabels.general.useDefault')}</button>}
          </span>
        </SettingRow>
        {downloadError && <ErrorNotice message={downloadError} onDismiss={() => setDownloadError('')} />}
        <PreferenceToggle label={t('settingsLabels.general.askEachTime')} checked={preferenceBoolean(preferences, 'downloads.ask_each_time')} onChange={(value) => onPreferenceChange('downloads.ask_each_time', value)} />
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.general.reactionsGroup')}>
        <PreferenceToggle label={t('settingsLabels.general.showQuickPicker')} checked={preferenceBoolean(preferences, 'reactions.quick_enabled', true)} onChange={(value) => onPreferenceChange('reactions.quick_enabled', value)} />
        <SettingRow label={t('settingsLabels.general.defaultReaction')} hint={t('settingsLabels.general.defaultReactionHint')}>
          <select aria-label={t('settingsLabels.general.defaultReaction')} value={preferenceString(preferences, 'reactions.default_emoji', '👍')} onChange={(event) => onPreferenceChange('reactions.default_emoji', event.target.value)}>
            {defaultReactionChoices(preferenceString(preferences, 'reactions.default_emoji', '👍')).map((emoji) => <option key={emoji} value={emoji}>{emoji}</option>)}
          </select>
        </SettingRow>
        <SettingRow label={t('settingsLabels.general.quickReactionSet')} hint={t('settingsLabels.general.quickReactionSetHint')}>
          <select aria-label={t('settingsLabels.general.quickReactionSet')} value={preferenceString(preferences, 'reactions.quick_source', 'Frequent')} onChange={(event) => onPreferenceChange('reactions.quick_source', event.target.value)}>
            <option value="Frequent">{t('settingsLabels.general.frequent')}</option>
            <option value="Custom">{t('settingsLabels.general.custom')}</option>
          </select>
        </SettingRow>
        <CustomQuickReactionsRow value={preferenceString(preferences, 'reactions.custom_emojis', '')} onCommit={(value) => onPreferenceChange('reactions.custom_emojis', value)} />
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.general.inboxGroup')}>
        <SettingRow label={t('settingsLabels.general.afterRead')} hint={t('settingsLabels.general.afterReadHint')}>
          <select aria-label={t('settingsLabels.general.afterRead')} value={preferenceString(preferences, 'inbox.after_read', 'stay')} onChange={(event) => onPreferenceChange('inbox.after_read', event.target.value)}>
            <option value="stay">{t('settingsLabels.general.stayInRoom')}</option>
            <option value="next_visible">{t('settingsLabels.general.nextVisible')}</option>
            <option value="next_unread">{t('settingsLabels.general.nextUnread')}</option>
            <option value="none">{t('settingsLabels.general.clearSelection')}</option>
          </select>
        </SettingRow>
        <SettingRow label={t('settingsLabels.general.afterArchive')} hint={t('settingsLabels.general.afterArchiveHint')}>
          <select aria-label={t('settingsLabels.general.afterArchive')} value={preferenceString(preferences, 'archive.next_room', 'next_visible')} onChange={(event) => onPreferenceChange('archive.next_room', event.target.value)}>
            <option value="next_visible">{t('settingsLabels.general.nextVisible')}</option>
            <option value="next_unread">{t('settingsLabels.general.nextUnread')}</option>
            <option value="none">{t('settingsLabels.general.clearSelection')}</option>
          </select>
        </SettingRow>
        <PreferenceToggle label={t('settingsLabels.general.autoArchive')} checked={preferenceBoolean(preferences, 'archive.automatic')} onChange={(value) => onPreferenceChange('archive.automatic', value)} />
        <SettingRow label={t('settingsLabels.general.inactiveAge')} hint={t('settingsLabels.general.inactiveAgeHint')}>
          <input type="number" min="1" max="3650" step="1" value={archiveAgeDraft} aria-label={t('settingsLabels.general.inactiveAge')} aria-invalid={Boolean(archiveAgeError)} onChange={(event) => { setArchiveAgeDraft(event.target.value); setArchiveAgeError('') }} onBlur={() => saveArchiveAge(archiveAgeDraft)} />
        </SettingRow>
        {archiveAgeError && <ErrorNotice message={archiveAgeError} onDismiss={() => setArchiveAgeError('')} />}
        <button className="settings-command" type="button" onClick={() => void onArchiveInactiveRooms()}><Archive size={15} />{t('settingsLabels.general.archiveInactive')}</button>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.general.voiceGroup')}>
        <SettingRow label={t('settingsLabels.general.microphone')} hint={t('settingsLabels.general.microphoneHint')}>
          <select value={selectedAudioInputDeviceId} aria-label={t('settingsLabels.general.microphone')} onChange={(event) => onPreferenceChange('audio.input_device', event.target.value)}>
            <option value="">{t('settingsLabels.general.systemDefault')}</option>
            {audioInputDevices.map((device, index) => <option key={device.deviceId || index} value={device.deviceId}>{device.label || t('settingsLabels.general.microphoneIndex', { index: index + 1 })}</option>)}
          </select>
        </SettingRow>
        <PreferenceToggle label={t('settingsLabels.general.autoplayNext')} checked={preferenceBoolean(preferences, 'voice.autoplay_next')} onChange={(value) => onPreferenceChange('voice.autoplay_next', value)} />
      </SettingsGroup>
    </SettingsSection>
  )
}

export function HistorySettingsTab({ preferences, onPreferenceChange }: PreferenceTabProps) {
  const { t } = useTranslation()
  return (
    <SettingsSection title={t('settingsLabels.general.historyTitle')}>
      <SettingsGroup title={t('settingsLabels.general.loadingGroup')}>
        <SettingRow label={t('settingsLabels.general.messagesToLoad')} hint={t('settingsLabels.general.messagesToLoadHint')}>
          <select aria-label={t('settingsLabels.general.messagesToLoad')} value={preferenceString(preferences, 'history.initial_messages', '100')} onChange={(event) => onPreferenceChange('history.initial_messages', event.target.value)}>
            {['25', '50', '100', '250', '500', '1000'].map((value) => <option key={value} value={value}>{Number(value).toLocaleString()}</option>)}
          </select>
        </SettingRow>
      </SettingsGroup>
    </SettingsSection>
  )
}
