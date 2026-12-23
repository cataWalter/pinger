import { describe, expect, it } from 'vitest'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { reconcileRoomSnapshots, roomSearchRank, sameRoomSnapshot } from './rooms'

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

describe('room snapshot reconciliation', () => {
  it('treats a seen-time change as a new snapshot even when nothing else changed', () => {
    const sent = { ...room('!a', 'Chat', 'hi'), lastEventSeenAt: 0 } as Room
    const seen = { ...sent, lastEventSeenAt: 1793447100000 } as Room

    expect(sameRoomSnapshot(sent, seen)).toBe(false)
    expect(reconcileRoomSnapshots([sent], [seen])[0]).toBe(seen)
  })
})
