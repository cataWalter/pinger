import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Upload } from 'lucide-react'
import './i18n'
import { AppService } from '../bindings/mychat/desktop'
import { describeError } from './appShared'
import { ConfirmDialog } from './ConfirmDialog'
import { ErrorNotice } from './ErrorNotice'
import { snapshotProfileWebStorage } from './profileWebStorage'

type ConfirmAction = 'export' | 'restore'

export function ProfileBackupSettings() {
  const { t } = useTranslation()
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [busy, setBusy] = useState<ConfirmAction | ''>('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function exportProfile() {
    setBusy('export')
    setError('')
    setStatus('')
    try {
      const created = await AppService.ExportProfileBackup(snapshotProfileWebStorage(window.localStorage))
      setStatus(created ? t('backup.created') : t('backup.canceled'))
    } catch (actionError) {
      setError(describeError(actionError))
    } finally {
      setBusy('')
    }
  }

  async function restoreProfile() {
    setBusy('restore')
    setError('')
    setStatus('')
    try {
      const prepared = await AppService.PrepareProfileRestore()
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

  return (
    <div className="storage-profile-backup">
      <h3>{t('backup.title')}</h3>
      <p className="settings-note">{t('backup.note')}</p>
      {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
      {status && <p className="settings-note" role="status">{status}</p>}
      <button className="settings-command" type="button" disabled={busy !== ''} onClick={() => setConfirmAction('export')}>
        <Download size={15} />{busy === 'export' ? t('backup.creating') : t('backup.exportAction')}
      </button>
      <button className="settings-command" type="button" disabled={busy !== ''} onClick={() => setConfirmAction('restore')}>
        <Upload size={15} />{busy === 'restore' ? t('backup.preparingRestore') : t('backup.restoreAction')}
      </button>
      {confirmAction === 'export' && (
        <ConfirmDialog
          title={t('backup.exportTitle')}
          message={t('backup.exportPrompt')}
          confirmLabel={t('backup.confirmExport')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => {
            setConfirmAction(null)
            void exportProfile()
          }}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title={t('backup.restoreTitle')}
          message={t('backup.restorePrompt')}
          confirmLabel={t('backup.confirmRestore')}
          cancelLabel={t('common.cancel')}
          danger
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => {
            setConfirmAction(null)
            void restoreProfile()
          }}
        />
      )}
    </div>
  )
}
