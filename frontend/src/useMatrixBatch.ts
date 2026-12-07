import { useEffect, useEffectEvent } from 'react'
import { Events } from '@wailsio/runtime'
import type { Message } from '../bindings/mychat/desktop/models.js'

export type MessageItem = {
  roomId: string
  message: Message
}

export type ReadReceiptItem = {
  roomId: string
  eventId: string
  userId: string
  timestamp: number
}

export type RedactionItem = {
  roomId: string
  eventId: string
  redactedBy: string
}

export type ReactionDeltaItem = {
  roomId: string
  eventId: string
  reactions: Record<string, number>
  reacted: Record<string, boolean>
}

export type TypingItem = {
  roomId: string
  userIds: string[]
}

export type RoomDeltaItem<TUpdate> = {
  update: TUpdate
}

export type MatrixBatchPayload<TUpdate = unknown> = {
  new_messages: MessageItem[] | null
  edited_messages?: MessageItem[] | null
  redacted_event_ids?: RedactionItem[] | null
  reaction_deltas?: ReactionDeltaItem[] | null
  read_receipts: ReadReceiptItem[] | null
  typing_updates: TypingItem[] | null
  room_deltas: RoomDeltaItem<TUpdate>[] | null
}

type MatrixBatchListener = (batch: MatrixBatchPayload<unknown>) => void

const matrixBatchListeners = new Set<MatrixBatchListener>()
let unsubscribeMatrixBatches: (() => void) | null = null

// subscribeMatrixBatch shares one 'matrix:batch_update' registration between consumers, so every listener receives each batch.
function subscribeMatrixBatch(listener: MatrixBatchListener) {
  matrixBatchListeners.add(listener)
  if (!unsubscribeMatrixBatches) {
    unsubscribeMatrixBatches = Events.On('matrix:batch_update', (event: { data: unknown }) => {
      const batch = event.data as MatrixBatchPayload<unknown>
      for (const current of [...matrixBatchListeners]) current(batch)
    })
  }
  return () => {
    matrixBatchListeners.delete(listener)
    if (matrixBatchListeners.size > 0) return
    unsubscribeMatrixBatches?.()
    unsubscribeMatrixBatches = null
  }
}

export function useMatrixBatch<TUpdate>(onBatch: (batch: MatrixBatchPayload<TUpdate>) => void) {
  const handleBatch = useEffectEvent(onBatch)

  useEffect(() => subscribeMatrixBatch((batch) => handleBatch(batch as MatrixBatchPayload<TUpdate>)), [])
}
