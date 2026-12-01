export type MediaPoint = { x: number; y: number }
export type MediaSize = { width: number; height: number }
export type MediaNavigation = 'previous' | 'next' | 'first' | 'last'

export const MIN_MEDIA_ZOOM = 1
export const MAX_MEDIA_ZOOM = 4
const MEDIA_ZOOM_STEP = 1.25

export function clampMediaZoom(zoom: number) {
  if (!Number.isFinite(zoom)) return MIN_MEDIA_ZOOM
  return Math.min(MAX_MEDIA_ZOOM, Math.max(MIN_MEDIA_ZOOM, zoom))
}

export function stepMediaZoom(zoom: number, direction: 'in' | 'out') {
  return clampMediaZoom(direction === 'in' ? zoom * MEDIA_ZOOM_STEP : zoom / MEDIA_ZOOM_STEP)
}

// Keeps the content under the pointer fixed while scaling. The pointer and pan are measured from the image center,
// which is the transform origin. Derivation: pointer = pan + zoom * content, so the pan that keeps content fixed is
// pointer - (pointer - pan) * (nextZoom / zoom).
export function zoomAroundPointer(pan: MediaPoint, pointer: MediaPoint, zoom: number, nextZoom: number): MediaPoint {
  const ratio = nextZoom / zoom
  return {
    x: pointer.x - (pointer.x - pan.x) * ratio,
    y: pointer.y - (pointer.y - pan.y) * ratio,
  }
}

// fitSize is the rendered image size at zoom 1. Pan is limited so the scaled image never leaves a gap at the viewport edge.
export function clampMediaPan(pan: MediaPoint, fitSize: MediaSize, zoom: number, viewport: MediaSize): MediaPoint {
  const maxX = Math.max(0, (fitSize.width * zoom - viewport.width) / 2)
  const maxY = Math.max(0, (fitSize.height * zoom - viewport.height) / 2)
  return {
    x: Math.min(maxX, Math.max(-maxX, pan.x)),
    y: Math.min(maxY, Math.max(-maxY, pan.y)),
  }
}

export function adjacentMediaIndex(index: number, count: number, step: 1 | -1): number | null {
  if (index < 0 || index >= count) return null
  const next = index + step
  return next >= 0 && next < count ? next : null
}
