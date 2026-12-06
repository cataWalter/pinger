import { describe, expect, it } from 'vitest'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { ROOM_SEARCH_CONTENT_RANK, roomSearchRank } from './rooms'

function room(id: string, name: string, preview = ''): Room {
  return { id, name, preview } as Room
}

describe('roomSearchRank', () => {
  const none = new Set<string>()

  it('ranks direct name matches before content matches', () => {
    expect(roomSearchRank(room('!a', 'Design'), 'design', none)).toBe(0)
    expect(roomSearchRank(room('!b', 'Design team'), 'design', none)).toBe(1)
    expect(roomSearchRank(room('!c', 'Team design'), 'design', none)).toBe(2)
    expect(roomSearchRank(room('!d', 'Random', 'design review at 3'), 'design', none)).toBe(ROOM_SEARCH_CONTENT_RANK)
    expect(roomSearchRank(room('!e', 'Random'), 'design', new Set(['!e']))).toBe(ROOM_SEARCH_CONTENT_RANK)
  })

  it('returns null when the room does not match', () => {
    expect(roomSearchRank(room('!f', 'Random', 'hello'), 'design', none)).toBeNull()
  })

  it('keeps every name tier above the content tier', () => {
    const nameRanks = [
      roomSearchRank(room('!a', 'Design'), 'design', none),
      roomSearchRank(room('!b', 'Design team'), 'design', none),
      roomSearchRank(room('!c', 'Team design'), 'design', none),
    ] as number[]
    const contentRank = roomSearchRank(room('!d', 'Random', 'design'), 'design', none) as number
    expect(Math.max(...nameRanks)).toBeLessThan(contentRank)
  })
})
