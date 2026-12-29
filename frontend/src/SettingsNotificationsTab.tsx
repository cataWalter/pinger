import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { playNotificationSound, preferenceBoolean, preferenceNumber, preferenceString } from './appShared'
import { PreferenceRange, PreferenceToggle, SettingRow, SettingsGroup, SettingsSection, type PreferenceTabProps } from './SettingsControls'

const toneKeys: Array<[string, string]> = [
  ['settingsLabels.notifications.directTone', 'notifications.sound_direct'],
  ['settingsLabels.notifications.mentionTone', 'notifications.sound_mention'],
  ['settingsLabels.notifications.groupTone', 'notifications.sound_group'],
]

export function NotificationsSettingsTab({ preferences, onPreferenceChange }: PreferenceTabProps) {
  const { t } = useTranslation()
  const [notificationPermission, setNotificationPermission] = useState('unsupported')

  useEffect(() => {
    let active = true
    async function refreshNotificationPermission() {
      try {
        const supported = await AppService.NativeNotificationsSupported()
        const permission = supported ? await AppService.NotificationPermission() : 'unsupported'
        if (active) {
          setNotificationPermission((current) => current === 'denied' && permission === 'default' ? current : permission)
        }
      } catch {
        if (active) setNotificationPermission('unsupported')
      }
    }

    void refreshNotificationPermission()
    window.addEventListener('focus', refreshNotificationPermission)
    return () => {
      active = false
      window.removeEventListener('focus', refreshNotificationPermission)
    }
  }, [])

  async function openNotificationSettings() {
    try {
      await AppService.OpenNotificationSettings()
    } catch {
      setNotificationPermission('denied')
    }
  }

  async function enableSystemNotifications() {
    try {
      if (!await AppService.NativeNotificationsSupported()) {
        setNotificationPermission('unsupported')
        return
      }
      if (notificationPermission === 'denied') {
        await openNotificationSettings()
        return
      }
      const permission = await AppService.RequestNotificationPermission()
      setNotificationPermission(permission)
      if (permission === 'denied') await openNotificationSettings()
    } catch {
      setNotificationPermission('unsupported')
    }
  }

  const permissionText = notificationPermission === 'granted'
    ? t('settingsExtra.notifications.permissionAllowed')
    : notificationPermission === 'denied'
      ? t('settingsExtra.notifications.permissionDenied')
      : notificationPermission === 'unsupported'
        ? t('settingsExtra.notifications.permissionUnsupported')
        : t('settingsExtra.notifications.permissionNeeded')
  const permissionAction = notificationPermission === 'granted'
    ? t('settingsExtra.notifications.permissionAllowed')
    : notificationPermission === 'denied'
      ? t('settingsLabels.notifications.openSettings')
      : notificationPermission === 'unsupported'
        ? t('settingsLabels.notifications.unavailable')
        : t('settingsLabels.notifications.enable')

  return (
    <SettingsSection title={t('settingsLabels.notifications.title')} description={t('settingsLabels.notifications.description')}>
      <SettingsGroup title={t('settingsLabels.notifications.systemGroup')}>
        <SettingRow label={t('settingsLabels.notifications.systemPermission')} hint={permissionText} className="notification-permission" interactive={false}>
          <button className="settings-command" type="button" disabled={notificationPermission === 'granted' || notificationPermission === 'unsupported'} onClick={() => void enableSystemNotifications()}><Bell size={14} />{permissionAction}</button>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.notifications.alertsGroup')}>
        <PreferenceToggle label={t('settingsLabels.notifications.enableNotifications')} checked={preferenceBoolean(preferences, 'notifications.enabled', true)} onChange={(value) => {
          onPreferenceChange('notifications.enabled', value)
          if (value) void enableSystemNotifications()
        }} />
        <PreferenceToggle label={t('settingsLabels.notifications.notifyFocused')} checked={!preferenceBoolean(preferences, 'notifications.only_when_unfocused', true)} onChange={(value) => onPreferenceChange('notifications.only_when_unfocused', !value)} />
        <PreferenceToggle label={t('settingsLabels.notifications.directAlerts')} checked={preferenceBoolean(preferences, 'notifications.direct', true)} onChange={(value) => onPreferenceChange('notifications.direct', value)} />
        <PreferenceToggle label={t('settingsLabels.notifications.mentionAlerts')} checked={preferenceBoolean(preferences, 'notifications.mentions', true)} onChange={(value) => onPreferenceChange('notifications.mentions', value)} />
        <PreferenceToggle label={t('settingsLabels.notifications.groupAlerts')} checked={preferenceBoolean(preferences, 'notifications.group')} onChange={(value) => onPreferenceChange('notifications.group', value)} />
        <PreferenceToggle label={t('settingsLabels.notifications.showBadge')} checked={preferenceBoolean(preferences, 'notifications.badge', true)} onChange={(value) => onPreferenceChange('notifications.badge', value)} />
        <SettingRow label={t('settingsLabels.notifications.content')} hint={t('settingsLabels.notifications.contentHint')}>
          <select aria-label={t('settingsLabels.notifications.content')} value={preferenceString(preferences, 'notifications.privacy', 'Sender and message preview')} onChange={(event) => onPreferenceChange('notifications.privacy', event.target.value)}>
            <option value="Sender and message preview">{t('settingsLabels.notifications.contentPreview')}</option>
            <option value="Sender only">{t('settingsLabels.notifications.contentSender')}</option>
            <option value="Hidden content">{t('settingsLabels.notifications.contentHidden')}</option>
          </select>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.notifications.soundGroup')}>
        <PreferenceToggle label={t('settingsLabels.notifications.playSound')} checked={preferenceBoolean(preferences, 'notifications.sound')} onChange={(value) => onPreferenceChange('notifications.sound', value)} />
        <SettingRow label={t('settingsLabels.notifications.volume')} hint={t('settingsLabels.notifications.volumeHint')}>
          <PreferenceRange label={t('settingsLabels.notifications.volume')} min={0} max={100} step={5} value={preferenceNumber(preferences, 'notifications.volume', 50)} onChange={(value) => onPreferenceChange('notifications.volume', value)} />
        </SettingRow>
        {toneKeys.map(([labelKey, key]) => {
          const label = t(labelKey)
          return (
            <SettingRow key={key} label={label} hint={t('settingsLabels.notifications.toneHint')}>
              <select aria-label={label} value={preferenceString(preferences, key, 'Chime')} onChange={(event) => {
                const tone = event.currentTarget.value
                void onPreferenceChange(key, tone)
                playNotificationSound(preferenceNumber(preferences, 'notifications.volume', 50), tone)
              }}>
                {([['Chime', 'toneChime'], ['Pulse', 'tonePulse'], ['Soft', 'toneSoft'], ['Silent', 'toneSilent']] as const).map(([value, toneKey]) => <option key={value} value={value}>{t(`settingsLabels.notifications.${toneKey}`)}</option>)}
              </select>
            </SettingRow>
          )
        })}
        <p className="settings-note">{t('settingsExtra.notifications.bannerSoundNote')}</p>
        <SettingRow label={t('settingsLabels.notifications.soundEffects')} hint={t('settingsLabels.notifications.soundEffectsHint')}>
          <select aria-label={t('settingsLabels.notifications.soundEffects')} value={preferenceString(preferences, 'sounds.effects', 'Off')} onChange={(event) => onPreferenceChange('sounds.effects', event.target.value)}>
            <option value="Off">{t('settingsLabels.notifications.off')}</option>
            <option value="Sent messages">{t('settingsLabels.notifications.sentMessages')}</option>
            <option value="Incoming and sent messages">{t('settingsLabels.notifications.incomingAndSent')}</option>
          </select>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.notifications.timingGroup')}>
        <SettingRow label={t('settingsLabels.notifications.batchMessages')} hint={t('settingsLabels.notifications.batchMessagesHint')}>
          <select aria-label={t('settingsLabels.notifications.batchMessages')} value={preferenceString(preferences, 'notifications.batch_seconds', '0')} onChange={(event) => onPreferenceChange('notifications.batch_seconds', event.target.value)}>
            <option value="0">{t('settingsLabels.notifications.off')}</option>
            <option value="3">{t('settingsLabels.notifications.seconds', { count: 3 })}</option>
            <option value="10">{t('settingsLabels.notifications.seconds', { count: 10 })}</option>
            <option value="30">{t('settingsLabels.notifications.seconds', { count: 30 })}</option>
          </select>
        </SettingRow>
        <SettingRow label={t('settingsLabels.notifications.repeatUnread')} hint={t('settingsLabels.notifications.repeatUnreadHint')}>
          <select aria-label={t('settingsLabels.notifications.repeatUnread')} value={preferenceString(preferences, 'notifications.repeat_minutes', '0')} onChange={(event) => onPreferenceChange('notifications.repeat_minutes', event.target.value)}>
            <option value="0">{t('settingsLabels.notifications.off')}</option>
            <option value="5">{t('settingsLabels.notifications.afterMinutes', { count: 5 })}</option>
            <option value="15">{t('settingsLabels.notifications.afterMinutes', { count: 15 })}</option>
            <option value="60">{t('settingsLabels.notifications.afterMinutes', { count: 60 })}</option>
          </select>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('settingsLabels.notifications.otpGroup')}>
        <PreferenceToggle label={t('settingsLabels.notifications.otpImmediate')} checked={preferenceBoolean(preferences, 'notifications.otp_immediate', true)} onChange={(value) => onPreferenceChange('notifications.otp_immediate', value)} />
        <PreferenceToggle label={t('settingsLabels.notifications.otpCopy')} checked={preferenceBoolean(preferences, 'notifications.otp_copy')} onChange={(value) => onPreferenceChange('notifications.otp_copy', value)} />
      </SettingsGroup>
    </SettingsSection>
  )
}
