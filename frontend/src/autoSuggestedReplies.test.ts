import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoSuggestedReplies, type AutoSuggestedRepliesHooks } from './autoSuggestedReplies'

type PendingDraft = {
  roomID: string
  requestID: string
  resolve: (value: string) => void
  reject: (error: unknown) => void
}

const settleMs = 3000

function setup(eligibleRooms: string[] = ['a', 'b', 'c']) {
  const drafts: PendingDraft[] = []
  let requests = 0
  const hooks: AutoSuggestedRepliesHooks<string> = {
    isEligible: vi.fn((roomID: string) => eligibleRooms.includes(roomID)),
    newRequestID: vi.fn(() => `request-${++requests}`),
    cancelRequest: vi.fn(),
    draft: vi.fn((roomID: string, requestID: string) => new Promise<string>((resolve, reject) => {
      drafts.push({ roomID, requestID, resolve, reject })
    })),
    onDraft: vi.fn(),
    onFailure: vi.fn(),
    onSkip: vi.fn(),
  }
  const scheduler = new AutoSuggestedReplies<string>(() => hooks, settleMs, 2)
  return { scheduler, hooks, drafts }
}

describe('AutoSuggestedReplies', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('drafts once, a fixed delay after the first arrival of a burst', async () => {
    const { scheduler, hooks } = setup()

    scheduler.arrive('a')
    await vi.advanceTimersByTimeAsync(2000)
    scheduler.arrive('a')
    await vi.advanceTimersByTimeAsync(settleMs - 2000 - 1)
    expect(hooks.draft).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(hooks.draft).toHaveBeenCalledOnce()
    expect(hooks.draft).toHaveBeenCalledWith('a', 'request-1')
  })

  it('caps concurrent drafts and frees a slot when a draft settles', async () => {
    const { scheduler, hooks, drafts } = setup()

    scheduler.arrive('a')
    scheduler.arrive('b')
    scheduler.arrive('c')
    await vi.advanceTimersByTimeAsync(settleMs)
    expect(hooks.draft).toHaveBeenCalledTimes(2)

    drafts[0].resolve('first')
    drafts[1].reject(new Error('timeout'))
    await vi.advanceTimersByTimeAsync(0)

    expect(hooks.onDraft).toHaveBeenCalledWith('a', 'first')
    expect(hooks.onFailure).toHaveBeenCalledWith('b', new Error('timeout'))
    expect(hooks.draft).toHaveBeenCalledTimes(3)
    expect(hooks.draft).toHaveBeenLastCalledWith('c', 'request-3')
  })

  it('cancels a draft when its room changes and discards the stale result', async () => {
    const { scheduler, hooks, drafts } = setup()

    scheduler.arrive('a')
    await vi.advanceTimersByTimeAsync(settleMs)
    scheduler.arrive('a')
    expect(hooks.cancelRequest).toHaveBeenCalledWith('request-1')

    await vi.advanceTimersByTimeAsync(settleMs)
    drafts[0].resolve('stale')
    drafts[1].resolve('fresh')
    await vi.advanceTimersByTimeAsync(0)

    expect(hooks.onDraft).toHaveBeenCalledOnce()
    expect(hooks.onDraft).toHaveBeenCalledWith('a', 'fresh')
  })

  it('cancels pending rooms and skips rooms that are no longer eligible', async () => {
    const { scheduler, hooks } = setup(['a'])

    scheduler.arrive('a')
    scheduler.arrive('b')
    scheduler.cancel('a')
    await vi.advanceTimersByTimeAsync(settleMs)

    expect(hooks.draft).not.toHaveBeenCalled()
    expect(hooks.onSkip).toHaveBeenCalledOnce()
    expect(hooks.onSkip).toHaveBeenCalledWith('b')
    expect(scheduler.isDrafting('a')).toBe(false)
  })

  it('cancels in-flight and pending drafts on cancelAll', async () => {
    const { scheduler, hooks } = setup()

    scheduler.arrive('a')
    await vi.advanceTimersByTimeAsync(settleMs)
    scheduler.arrive('b')
    scheduler.cancelAll()
    await vi.advanceTimersByTimeAsync(settleMs)

    expect(hooks.cancelRequest).toHaveBeenCalledWith('request-1')
    expect(hooks.draft).toHaveBeenCalledOnce()
    expect(scheduler.isDrafting('b')).toBe(false)
  })
})
