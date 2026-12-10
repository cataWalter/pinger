import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import { ConfirmDialog } from './ConfirmDialog'
import { describeError } from './appShared'
import { ErrorNotice } from './ErrorNotice'
import { snapshotProfileWebStorage } from './profileWebStorage'

type ConfirmAction = 'export' | 'restore'

export function ProfileBackupSettings() {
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
      setStatus(created ? 'Profile backup created.' : 'Backup canceled.')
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
        setStatus('Restore canceled.')
        return
      }
      try {
        await AppService.CommitProfileRestore()
      } catch (commitError) {
        try {
          await AppService.CancelProfileRestore()
        } catch (cleanupError) {
          setError(`${describeError(commitError)}; staged restore cleanup failed: ${describeError(cleanupError)}`)
          return
        }
        throw commitError
      }
      setStatus('Pinger is restarting to restore the selected profile.')
    } catch (actionError) {
      setError(describeError(actionError))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="storage-profile-backup">
      <h3>Profile backup</h3>
      <p className="settings-note">Backups include account databases and encryption keys, preferences, local AI chats, cached media, and browser local storage. The ZIP is unencrypted and may contain access tokens and decrypted messages; store it securely.</p>
      {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
      {status && <p className="settings-note" role="status">{status}</p>}
      <button className="settings-command" type="button" disabled={busy !== ''} onClick={() => setConfirmAction('export')}>
        <Download size={15} />{busy === 'export' ? 'Creating backup…' : 'Export unencrypted backup'}
      </button>
      <button className="settings-command" type="button" disabled={busy !== ''} onClick={() => setConfirmAction('restore')}>
        <Upload size={15} />{busy === 'restore' ? 'Preparing restore…' : 'Restore profile backup'}
      </button>
      {confirmAction === 'export' && (
        <ConfirmDialog
          title="Create an unencrypted profile backup?"
          message="The ZIP contains account access tokens, encryption keys, decrypted messages, local AI chats, cached media, and browser storage. Anyone who can read the file can access this data."
          confirmLabel="Create unencrypted backup"
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => { setConfirmAction(null); void exportProfile() }}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title="Replace this profile?"
          message="Restoring replaces the current profile and media cache, then restarts Pinger. Only restore a trusted, unencrypted backup. If the restored profile cannot start, Pinger rolls back to the previous profile."
          confirmLabel="Choose backup and restart"
          danger
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => { setConfirmAction(null); void restoreProfile() }}
        />
      )}
    </div>
  )
}
