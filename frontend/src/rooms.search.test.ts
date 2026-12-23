import { describe, expect, it } from 'vitest'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { roomSearchRank } from './rooms'

function room(id: string, name: string, preview = ''): Room {
  return { id, name, preview } as Room
}

describe('roomSearchRank', () => {
  it('ranks name matches exact, then prefix, then contains', () => {
    expect(roomSearchRank(room('!a', 'Design'), 'design')).toBe(0)
    expect(roomSearchRank(room('!b', 'Design team'), 'design')).toBe(1)
    expect(roomSearchRank(room('!c', 'Team design'), 'design')).toBe(2)
  })

  it('ignores message-like previews and room IDs', () => {
    expect(roomSearchRank(room('!d', 'Random', 'design review at 3'), 'design')).toBeNull()
    expect(roomSearchRank(room('!design', 'Random'), 'design')).toBeNull()
  })

  it('returns null when the name does not match', () => {
    expect(roomSearchRank(room('!f', 'Random', 'hello'), 'design')).toBeNull()
  })
})
