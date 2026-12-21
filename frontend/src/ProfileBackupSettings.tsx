import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, LockKeyhole, Upload } from 'lucide-react'
import './i18n'
import { AppService } from '../bindings/mychat/desktop'
import { describeError } from './appShared'
import { ErrorNotice } from './ErrorNotice'
import { snapshotProfileWebStorage } from './profileWebStorage'

type DialogAction = 'export' | 'restore'
const MIN_BACKUP_PASSPHRASE_LENGTH = 8

export function ProfileBackupSettings() {
  const { t } = useTranslation()
  const [dialogAction, setDialogAction] = useState<DialogAction | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [busy, setBusy] = useState<DialogAction | ''>('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  function openDialog(action: DialogAction) {
    setPassphrase('')
    setConfirmPassphrase('')
    setDialogError('')
    setDialogAction(action)
  }

  function closeDialog() {
    setDialogAction(null)
    setPassphrase('')
    setConfirmPassphrase('')
    setDialogError('')
  }

  async function exportProfile(secret: string) {
    setBusy('export')
    setError('')
    setStatus('')
    try {
      const created = await AppService.ExportProfileBackup(snapshotProfileWebStorage(window.localStorage), secret)
      setStatus(created ? t('backup.created') : t('backup.canceled'))
    } catch (actionError) {
      setError(describeError(actionError))
    } finally {
      setBusy('')
    }
  }

  async function restoreProfile(secret: string) {
    setBusy('restore')
    setError('')
    setStatus('')
    try {
      const prepared = await AppService.PrepareProfileRestore(secret)
      if (!prepared) {
        setStatus(t('backup.restoreCanceled'))
        return
      }
      try {
        await AppService.CommitProfileRestore()
      } catch (commitError) {
        try {
          await AppService.CancelProfileRestore()
        } catch (cleanupError) {
          setError(t('backup.cleanupFailed', { commitError: describeError(commitError), cleanupError: describeError(cleanupError) }))
          return
        }
        throw commitError
      }
      setStatus(t('backup.restarting'))
    } catch (actionError) {
      setError(describeError(actionError))
    } finally {
      setBusy('')
    }
  }

  function submitExportDialog() {
    if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
      setDialogError(t('backup.passphraseMinLength', { min: MIN_BACKUP_PASSPHRASE_LENGTH }))
      return
    }
    if (passphrase !== confirmPassphrase) {
      setDialogError(t('backup.passphraseMismatch'))
      return
    }
    const secret = passphrase
    closeDialog()
    void exportProfile(secret)
  }

  function submitRestoreDialog() {
    const secret = passphrase
    closeDialog()
    void restoreProfile(secret)
  }

  return (
    <div className="storage-profile-backup">
      <h3>{t('backup.title')}</h3>
      <p className="settings-note">{t('backup.note')}</p>
      {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
      {status && <p className="settings-note" role="status">{status}</p>}
      <button className="settings-command" type="button" disabled={busy !== ''} onClick={() => openDialog('export')}>
        <Download size={15} />{busy === 'export' ? t('backup.creating') : t('backup.exportAction')}
      </button>
      <button className="settings-command" type="button" disabled={busy !== ''} onClick={() => openDialog('restore')}>
        <Upload size={15} />{busy === 'restore' ? t('backup.preparingRestore') : t('backup.restoreAction')}
      </button>
      {dialogAction === 'export' && (
        <div className="modal-backdrop" role="presentation" onClick={closeDialog}>
          <section className="modal-card confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="profile-backup-export-title" onClick={(event) => event.stopPropagation()}>
            <header className="modal-header">
              <div>
                <h2 id="profile-backup-export-title">{t('backup.exportTitle')}</h2>
              </div>
            </header>
            <p className="settings-note">{t('backup.exportPrompt')}</p>
            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault()
                submitExportDialog()
              }}
            >
              <label>
                <span>{t('backup.passphraseLabel')}</span>
                <input
                  type="password"
                  value={passphrase}
                  autoComplete="new-password"
                  minLength={MIN_BACKUP_PASSPHRASE_LENGTH}
                  onChange={(event) => {
                    setPassphrase(event.target.value)
                    setDialogError('')
                  }}
                  required
                />
              </label>
              <label>
                <span>{t('backup.confirmPassphraseLabel')}</span>
                <input
                  type="password"
                  value={confirmPassphrase}
                  autoComplete="new-password"
                  minLength={MIN_BACKUP_PASSPHRASE_LENGTH}
                  onChange={(event) => {
                    setConfirmPassphrase(event.target.value)
                    setDialogError('')
                  }}
                  required
                />
              </label>
              {dialogError && <ErrorNotice message={dialogError} onDismiss={() => setDialogError('')} />}
              <div className="confirm-dialog-actions">
                <button className="secondary-button" type="button" onClick={closeDialog}>{t('common.cancel')}</button>
                <button className="primary-button" type="submit">
                  <LockKeyhole size={15} />{t('backup.confirmExport')}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {dialogAction === 'restore' && (
        <div className="modal-backdrop" role="presentation" onClick={closeDialog}>
          <section className="modal-card confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="profile-backup-restore-title" onClick={(event) => event.stopPropagation()}>
            <header className="modal-header">
              <div>
                <h2 id="profile-backup-restore-title">{t('backup.restoreTitle')}</h2>
              </div>
            </header>
            <p className="settings-note">{t('backup.restorePrompt')}</p>
            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault()
                submitRestoreDialog()
              }}
            >
              <label>
                <span>{t('backup.restorePassphraseLabel')}</span>
                <input
                  type="password"
                  value={passphrase}
                  autoComplete="off"
                  onChange={(event) => {
                    setPassphrase(event.target.value)
                    setDialogError('')
                  }}
                />
              </label>
              <div className="confirm-dialog-actions">
                <button className="secondary-button" type="button" onClick={closeDialog}>{t('common.cancel')}</button>
                <button className="primary-button danger-button" type="submit">{t('backup.confirmRestore')}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
