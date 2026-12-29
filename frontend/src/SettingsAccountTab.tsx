import { useEffect, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, LogOut, ShieldCheck, Upload } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { type Device, type Snapshot } from '../bindings/mychat/desktop/models.js'
import { describeError, preferenceBoolean, requestLocalAsset, Avatar, type PreferenceValues } from './appShared'
import { activeLocale, i18n } from './i18n'
import { PreferenceToggle, SettingsGroup, SettingsSection } from './SettingsControls'
import { ErrorNotice } from './ErrorNotice'

type AccountSettingsTabProps = {
  profile: Snapshot['profile']
  preferences: PreferenceValues
  onPreferenceChange: (key: string, value: boolean | string) => Promise<boolean>
  onLogout: () => Promise<void>
}

export function AccountSettingsTab({ profile, preferences, onPreferenceChange, onLogout }: AccountSettingsTabProps) {
  const { t } = useTranslation()
  const [logoutConfirm, setLogoutConfirm] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)

  async function confirmLogout() {
    setLogoutBusy(true)
    try {
      await onLogout()
    } catch {
      setLogoutBusy(false)
      setLogoutConfirm(false)
    }
  }

  return (
    <SettingsSection title={t('settingsLabels.account.title')}>
      <div className="account-summary"><Avatar uri={profile.avatarUri} label={profile.displayName || profile.userId} className="profile-avatar" /><div><strong>{profile.displayName || profile.userId}</strong><span>{profile.userId}</span></div></div>
      <div className="account-details"><span>{t('settingsLabels.account.homeserver')}</span><strong>{profile.homeserver}</strong><span>{t('settingsLabels.account.thisDevice')}</span><strong>{profile.deviceId}</strong><span>{t('settingsLabels.account.encryption')}</span><strong>{t(profile.verified ? 'settingsLabels.account.verified' : 'settingsLabels.account.needsVerification')}</strong></div>
      <SettingsGroup title={t('settingsLabels.account.privacyGroup')}>
        <PreferenceToggle label={t('settingsLabels.account.sendTyping')} checked={preferenceBoolean(preferences, 'privacy.send_typing', true)} onChange={(value) => onPreferenceChange('privacy.send_typing', value)} />
        <PreferenceToggle label={t('settingsLabels.account.contentBlur')} checked={preferenceBoolean(preferences, 'privacy.incognito')} onChange={(value) => onPreferenceChange('privacy.incognito', value)} />
        {preferenceBoolean(preferences, 'privacy.incognito') && <p className="settings-note" role="status">{t('settingsExtra.account.incognitoActive')}</p>}
      </SettingsGroup>
      <p className="settings-note">{t('settingsExtra.account.localStorageNote')}</p>
      {!logoutConfirm ? (
        <button className="settings-command is-danger" type="button" onClick={() => setLogoutConfirm(true)}><LogOut size={15} />{t('settingsLabels.account.logOut')}</button>
      ) : (
        <div className="logout-confirm" role="group" aria-label={t('settingsLabels.account.confirmLogout')}>
          <span>{t('settingsLabels.account.logoutPrompt')}</span>
          <button type="button" onClick={() => setLogoutConfirm(false)}>{t('settingsLabels.account.cancel')}</button>
          <button className="is-danger" type="button" disabled={logoutBusy} onClick={() => void confirmLogout()}>{logoutBusy ? t('settingsLabels.account.loggingOut') : t('settingsLabels.account.logOut')}</button>
        </div>
      )}
    </SettingsSection>
  )
}

export function DevicesSettingsTab({ profile, onClose }: { profile: Snapshot['profile']; onClose: () => void }) {
  const { t } = useTranslation()
  const [devices, setDevices] = useState<Device[]>([])
  const [devicesLoading, setDevicesLoading] = useState(false)
  const [devicesError, setDevicesError] = useState('')
  const [verificationStarting, setVerificationStarting] = useState(false)
  const [deviceTrustBusyID, setDeviceTrustBusyID] = useState('')
  const [deviceRevokeID, setDeviceRevokeID] = useState('')
  const [deviceRevokePassword, setDeviceRevokePassword] = useState('')
  const [deviceRevokeBusy, setDeviceRevokeBusy] = useState(false)

  useEffect(() => {
    let active = true
    setDevicesLoading(true)
    setDevicesError('')
    AppService.Devices()
      .then((result) => { if (active) setDevices(result ?? []) })
      .catch((loadError: unknown) => { if (active) setDevicesError(describeError(loadError)) })
      .finally(() => { if (active) setDevicesLoading(false) })
    return () => { active = false }
  }, [])

  async function revokeDevice(device: Device) {
    setDeviceRevokeBusy(true)
    setDevicesError('')
    try {
      await AppService.RevokeDevice(device.id, deviceRevokePassword)
      setDevices((current) => current.filter((item) => item.id !== device.id))
      setDeviceRevokeID('')
    } catch (revokeError) {
      setDevicesError(describeError(revokeError))
    } finally {
      setDeviceRevokePassword('')
      setDeviceRevokeBusy(false)
    }
  }

  async function setDeviceBlocked(device: Device, blocked: boolean) {
    setDeviceTrustBusyID(device.id)
    setDevicesError('')
    try {
      await AppService.SetDeviceBlocked(device.id, blocked)
      setDevices((current) => current.map((item) => item.id === device.id ? { ...item, blocked } : item))
    } catch (trustError) {
      setDevicesError(describeError(trustError))
    } finally {
      setDeviceTrustBusyID('')
    }
  }

  function cancelDeviceRevoke() {
    setDeviceRevokeID('')
    setDeviceRevokePassword('')
    setDevicesError('')
  }

  async function startSessionVerification() {
    setVerificationStarting(true)
    setDevicesError('')
    let started = false
    try {
      await AppService.StartSessionVerification()
      started = true
    } catch (startError) {
      setDevicesError(describeError(startError))
    } finally {
      setVerificationStarting(false)
    }
    if (started) onClose()
  }

  return (
    <SettingsSection title={t('settingsLabels.account.devicesTitle')}>
      {profile.verified && <button className="settings-command" type="button" disabled={verificationStarting} onClick={() => void startSessionVerification()}><ShieldCheck size={15} />{t(verificationStarting ? 'settingsLabels.account.startingVerification' : 'settingsLabels.account.verifySession')}</button>}
      <p className="settings-note">{t('settingsExtra.account.blockNote')}</p>
      {devicesLoading && <p className="settings-note">{t('settingsExtra.account.loadingDevices')}</p>}
      {devicesError && <ErrorNotice message={devicesError} onDismiss={() => setDevicesError('')} />}
      {!devicesLoading && !devicesError && devices.length === 0 && <p className="settings-note">{t('settingsExtra.account.noDevices')}</p>}
      {devices.map((device) => (
        <article className="device-row" key={device.id}>
          <div className="device-details"><strong>{device.displayName || t('settingsLabels.account.unnamedDevice')}</strong><span>{device.id}{device.current ? t('settingsLabels.account.currentDeviceSuffix') : ''}</span><small>{t(device.blocked ? 'settingsLabels.account.blockedFromEncryption' : device.verified ? 'settingsLabels.account.verified' : 'settingsLabels.account.unverified')} · {device.lastSeenAt > 0 ? t('settingsLabels.account.lastActive', { date: new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'medium' }).format(new Date(device.lastSeenAt)) }) : device.lastSeenIp || t('settingsLabels.account.lastActiveUnavailable')}</small></div>
          {!device.current && deviceRevokeID === device.id ? (
            <form className="logout-confirm device-revoke-confirm" aria-label={t('settingsLabels.account.confirmRevoke', { name: device.displayName || device.id })} onSubmit={(event) => { event.preventDefault(); void revokeDevice(device) }}>
              <span>{t('settingsLabels.account.revokePrompt')}</span>
              <label className="security-field"><span>{t('settingsLabels.account.accountPassword')}</span><input aria-label={t('settingsLabels.account.accountPassword')} type="password" autoComplete="current-password" required value={deviceRevokePassword} onChange={(event) => setDeviceRevokePassword(event.target.value)} /></label>
              <button type="button" disabled={deviceRevokeBusy} onClick={cancelDeviceRevoke}>{t('settingsLabels.account.cancel')}</button>
              <button className="is-danger" type="submit" disabled={deviceRevokeBusy}>{t(deviceRevokeBusy ? 'settingsLabels.account.revoking' : 'settingsLabels.account.revokeDevice')}</button>
            </form>
          ) : !device.current && (
            <div className="device-actions">
              {!device.verified && <button className="settings-command" type="button" disabled={deviceTrustBusyID === device.id || deviceRevokeBusy} onClick={() => void setDeviceBlocked(device, !device.blocked)}>{deviceTrustBusyID === device.id ? t('settingsLabels.account.updating') : t(device.blocked ? 'settingsLabels.account.unblock' : 'settingsLabels.account.block')}</button>}
              <button className="settings-command is-danger" type="button" onClick={() => { setDevicesError(''); setDeviceRevokePassword(''); setDeviceRevokeID(device.id) }}>{t('settingsLabels.account.revoke')}</button>
            </div>
          )}
        </article>
      ))}
    </SettingsSection>
  )
}

export function SecuritySettingsTab({ profile }: { profile: Snapshot['profile'] }) {
  const { t } = useTranslation()
  const [backupPassphrase, setBackupPassphrase] = useState('')
  const [backupConfirmation, setBackupConfirmation] = useState('')
  const [importPassphrase, setImportPassphrase] = useState('')
  const [keyStatus, setKeyStatus] = useState('')
  const [keyBusy, setKeyBusy] = useState(false)

  async function exportRoomKeys() {
    if (!backupPassphrase || backupPassphrase !== backupConfirmation) {
      setKeyStatus(t('settingsExtra.account.passphraseMismatch'))
      return
    }
    setKeyBusy(true)
    setKeyStatus('')
    try {
      const response = await requestLocalAsset('/media/ipc/room-keys/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: backupPassphrase }),
      })
      const backup = await response.blob()
      if (backup.size === 0) throw new Error(i18n.t('workspace.errors.emptyRoomKeyBackup'))
      const objectURL = URL.createObjectURL(backup)
      const link = document.createElement('a')
      link.href = objectURL
      link.download = 'matrix-room-keys.txt'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(objectURL), 1000)
      setKeyStatus(t('settingsExtra.account.backupExported'))
      setBackupPassphrase('')
      setBackupConfirmation('')
    } catch (exportError) {
      setKeyStatus(describeError(exportError))
    } finally {
      setKeyBusy(false)
    }
  }

  async function importRoomKeys(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!importPassphrase) {
      setKeyStatus(t('settingsExtra.account.importPassphraseRequired'))
      return
    }
    if (file.size > 100 * 1024 * 1024) {
      setKeyStatus(t('settingsExtra.account.backupTooLarge'))
      return
    }
    setKeyBusy(true)
    setKeyStatus('')
    try {
      const response = await requestLocalAsset('/media/ipc/room-keys/import', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Matrix-Backup-Passphrase': importPassphrase,
        },
        body: file,
      })
      const result = await response.json() as { imported: number; total: number }
      setKeyStatus(t('settingsExtra.account.keysImported', { imported: result.imported, total: result.total }))
      setImportPassphrase('')
    } catch (importError) {
      setKeyStatus(describeError(importError))
    } finally {
      setKeyBusy(false)
    }
  }

  return (
    <SettingsSection title={t('settingsLabels.account.securityTitle')}>
      <p className="settings-note">{t('settingsExtra.account.deviceVerification', { status: t(profile.verified ? 'settingsExtra.account.deviceVerified' : 'settingsExtra.account.deviceNeedsVerification') })}</p>
      <SettingsGroup title={t('settingsLabels.account.exportGroup')}>
        <label className="security-field"><span>{t('settingsLabels.account.backupPassphrase')}</span><input type="password" autoComplete="new-password" value={backupPassphrase} onChange={(event) => setBackupPassphrase(event.target.value)} /></label>
        <label className="security-field"><span>{t('settingsLabels.account.confirmPassphrase')}</span><input type="password" autoComplete="new-password" value={backupConfirmation} onChange={(event) => setBackupConfirmation(event.target.value)} /></label>
        <button className="settings-command" type="button" disabled={keyBusy || !backupPassphrase || backupPassphrase !== backupConfirmation} onClick={() => void exportRoomKeys()}><Download size={15} />{t(keyBusy ? 'settingsLabels.account.working' : 'settingsLabels.account.exportRoomKeys')}</button>
      </SettingsGroup>
      <SettingsGroup title={t('settingsLabels.account.importGroup')}>
        <label className="security-field"><span>{t('settingsLabels.account.importPassphrase')}</span><input type="password" autoComplete="off" value={importPassphrase} onChange={(event) => setImportPassphrase(event.target.value)} /></label>
        <label className="settings-command file-command"><Upload size={15} />{t('settingsLabels.account.importRoomKeyFile')}<input type="file" accept=".txt,.json,application/octet-stream" disabled={keyBusy || !importPassphrase} onChange={(event) => void importRoomKeys(event)} /></label>
      </SettingsGroup>
      {keyStatus && <p className="settings-note" role="status">{keyStatus}</p>}
    </SettingsSection>
  )
}
