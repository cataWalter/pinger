import { describe, expect, it } from 'vitest'
import type { Message } from '../bindings/mychat/desktop/models.js'
import { mediaGallerySenders, refineMediaGalleryItems } from './mediaGallery'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000

function media(overrides: Partial<Message>): Message {
  return {
    id: '$event',
    sender: '@alice:example.org',
    senderName: 'Alice',
    body: 'photo.jpg',
    timestamp: NOW,
    mediaMime: 'image/jpeg',
    mediaType: 'm.image',
    mediaUri: 'mxc://example.org/photo',
    ...overrides,
  } as Message
}

function bodies(items: Message[]) {
  return items.map((message) => message.body)
}

const noRefinement = { sender: '', dateRange: 'any' as const, search: '', now: NOW }

describe('refineMediaGalleryItems', () => {
  it('returns every item when no refinement is set', () => {
    const items = [media({ body: 'a.jpg' }), media({ body: 'b.jpg' })]
    expect(refineMediaGalleryItems(items, noRefinement)).toEqual(items)
  })

  it('keeps only items from the selected sender', () => {
    const items = [
      media({ body: 'alice.jpg', sender: '@alice:example.org' }),
      media({ body: 'bob.jpg', sender: '@bob:example.org', senderName: 'Bob' }),
    ]
    expect(bodies(refineMediaGalleryItems(items, { ...noRefinement, sender: '@bob:example.org' }))).toEqual(['bob.jpg'])
  })

  it('applies date windows measured from the given now', () => {
    const items = [
      media({ body: 'recent.jpg', timestamp: NOW - 2 * DAY }),
      media({ body: 'older.jpg', timestamp: NOW - 20 * DAY }),
      media({ body: 'old.jpg', timestamp: NOW - 40 * DAY }),
      media({ body: 'ancient.jpg', timestamp: NOW - 200 * DAY }),
      media({ body: 'stale.jpg', timestamp: NOW - 400 * DAY }),
    ]
    expect(bodies(refineMediaGalleryItems(items, { ...noRefinement, dateRange: 'week' }))).toEqual(['recent.jpg'])
    expect(bodies(refineMediaGalleryItems(items, { ...noRefinement, dateRange: 'month' }))).toEqual(['recent.jpg', 'older.jpg'])
    expect(bodies(refineMediaGalleryItems(items, { ...noRefinement, dateRange: 'year' }))).toEqual(['recent.jpg', 'older.jpg', 'old.jpg', 'ancient.jpg'])
    expect(bodies(refineMediaGalleryItems(items, { ...noRefinement, dateRange: 'any' }))).toHaveLength(5)
  })

  it('matches filenames case-insensitively and ignores surrounding whitespace in the query and body', () => {
    const items = [
      media({ body: '  Holiday-Beach.JPG ' }),
      media({ body: 'invoice.pdf' }),
      media({ body: '' }),
    ]
    expect(bodies(refineMediaGalleryItems(items, { ...noRefinement, search: '  HOLIDAY-beach ' }))).toEqual(['  Holiday-Beach.JPG '])
    expect(refineMediaGalleryItems(items, { ...noRefinement, search: '   ' })).toHaveLength(3)
  })

  it('combines sender, date, and filename criteria', () => {
    const items = [
      media({ body: 'trip-1.jpg', sender: '@alice:example.org', timestamp: NOW - DAY }),
      media({ body: 'trip-2.jpg', sender: '@bob:example.org', senderName: 'Bob', timestamp: NOW - DAY }),
      media({ body: 'trip-3.jpg', sender: '@alice:example.org', timestamp: NOW - 90 * DAY }),
    ]
    const refined = refineMediaGalleryItems(items, { sender: '@alice:example.org', dateRange: 'month', search: 'trip', now: NOW })
    expect(bodies(refined)).toEqual(['trip-1.jpg'])
  })
})

describe('mediaGallerySenders', () => {
  it('lists each sender once, sorted by display name, and falls back to the user id', () => {
    const items = [
      media({ sender: '@zoe:example.org', senderName: 'Zoe' }),
      media({ sender: '@alice:example.org', senderName: 'Alice' }),
      media({ sender: '@alice:example.org', senderName: 'Alice' }),
      media({ sender: '@bot:example.org', senderName: '' }),
      media({ sender: '', senderName: 'Nobody' }),
    ]
    const senders = mediaGallerySenders(items)
    expect(senders).toHaveLength(3)
    expect(senders).toContainEqual({ id: '@alice:example.org', name: 'Alice' })
    expect(senders).toContainEqual({ id: '@bot:example.org', name: '@bot:example.org' })
    expect(senders).toContainEqual({ id: '@zoe:example.org', name: 'Zoe' })
    const names = senders.map((sender) => sender.name)
    expect(names.indexOf('Alice')).toBeLessThan(names.indexOf('Zoe'))
  })
})
