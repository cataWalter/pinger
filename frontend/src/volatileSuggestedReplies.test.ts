import { describe, expect, it } from 'vitest'
import { dropArchivedSuggestedReplies, getStoredSuggestedReplies, setStoredSuggestedReplies, type StoredSuggestedReplies, type VolatileSuggestedRepliesStore } from './volatileSuggestedReplies'

const replies: StoredSuggestedReplies = { language: 'en', inferredGoal: 'confirm plans', suggestions: [] }

describe('volatile suggested replies', () => {
  it('drops stored replies only for chats that became archived', () => {
    let store: VolatileSuggestedRepliesStore = new Map()
    store = setStoredSuggestedReplies(store, 'account-a', '!room:a', replies)
    store = setStoredSuggestedReplies(store, 'account-a', '!room:b', replies)

    const kept = dropArchivedSuggestedReplies(store, (accountID, roomID) => accountID === 'account-a' && roomID === '!room:a')

    expect(getStoredSuggestedReplies(kept, 'account-a', '!room:a')).toBeUndefined()
    expect(getStoredSuggestedReplies(kept, 'account-a', '!room:b')).toEqual(replies)
  })

  it('returns the same store when no stored chat is archived', () => {
    const store = setStoredSuggestedReplies(new Map(), 'account-a', '!room:a', replies)

    expect(dropArchivedSuggestedReplies(store, () => false)).toBe(store)
  })
})
