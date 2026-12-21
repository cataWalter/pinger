import { describe, expect, it, vi } from 'vitest'
import { createMessageSearchStore } from './messageSearchStore'
import { createUIOverlayStore } from './uiOverlayStore'

describe('external overlay stores', () => {
  it('isolates quick switcher query and index updates in uiOverlayStore', () => {
    const store = createUIOverlayStore()
    const listener = vi.fn()
    const unsub = store.subscribe(listener)

    store.openQuickSwitcher()
    expect(store.getSnapshot().quickSwitcherOpen).toBe(true)
    expect(store.getSnapshot().quickSwitcherQuery).toBe('')
    expect(store.getSnapshot().quickSwitcherIndex).toBe(0)

    store.setQuickSwitcherIndex(3)
    expect(store.getSnapshot().quickSwitcherIndex).toBe(3)

    // Changing the query automatically resets active index back to 0 in one notification.
    listener.mockClear()
    store.setQuickSwitcherQuery('alice')
    expect(store.getSnapshot().quickSwitcherQuery).toBe('alice')
    expect(store.getSnapshot().quickSwitcherIndex).toBe(0)
    expect(listener).toHaveBeenCalledTimes(1)

    unsub()
  })

  it('tracks message search filters and resets cleanly in messageSearchStore', () => {
    const store = createMessageSearchStore()
    store.setQuery('hello')
    store.setRoomID('!room:example.org')
    store.setSender('@alice:example.org')
    store.setFrom('2026-04-10')
    store.setTo('2026-04-01')

    expect(store.getSnapshot().query).toBe('hello')
    expect(store.getSnapshot().roomID).toBe('!room:example.org')

    store.selectSource('homeserver')
    expect(store.getSnapshot().source).toBe('homeserver')
    expect(store.getSnapshot().results).toEqual([])

    store.reset()
    expect(store.getSnapshot().query).toBe('')
    expect(store.getSnapshot().status).toBe('')
  })
})
