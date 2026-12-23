import { type Message } from '../bindings/mychat/desktop/models.js'
import { type MediaGalleryFilter } from './appTypes'

export function mediaGalleryCategory(message: Message): Exclude<MediaGalleryFilter, 'all'> {
  if (message.mediaMime.startsWith('audio/') || message.mediaType === 'm.audio') return 'audio'
  if (message.mediaMime.startsWith('image/') || message.mediaType === 'm.image') return 'images'
  if (message.mediaMime.startsWith('video/') || message.mediaType === 'm.video') return 'videos'
  return 'files'
}

export function filterMediaGalleryItems(items: Message[], filter: MediaGalleryFilter) {
  return filter === 'all' ? items : items.filter((message) => mediaGalleryCategory(message) === filter)
}

// The viewer displays images and videos, so arrow-key navigation steps through both and skips audio and files.
export function filterViewerMediaItems(items: Message[]) {
  return items.filter((message) => {
    const category = mediaGalleryCategory(message)
    return category === 'images' || category === 'videos'
  })
}

export function hasGalleryMedia(message: Message) {
  return Boolean(message.mediaUri && !message.redacted && !message.decryptionError)
}

export type MediaGalleryDateRange = 'any' | 'week' | 'month' | 'year'

export type MediaGalleryRefinement = {
  sender: string
  dateRange: MediaGalleryDateRange
  search: string
  now: number
}

const MEDIA_GALLERY_DATE_RANGE_MS: Record<Exclude<MediaGalleryDateRange, 'any'>, number> = {
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
  year: 365 * 24 * 60 * 60 * 1000,
}

// mediaGallerySenders lists each sender once, sorted by display name, for the sender filter.
export function mediaGallerySenders(items: Message[]) {
  const senders = new Map<string, string>()
  for (const message of items) {
    if (message.sender && !senders.has(message.sender)) senders.set(message.sender, message.senderName || message.sender)
  }
  return Array.from(senders, ([id, name]) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name))
}

// The filename is the attachment body, so filename search matches the body without case or edge whitespace.
export function refineMediaGalleryItems(items: Message[], refinement: MediaGalleryRefinement) {
  const search = refinement.search.trim().toLowerCase()
  const earliest = refinement.dateRange === 'any' ? null : refinement.now - MEDIA_GALLERY_DATE_RANGE_MS[refinement.dateRange]
  return items.filter((message) => {
    if (refinement.sender && message.sender !== refinement.sender) return false
    if (earliest !== null && !(message.timestamp >= earliest)) return false
    if (search && !(message.body || '').trim().toLowerCase().includes(search)) return false
    return true
  })
}

export function mediaGalleryMessageKey(message: Message) {
  return message.id || message.transactionId || `${message.timestamp}:${message.sender}:${message.mediaUri}:${message.body}`
}
