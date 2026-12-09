export const AUTO_DRAFT_SETTLE_MS = 10 * 60 * 1000
export const AUTO_DRAFT_CONCURRENCY = 2

export type AutoSuggestedRepliesHooks<T> = {
  isEligible: (roomID: string) => boolean
  newRequestID: () => string
  cancelRequest: (requestID: string) => void
  draft: (roomID: string, requestID: string) => Promise<T>
  onDraft: (roomID: string, result: T) => void
  onFailure: (roomID: string, error: unknown) => void
  onSkip: (roomID: string) => void
}

type Timer = ReturnType<typeof setTimeout>

// AutoSuggestedReplies drafts replies for rooms that received messages. The first arrival starts a wait and later arrivals do not restart it, so a draft runs a fixed time after the first message. A draft is cancelled when its room changes again.
export class AutoSuggestedReplies<T> {
  private readonly getHooks: () => AutoSuggestedRepliesHooks<T>
  private readonly settleMs: number
  private readonly concurrency: number
  private readonly settling = new Map<string, Timer>()
  private readonly queue: string[] = []
  private readonly inFlight = new Map<string, string>()

  constructor(
    getHooks: () => AutoSuggestedRepliesHooks<T>,
    settleMs = AUTO_DRAFT_SETTLE_MS,
    concurrency = AUTO_DRAFT_CONCURRENCY,
  ) {
    this.getHooks = getHooks
    this.settleMs = settleMs
    this.concurrency = concurrency
  }

  arrive(roomID: string) {
    // The wait already running was started by the first message, so it keeps its deadline.
    if (this.settling.has(roomID)) return
    this.abort(roomID)
    this.settling.set(roomID, setTimeout(() => {
      this.settling.delete(roomID)
      this.queue.push(roomID)
      this.pump()
    }, this.settleMs))
  }

  cancel(roomID: string) {
    this.abort(roomID)
  }

  cancelAll() {
    for (const timer of this.settling.values()) clearTimeout(timer)
    this.settling.clear()
    this.queue.length = 0
    const { cancelRequest } = this.getHooks()
    for (const requestID of this.inFlight.values()) cancelRequest(requestID)
    this.inFlight.clear()
  }

  // isDrafting reports whether a draft is queued or running, not whether it is still waiting to start.
  isDrafting(roomID: string) {
    return this.inFlight.has(roomID) || this.queue.includes(roomID)
  }

  // isWaiting reports whether a room's settle wait is still running, before its draft is queued.
  isWaiting(roomID: string) {
    return this.settling.has(roomID)
  }

  private abort(roomID: string) {
    const timer = this.settling.get(roomID)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.settling.delete(roomID)
    }
    const queueIndex = this.queue.indexOf(roomID)
    if (queueIndex >= 0) this.queue.splice(queueIndex, 1)

    const requestID = this.inFlight.get(roomID)
    if (requestID === undefined) return
    this.inFlight.delete(roomID)
    this.getHooks().cancelRequest(requestID)
    this.pump()
  }

  private pump() {
    while (this.inFlight.size < this.concurrency) {
      const roomID = this.queue.shift()
      if (roomID === undefined) return
      const hooks = this.getHooks()
      if (!hooks.isEligible(roomID)) {
        hooks.onSkip(roomID)
        continue
      }
      this.start(roomID)
    }
  }

  private start(roomID: string) {
    const hooks = this.getHooks()
    const requestID = hooks.newRequestID()
    this.inFlight.set(roomID, requestID)
    void new Promise<T>((resolve) => resolve(hooks.draft(roomID, requestID))).then(
      (result) => this.finish(roomID, requestID, (current) => current.onDraft(roomID, result)),
      (error: unknown) => this.finish(roomID, requestID, (current) => current.onFailure(roomID, error)),
    )
  }

  // A result is ignored when its request was aborted or replaced, so a stale draft never reaches the store.
  private finish(roomID: string, requestID: string, report: (hooks: AutoSuggestedRepliesHooks<T>) => void) {
    if (this.inFlight.get(roomID) !== requestID) return
    this.inFlight.delete(roomID)
    try {
      report(this.getHooks())
    } finally {
      this.pump()
    }
  }
}
