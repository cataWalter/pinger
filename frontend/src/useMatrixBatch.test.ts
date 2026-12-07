import { act, renderHook } from '@testing-library/react'
import { Events } from '@wailsio/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

const eventHandlers = vi.hoisted(() => new Map<string, (event: { data: unknown }) => void>())

vi.mock('@wailsio/runtime', () => ({
  Events: {
    On: vi.fn((name: string, handler: (event: { data: unknown }) => void) => {
      eventHandlers.set(name, handler)
      return () => eventHandlers.delete(name)
    }),
  },
}))

import { useMatrixBatch } from './useMatrixBatch'

describe('useMatrixBatch', () => {
  afterEach(() => eventHandlers.clear())

  it('dispatches one consolidated batch and unsubscribes on unmount', () => {
    const onBatch = vi.fn()
    const { unmount } = renderHook(() => useMatrixBatch(onBatch))
    const payload = {
      new_messages: [],
      read_receipts: [],
      typing_updates: [],
      room_deltas: [{ update: { rooms: [] } }],
    }

    act(() => eventHandlers.get('matrix:batch_update')?.({ data: payload }))

    expect(onBatch).toHaveBeenCalledOnce()
    expect(onBatch).toHaveBeenCalledWith(payload)
    unmount()
    expect(eventHandlers.has('matrix:batch_update')).toBe(false)
  })

  it('shares one batch registration between consumers', () => {
    const first = vi.fn()
    const second = vi.fn()
    const firstConsumer = renderHook(() => useMatrixBatch(first))
    const secondConsumer = renderHook(() => useMatrixBatch(second))
    const payload = { new_messages: [], read_receipts: [], typing_updates: [], room_deltas: [] }

    expect(Events.On).toHaveBeenCalledOnce()
    act(() => eventHandlers.get('matrix:batch_update')?.({ data: payload }))

    expect(first).toHaveBeenCalledWith(payload)
    expect(second).toHaveBeenCalledWith(payload)
    firstConsumer.unmount()
    expect(eventHandlers.has('matrix:batch_update')).toBe(true)
    secondConsumer.unmount()
    expect(eventHandlers.has('matrix:batch_update')).toBe(false)
  })
})