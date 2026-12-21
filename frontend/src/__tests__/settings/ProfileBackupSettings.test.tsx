import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness } from '../../appTestSetup'
import { ProfileBackupSettings } from '../../ProfileBackupSettings'

vi.mock('../../../bindings/mychat/desktop', async () => {
  const { harness } = await import('../../appTestSetup')
  return { AppService: harness.service }
})

describe('profile backup settings', () => {
  beforeEach(() => {
    window.localStorage.clear()
    harness.service.ExportProfileBackup.mockResolvedValue(true)
    harness.service.PrepareProfileRestore.mockResolvedValue(true)
    harness.service.CommitProfileRestore.mockResolvedValue(undefined)
    harness.service.CancelProfileRestore.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('requires a matching passphrase and exports encrypted backup with browser storage', async () => {
    window.localStorage.setItem('pinger.room-drafts.v1', '{"drafts":[]}')
    const user = userEvent.setup()
    render(<ProfileBackupSettings />)

    await user.click(screen.getByRole('button', { name: 'Export encrypted backup' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('encrypt')
    await user.type(screen.getByLabelText('Backup passphrase'), 'strong-passphrase-42')
    await user.type(screen.getByLabelText('Confirm passphrase'), 'strong-passphrase-42')
    await user.click(screen.getByRole('button', { name: 'Create encrypted backup' }))

    await waitFor(() => expect(harness.service.ExportProfileBackup).toHaveBeenCalledWith({
      'pinger.room-drafts.v1': '{"drafts":[]}',
    }, 'strong-passphrase-42'))
  })

  it('passes the restore passphrase when staging and committing a restore', async () => {
    const user = userEvent.setup()
    render(<ProfileBackupSettings />)

    await user.click(screen.getByRole('button', { name: 'Restore profile backup' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('replaces the current profile')
    await user.type(screen.getByLabelText(/Backup passphrase/), 'strong-passphrase-42')
    await user.click(screen.getByRole('button', { name: 'Choose backup and restart' }))

    await waitFor(() => expect(harness.service.PrepareProfileRestore).toHaveBeenCalledWith('strong-passphrase-42'))
    expect(harness.service.CommitProfileRestore).toHaveBeenCalledOnce()
  })
})
