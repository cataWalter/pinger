import { describe, expect, it } from 'vitest'
import { activeRoomFilterSection, cycleRoomFilterSection, moveRoomFilterSection, orderRoomFilterSections, roomFilterSectionIDs, roomFilterSectionMenuFilter, type RoomFilterSectionID } from './roomFilterSections'

describe('room filter sections', () => {
  it('keeps the default order when nothing is stored', () => {
    expect(orderRoomFilterSections('')).toEqual(roomFilterSectionIDs)
  })

  it('drops unknown and duplicate ids and appends sections missing from the stored order', () => {
    expect(orderRoomFilterSections('favorites,bogus,favorites,ai')).toEqual(['favorites', 'ai', 'all', 'needs-reply', 'archive', 'unanswered'])
  })

  it('moves a section to the target position', () => {
    const order: RoomFilterSectionID[] = ['all', 'needs-reply', 'ai']
    expect(moveRoomFilterSection(order, 'all', 'ai')).toEqual(['needs-reply', 'ai', 'all'])
    expect(moveRoomFilterSection(order, 'ai', 'all')).toEqual(['ai', 'all', 'needs-reply'])
    expect(moveRoomFilterSection(order, 'needs-reply', 'all')).toEqual(['needs-reply', 'all', 'ai'])
  })

  it('returns the same order for a no-op move and does not mutate the input', () => {
    const order: RoomFilterSectionID[] = ['all', 'needs-reply']
    expect(moveRoomFilterSection(order, 'all', 'all')).toBe(order)
    moveRoomFilterSection(order, 'all', 'needs-reply')
    expect(order).toEqual(['all', 'needs-reply'])
  })

  it('cycles sections in order and wraps at both ends', () => {
    const order: RoomFilterSectionID[] = ['all', 'needs-reply', 'ai']
    expect(cycleRoomFilterSection(order, 'all', 1)).toBe('needs-reply')
    expect(cycleRoomFilterSection(order, 'ai', 1)).toBe('all')
    expect(cycleRoomFilterSection(order, 'all', -1)).toBe('ai')
  })

  it('reports the section the sidebar shows as active', () => {
    const none = { unanswered: false, needsReply: false, favorite: false }
    expect(activeRoomFilterSection('all', none)).toBe('all')
    expect(activeRoomFilterSection('all', { ...none, needsReply: true })).toBe('needs-reply')
    expect(activeRoomFilterSection('local-ai', { ...none, needsReply: true })).toBe('ai')
    expect(activeRoomFilterSection('archived', none)).toBe('archive')
  })

  it('maps each section to the menu filter name', () => {
    expect(roomFilterSectionIDs.map((id) => roomFilterSectionMenuFilter(id))).toEqual(['all', 'needs-reply', 'private', 'archived', 'unanswered', 'favorites'])
  })
})
