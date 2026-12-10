import { beforeEach, describe, expect, it, vi } from 'vitest'
import { restorePendingProfileWebStorage, snapshotProfileWebStorage } from './profileWebStorage'

describe('profile web storage backups', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('snapshots all local storage entries', () => {
    window.localStorage.setItem('pinger.room-drafts.v1', '{"drafts":[]}')
    window.localStorage.setItem('other-setting', 'value')

    expect(snapshotProfileWebStorage(window.localStorage)).toEqual({
      'pinger.room-drafts.v1': '{"drafts":[]}',
      'other-setting': 'value',
    })
  })

  it('replaces browser storage before completing a pending restore', async () => {
    window.localStorage.setItem('old-value', 'remove me')
    const service = {
      PendingProfileWebStorage: vi.fn().mockResolvedValue({ 'pinger.room-drafts.v1': '{"drafts":[1]}' }),
      CompleteProfileWebStorageRestore: vi.fn().mockResolvedValue(undefined),
    }

    await expect(restorePendingProfileWebStorage(window.localStorage, service)).resolves.toBe(true)
    expect(snapshotProfileWebStorage(window.localStorage)).toEqual({ 'pinger.room-drafts.v1': '{"drafts":[1]}' })
    expect(service.CompleteProfileWebStorageRestore).toHaveBeenCalledOnce()
  })

  it('leaves storage alone when there is no pending restore', async () => {
    window.localStorage.setItem('existing', 'keep')
    const service = {
      PendingProfileWebStorage: vi.fn().mockResolvedValue(null),
      CompleteProfileWebStorageRestore: vi.fn(),
    }

    await expect(restorePendingProfileWebStorage(window.localStorage, service)).resolves.toBe(false)
    expect(window.localStorage.getItem('existing')).toBe('keep')
    expect(service.CompleteProfileWebStorageRestore).not.toHaveBeenCalled()
  })
})
