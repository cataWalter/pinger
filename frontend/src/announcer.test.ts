import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announce } from './announcer'

function region() {
  return document.getElementById('app-announcer')
}

describe('announce', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.getElementById('app-announcer')?.remove()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('creates one polite status region with atomic updates', () => {
    announce('First')
    announce('Second')
    const elements = document.querySelectorAll('#app-announcer')
    expect(elements).toHaveLength(1)
    const live = region()
    expect(live?.getAttribute('role')).toBe('status')
    expect(live?.getAttribute('aria-live')).toBe('polite')
    expect(live?.getAttribute('aria-atomic')).toBe('true')
    expect(live?.classList.contains('visually-hidden')).toBe(true)
  })

  it('sets the message after a short delay so repeated messages are announced again', () => {
    announce('Jumped to first unread')
    expect(region()?.textContent).toBe('')
    vi.advanceTimersByTime(100)
    expect(region()?.textContent).toBe('Jumped to first unread')

    announce('Jumped to first unread')
    expect(region()?.textContent).toBe('')
    vi.advanceTimersByTime(100)
    expect(region()?.textContent).toBe('Jumped to first unread')
  })

  it('ignores empty messages', () => {
    announce('')
    expect(region()).toBeNull()
  })
})
