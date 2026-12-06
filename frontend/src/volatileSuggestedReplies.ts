import { type Dispatch, type SetStateAction, useState } from 'react'
import type { SuggestedReplyOption } from './SuggestedRepliesPicker'

export interface StoredSuggestedReplies {
  language: string
  inferredGoal: string
  suggestions: SuggestedReplyOption[]
}

export type VolatileSuggestedRepliesStore = Map<string, Map<string, StoredSuggestedReplies>>

export interface VolatileSuggestedRepliesState {
  volatileSuggestedReplies: VolatileSuggestedRepliesStore
  setVolatileSuggestedReplies: Dispatch<SetStateAction<VolatileSuggestedRepliesStore>>
}

export function useVolatileSuggestedRepliesState<T extends object>(app: T) {
  const [volatileSuggestedReplies, setVolatileSuggestedReplies] = useState<VolatileSuggestedRepliesStore>(() => new Map())
  return { ...app, volatileSuggestedReplies, setVolatileSuggestedReplies }
}

export function getStoredSuggestedReplies(store: VolatileSuggestedRepliesStore, accountID: string, roomID: string) {
  return store.get(accountID)?.get(roomID)
}

export function setStoredSuggestedReplies(store: VolatileSuggestedRepliesStore, accountID: string, roomID: string, replies: StoredSuggestedReplies): VolatileSuggestedRepliesStore {
  const next = new Map(store)
  const accountReplies = new Map(store.get(accountID) ?? [])
  accountReplies.set(roomID, replies)
  next.set(accountID, accountReplies)
  return next
}

export function deleteStoredSuggestedReplies(store: VolatileSuggestedRepliesStore, accountID: string, roomID: string): VolatileSuggestedRepliesStore {
  const accountReplies = store.get(accountID)
  if (!accountReplies?.has(roomID)) return store
  const next = new Map(store)
  const nextAccountReplies = new Map(accountReplies)
  nextAccountReplies.delete(roomID)
  if (nextAccountReplies.size === 0) next.delete(accountID)
  else next.set(accountID, nextAccountReplies)
  return next
}

export function dropArchivedSuggestedReplies(store: VolatileSuggestedRepliesStore, isArchived: (accountID: string, roomID: string) => boolean): VolatileSuggestedRepliesStore {
  let changed = false
  const next: VolatileSuggestedRepliesStore = new Map()
  for (const [accountID, accountReplies] of store) {
    const kept = new Map<string, StoredSuggestedReplies>()
    for (const [roomID, replies] of accountReplies) {
      if (isArchived(accountID, roomID)) changed = true
      else kept.set(roomID, replies)
    }
    if (kept.size > 0) next.set(accountID, kept)
  }
  return changed ? next : store
}