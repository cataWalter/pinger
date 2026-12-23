import { describe, expect, it } from 'vitest'
import type { StagedAttachment } from './appTypes'
import { moveStagedAttachment, updateStagedAttachment } from './stagedAttachments'

function staged(id: string, roomID = 'room-a', accountID = 'account-1'): StagedAttachment {
  return { id, accountID, roomID, file: new File(['x'], `${id}.png`, { type: 'image/png' }), previewURL: '' }
}

function ids(items: StagedAttachment[]) {
  return items.map((item) => item.id)
}

describe('moveStagedAttachment', () => {
  it('swaps an attachment with its previous neighbour in the same room', () => {
    const items = [staged('a'), staged('b'), staged('c')]
    expect(ids(moveStagedAttachment(items, 'b', -1))).toEqual(['b', 'a', 'c'])
  })

  it('swaps an attachment with its next neighbour in the same room', () => {
    const items = [staged('a'), staged('b'), staged('c')]
    expect(ids(moveStagedAttachment(items, 'b', 1))).toEqual(['a', 'c', 'b'])
  })

  it('leaves attachments from other rooms in place when moving within a room', () => {
    const items = [staged('a', 'room-a'), staged('b', 'room-b'), staged('c', 'room-a')]
    const moved = moveStagedAttachment(items, 'c', -1)
    expect(ids(moved)).toEqual(['c', 'b', 'a'])
    expect(moved[1]).toBe(items[1])
  })

  it('does not treat the same room id in another account as the same room', () => {
    const items = [staged('a', 'room-a', 'account-1'), staged('b', 'room-a', 'account-2'), staged('c', 'room-a', 'account-1')]
    expect(ids(moveStagedAttachment(items, 'c', -1))).toEqual(['c', 'b', 'a'])
  })

  it('returns the same array when the move would leave the room boundary', () => {
    const items = [staged('a'), staged('b')]
    expect(moveStagedAttachment(items, 'a', -1)).toBe(items)
    expect(moveStagedAttachment(items, 'b', 1)).toBe(items)
  })

  it('returns the same array for an unknown attachment id', () => {
    const items = [staged('a'), staged('b')]
    expect(moveStagedAttachment(items, 'missing', 1)).toBe(items)
  })
})

describe('updateStagedAttachment', () => {
  it('merges the patch into the matching attachment and keeps the others', () => {
    const items = [staged('a'), staged('b')]
    const updated = updateStagedAttachment(items, 'a', { status: 'failed', error: 'Network down' })
    expect(updated[0]).toMatchObject({ id: 'a', status: 'failed', error: 'Network down', roomID: 'room-a' })
    expect(updated[1]).toBe(items[1])
  })
})
