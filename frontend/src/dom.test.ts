import { afterEach, describe, expect, it } from 'vitest'
import {
  diskCacheModeEnabled,
  diskCacheRestartRequired,
  lowSpecRestartRequired,
  preferredScrollBehavior,
  recordStartupDiskCacheMode,
  recordStartupLowSpecMode,
  resetStartupDiskCacheMode,
  resetStartupLowSpecMode,
} from './dom'

describe('preferredScrollBehavior', () => {
  afterEach(() => {
    delete document.documentElement.dataset.lowSpec
    delete document.documentElement.dataset.diskCache
    resetStartupLowSpecMode()
    resetStartupDiskCacheMode()
  })

  it('keeps smooth scrolling by default', () => {
    expect(preferredScrollBehavior()).toBe('smooth')
  })

  it('scrolls instantly in low-spec mode', () => {
    document.documentElement.dataset.lowSpec = 'true'

    expect(preferredScrollBehavior()).toBe('auto')
  })

  it('tracks whether low-spec mode differs from startup', () => {
    expect(lowSpecRestartRequired(true)).toBe(false)
    recordStartupLowSpecMode(false)
    expect(lowSpecRestartRequired(false)).toBe(false)
    expect(lowSpecRestartRequired(true)).toBe(true)
    recordStartupLowSpecMode(true)
    expect(lowSpecRestartRequired(true)).toBe(true)
  })

  it('tracks disk-cache mode state and startup drift', () => {
    expect(diskCacheModeEnabled()).toBe(false)
    document.documentElement.dataset.diskCache = 'true'
    expect(diskCacheModeEnabled()).toBe(true)

    expect(diskCacheRestartRequired(true)).toBe(false)
    recordStartupDiskCacheMode(false)
    expect(diskCacheRestartRequired(false)).toBe(false)
    expect(diskCacheRestartRequired(true)).toBe(true)
  })
})
