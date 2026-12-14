import { test } from 'vitest'
import type { Message, Room } from '../bindings/mychat/desktop/models.js'
import { appendedTimelineMessageIDs, mergeTimelineMessages, reconcileRoomSnapshots, timelineFirstItemIndex } from './appShared'

const currentMessages = Array.from({ length: 5_000 }, (_, index) => ({
  id: `$event-${index}`,
  transactionId: '',
  timestamp: index,
}) as Message)

const incomingMessages = Array.from({ length: 5_000 }, (_, index) => ({
  id: `$event-${index < 2_500 ? index : 5_000 + index}`,
  transactionId: '',
  timestamp: index,
}) as Message)

const currentRooms = Array.from({ length: 1_000 }, (_, index) => ({
  id: `!room-${index}:example.org`,
  accountId: 'primary',
  name: `Room ${index}`,
}) as Room)

const incomingRooms = currentRooms.map((room) => ({ ...room }))

// A 10,000-message room history with a redacted message every tenth entry,
// matching the shape of a long-loaded timeline.
const largeHistory = Array.from({ length: 10_000 }, (_, index) => ({
  id: `$event-${index}`,
  transactionId: '',
  timestamp: index,
  sender: `$sender-${index % 50}:example.org`,
  body: `Message ${index}`,
  redacted: index % 10 === 0,
}) as Message)

const appendedHistory = [...largeHistory, { ...largeHistory[largeHistory.length - 1], id: '$event-new' } as Message]

const olderHistory = Array.from({ length: 5_000 }, (_, index) => ({
  id: `$older-${index}`,
  transactionId: '',
  timestamp: index - 5_000,
  sender: `$sender-${index % 50}:example.org`,
  body: `Older message ${index}`,
  redacted: false,
}) as Message)

const prependedHistory = [...olderHistory, ...largeHistory]

test('large collection performance', async ({ bench }) => {
  await bench('merge 5,000 current and 5,000 incoming messages under 250 ms', () => {
    const started = performance.now()
    const merged = mergeTimelineMessages(currentMessages, incomingMessages)
    const elapsed = performance.now() - started
    if (merged.length !== 7_500) throw new Error(`Expected 7,500 messages, got ${merged.length}.`)
    if (elapsed > 250) throw new Error(`Message merge took ${elapsed.toFixed(1)} ms.`)
  }).run()

  await bench('reconcile 1,000 rooms under 100 ms', () => {
    const started = performance.now()
    const reconciled = reconcileRoomSnapshots(currentRooms, incomingRooms)
    const elapsed = performance.now() - started
    if (reconciled !== currentRooms) throw new Error('Unchanged room snapshots should preserve the current array.')
    if (elapsed > 100) throw new Error(`Room reconciliation took ${elapsed.toFixed(1)} ms.`)
  }).run()
})

test('large-history timeline performance', async ({ bench }) => {
  await bench('detect 1 append across 10,000 messages under 100 ms', () => {
    const started = performance.now()
    const additions = appendedTimelineMessageIDs(largeHistory, appendedHistory)
    const elapsed = performance.now() - started
    if (additions.size !== 1 || !additions.has('$event-new')) throw new Error('Expected exactly the appended message to be reported.')
    if (elapsed > 100) throw new Error(`Append detection took ${elapsed.toFixed(1)} ms.`)
  }).run()

  await bench('anchor 10,000 messages after 5,000 prepended under 100 ms', () => {
    const started = performance.now()
    const firstIndex = timelineFirstItemIndex(largeHistory, prependedHistory, 10_000)
    const elapsed = performance.now() - started
    if (firstIndex !== 5_000) throw new Error(`Expected first index 5,000, got ${firstIndex}.`)
    if (elapsed > 100) throw new Error(`Anchor adjustment took ${elapsed.toFixed(1)} ms.`)
  }).run()

  await bench('filter redactions from 10,000 messages under 50 ms', () => {
    const started = performance.now()
    const visible = largeHistory.filter((message) => !message.redacted)
    const elapsed = performance.now() - started
    if (visible.length !== 9_000) throw new Error(`Expected 9,000 visible messages, got ${visible.length}.`)
    if (elapsed > 50) throw new Error(`Redaction filter took ${elapsed.toFixed(1)} ms.`)
  }).run()
})