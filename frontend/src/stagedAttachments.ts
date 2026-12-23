import type { StagedAttachment } from './appTypes'

export function updateStagedAttachment(items: StagedAttachment[], id: string, patch: Partial<StagedAttachment>) {
  return items.map((item) => item.id === id ? { ...item, ...patch } : item)
}

// moveStagedAttachment swaps an attachment with its neighbour in the same room. Other rooms keep their positions,
// and the send order follows the order of the tray.
export function moveStagedAttachment(items: StagedAttachment[], id: string, delta: number) {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0) return items
  const item = items[index]
  const roomIndexes = items.flatMap((candidate, position) => candidate.accountID === item.accountID && candidate.roomID === item.roomID ? [position] : [])
  const target = roomIndexes[roomIndexes.indexOf(index) + delta]
  if (target === undefined) return items
  const next = items.slice()
  next[index] = items[target]
  next[target] = item
  return next
}
