import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness } from './appTestSetup'
import { StorageSettingsTab } from './StorageUsageSettings'

vi.mock('../bindings/mychat/desktop', async () => {
  const { harness } = await import('./appTestSetup')
  return { AppService: harness.service }
})

describe('StorageSettingsTab enhancements', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    harness.service.AccountCleanupPending.mockResolvedValue(false)
    harness.service.StorageUsage.mockResolvedValue({ databaseBytes: 1024, walBytes: 256 })
    harness.service.MediaCacheUsage.mockResolvedValue({ bytes: 2048, files: 3 })
    harness.service.RoomStorageUsage.mockResolvedValue([])
  })

  it('lets users configure automatic media cache size and age limits', async () => {
    const onPreferenceChange = vi.fn()
    render(<StorageSettingsTab preferences={{ 'storage.media_max_size_mb': '512', 'storage.media_max_age_days': '30' }} onPreferenceChange={onPreferenceChange} />)

    const sizeSelect = await screen.findByLabelText('Media cache size limit') as HTMLSelectElement
    const ageSelect = screen.getByLabelText('Delete cached media older than') as HTMLSelectElement
    expect(sizeSelect.value).toBe('512')
    expect(ageSelect.value).toBe('30')

    fireEvent.change(sizeSelect, { target: { value: '1024' } })
    fireEvent.change(ageSelect, { target: { value: '90' } })
    expect(onPreferenceChange).toHaveBeenCalledWith('storage.media_max_size_mb', '1024')
    expect(onPreferenceChange).toHaveBeenCalledWith('storage.media_max_age_days', '90')
  })
})
