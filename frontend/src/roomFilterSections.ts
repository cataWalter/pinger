export const roomFilterSectionIDs = ['all', 'needs-reply', 'ai', 'archive', 'unanswered', 'favorites'] as const

export type RoomFilterSectionID = typeof roomFilterSectionIDs[number]

export type RoomFilterActions = {
  applyMenuFilter: (filter: string) => void
  toggleRoomRefinement: (refinement: 'unanswered' | 'needsReply' | 'favorite') => void
}

const knownRoomFilterSectionIDs = new Set<string>(roomFilterSectionIDs)

// Unknown and duplicate ids are dropped and missing ids are appended, so a stale or partial preference still yields every section once.
export function orderRoomFilterSections(stored: string): RoomFilterSectionID[] {
  const order: RoomFilterSectionID[] = []
  for (const id of stored.split(',')) {
    const trimmed = id.trim()
    if (knownRoomFilterSectionIDs.has(trimmed) && !order.includes(trimmed as RoomFilterSectionID)) order.push(trimmed as RoomFilterSectionID)
  }
  for (const id of roomFilterSectionIDs) {
    if (!order.includes(id)) order.push(id)
  }
  return order
}

export function moveRoomFilterSection(order: RoomFilterSectionID[], fromID: RoomFilterSectionID, toID: RoomFilterSectionID): RoomFilterSectionID[] {
  const from = order.indexOf(fromID)
  const to = order.indexOf(toID)
  if (from < 0 || to < 0 || from === to) return order
  const next = order.slice()
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

// Runs the same action as clicking the section so the keyboard and mouse paths stay in step.
export function activateRoomFilterSection(id: RoomFilterSectionID, actions: RoomFilterActions) {
  switch (id) {
    case 'all':
      actions.applyMenuFilter('all')
      return
    case 'needs-reply':
      actions.toggleRoomRefinement('needsReply')
      return
    case 'ai':
      actions.applyMenuFilter('private')
      return
    case 'archive':
      actions.applyMenuFilter('archived')
      return
    case 'unanswered':
      actions.toggleRoomRefinement('unanswered')
      return
    case 'favorites':
      actions.toggleRoomRefinement('favorite')
  }
}
