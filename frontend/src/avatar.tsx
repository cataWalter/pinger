import { useEffect, useRef, useState } from 'react'
import { matrixMXCMediaURL } from './ChatMediaRenderer'
import {
  MAX_CACHED_AVATARS,
  MAX_CACHED_AVATARS_DISK_CACHE,
  MAX_CACHED_AVATARS_LOW_SPEC,
  MAX_MISSING_AVATARS,
  MAX_MISSING_AVATARS_DISK_CACHE,
} from './appConstants'
import { diskCacheModeEnabled, lowSpecModeEnabled } from './dom'

export function cachedAvatarSource(uri: string) {
  const cached = avatarSources.get(uri)
  if (cached) {
    avatarSources.delete(uri)
    avatarSources.set(uri, cached)
  }
  return cached
}

export function trimMissingAvatarCache(maxEntries: number) {
  while (missingAvatarSources.size > maxEntries) {
    const oldest = missingAvatarSources.values().next().value
    if (!oldest) break
    missingAvatarSources.delete(oldest)
  }
}

export function cacheMissingAvatar(uri: string) {
  avatarSources.delete(uri)
  missingAvatarSources.delete(uri)
  missingAvatarSources.add(uri)
  trimMissingAvatarCache(diskCacheModeEnabled() ? MAX_MISSING_AVATARS_DISK_CACHE : MAX_MISSING_AVATARS)
}

export function initials(label: string) {
  const words = label.trim().split(/\s+/).filter(Boolean)
  const parts = words.length > 1 ? words.slice(0, 2) : [words[0]?.slice(0, 2) ?? '?']
  return parts
    .map((part) => part[0])
    .join('')
    .toUpperCase()
}

const SENDER_COLOR_HUES = [352, 17, 37, 64, 145, 181, 200, 224, 250, 278, 318, 338] as const

export function senderColorIndex(senderKey: string): number {
  const normalized = senderKey || '?'
  let hash = 2166136261
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % SENDER_COLOR_HUES.length
}

export function senderColorHue(senderKey: string): number {
  return SENDER_COLOR_HUES[senderColorIndex(senderKey)]
}

export function senderColorVar(senderKey: string): string {
  return `var(--sender-color-${senderColorIndex(senderKey)})`
}

export function senderColorStyle(senderKey: string): React.CSSProperties {
  return {
    '--sender-color': senderColorVar(senderKey),
  } as React.CSSProperties
}

export function replySenderColorStyle(senderKey: string): React.CSSProperties {
  return {
    '--reply-sender-color': senderColorVar(senderKey),
  } as React.CSSProperties
}

function avatarStyleForHue(hue: number): React.CSSProperties {
  return {
    '--avatar-hue': String(hue),
    background: `linear-gradient(135deg, hsl(${hue} var(--avatar-sat, 34%) var(--avatar-bg-start, 88%)) 0%, hsl(${(hue + 24) % 360} var(--avatar-sat-end, 32%) var(--avatar-bg-end, 80%)) 100%)`,
    color: `hsl(${hue} var(--avatar-ink-sat, 38%) var(--avatar-ink-l, 24%))`,
  } as React.CSSProperties
}

export function avatarHue(label: string) {
  let hash = 0
  for (let i = 0; i < label.length; i++) hash = (hash * 31 + label.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

export function avatarStyle(label: string) {
  return avatarStyleForHue(avatarHue(label || '?'))
}

export function senderAvatarStyle(senderKey: string) {
  return avatarStyleForHue(senderColorHue(senderKey))
}

export const avatarSources = new Map<string, string>()

export const missingAvatarSources = new Set<string>()

const MEDIA_VISIBILITY_MARGIN_PX = 600
const MEDIA_VISIBILITY_MARGIN_DISK_CACHE_PX = 120

function mediaVisibilityMarginPx() {
  return diskCacheModeEnabled() ? MEDIA_VISIBILITY_MARGIN_DISK_CACHE_PX : MEDIA_VISIBILITY_MARGIN_PX
}

type MediaVisibilityTarget = {
  callback: (isNearViewport: boolean) => void
  lastValue?: boolean
}

type MediaRootObserver = {
  root: Element | null
  observer: IntersectionObserver
  targets: Map<Element, MediaVisibilityTarget>
  scrollTarget: Element | Window
  frame: number | null
  onScroll: () => void
  resizeObserver: ResizeObserver | null
}

const mediaRootObservers = new Map<Element | null, MediaRootObserver>()

function findMediaScrollRoot(element: Element): Element | null {
  let current = element.parentElement
  while (current) {
    if (current.matches('.timeline, .media-gallery-content, .thread-panel-messages')) return current
    const overflowY = typeof getComputedStyle === 'function' ? getComputedStyle(current).overflowY : ''
    if (overflowY === 'auto' || overflowY === 'scroll') return current
    current = current.parentElement
  }
  return null
}

function measureElementNearRoot(element: Element, root: Element | null): boolean | null {
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const rootRect = root
    ? root.getBoundingClientRect()
    : { top: 0, bottom: window.innerHeight, height: window.innerHeight }
  if (rootRect.height <= 0) return null
  const margin = mediaVisibilityMarginPx()
  return rect.bottom >= rootRect.top - margin && rect.top <= rootRect.bottom + margin
}

function emitMediaVisibility(element: Element, rootObserver: MediaRootObserver, rawIntersecting?: boolean) {
  const state = rootObserver.targets.get(element)
  if (!state) return
  const measured = measureElementNearRoot(element, rootObserver.root)
  // Prefer actual scroll-container bounds when layout is available so WebKit
  // cannot falsely unload visible or near-viewport images during scroll.
  const isNear = measured !== null
    ? (rawIntersecting === true || measured)
    : rawIntersecting
  if (isNear === undefined || state.lastValue === isNear) return
  state.lastValue = isNear
  state.callback(isNear)
}

export function observeMediaVisibility(element: Element, callback: (isNearViewport: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') {
    callback(true)
    return () => { }
  }
  const root = findMediaScrollRoot(element)
  let rootObserver = mediaRootObservers.get(root)
  if (!rootObserver) {
    const targets = new Map<Element, MediaVisibilityTarget>()
    const scrollTarget: Element | Window = root ?? window
    const created: MediaRootObserver = {
      root,
      observer: null as unknown as IntersectionObserver,
      targets,
      scrollTarget,
      frame: null,
      onScroll: () => {
        if (created.frame !== null) return
        created.frame = requestAnimationFrame(() => {
          created.frame = null
          for (const target of Array.from(created.targets.keys())) emitMediaVisibility(target, created)
        })
      },
      resizeObserver: null,
    }
    created.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) emitMediaVisibility(entry.target, created, entry.isIntersecting)
    }, { root, rootMargin: `${MEDIA_VISIBILITY_MARGIN_PX}px 0px` })
    scrollTarget.addEventListener('scroll', created.onScroll, { passive: true })
    if (!root) window.addEventListener('resize', created.onScroll, { passive: true })
    if (root && typeof ResizeObserver !== 'undefined') {
      created.resizeObserver = new ResizeObserver(created.onScroll)
      created.resizeObserver.observe(root)
    }
    rootObserver = created
    mediaRootObservers.set(root, rootObserver)
  }
  const targetState: MediaVisibilityTarget = { callback }
  rootObserver.targets.set(element, targetState)
  rootObserver.observer.observe(element)
  const initialMeasured = measureElementNearRoot(element, root)
  if (initialMeasured !== null) {
    targetState.lastValue = initialMeasured
    if (initialMeasured) callback(true)
  }
  if (initialMeasured !== true) rootObserver.onScroll()
  return () => {
    rootObserver.targets.delete(element)
    rootObserver.observer.unobserve(element)
    if (rootObserver.targets.size === 0) {
      rootObserver.observer.disconnect()
      rootObserver.scrollTarget.removeEventListener('scroll', rootObserver.onScroll)
      if (!rootObserver.root) window.removeEventListener('resize', rootObserver.onScroll)
      rootObserver.resizeObserver?.disconnect()
      if (rootObserver.frame !== null) cancelAnimationFrame(rootObserver.frame)
      if (mediaRootObservers.get(root) === rootObserver) mediaRootObservers.delete(root)
    }
  }
}

export function refreshMediaVisibility(root: Element | null) {
  const rootObserver = mediaRootObservers.get(root)
  if (!rootObserver) return
  for (const target of Array.from(rootObserver.targets.keys())) emitMediaVisibility(target, rootObserver)
}

export function trimAvatarCache(maxEntries: number) {
  while (avatarSources.size > maxEntries) {
    const oldest = avatarSources.keys().next().value
    if (!oldest) break
    avatarSources.delete(oldest)
  }
}

let sharedAvatarObserver: IntersectionObserver | null = null
const avatarVisibilityCallbacks = new Map<Element, () => void>()

function observeAvatarVisibility(element: Element, onVisible: () => void) {
  if (typeof IntersectionObserver === 'undefined') {
    onVisible()
    return () => { }
  }
  if (!sharedAvatarObserver) {
    sharedAvatarObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const callback = avatarVisibilityCallbacks.get(entry.target)
        if (!callback) continue
        avatarVisibilityCallbacks.delete(entry.target)
        sharedAvatarObserver?.unobserve(entry.target)
        callback()
      }
    }, { rootMargin: '96px' })
  }
  avatarVisibilityCallbacks.set(element, onVisible)
  sharedAvatarObserver.observe(element)
  return () => {
    avatarVisibilityCallbacks.delete(element)
    sharedAvatarObserver?.unobserve(element)
    if (avatarVisibilityCallbacks.size === 0 && sharedAvatarObserver) {
      sharedAvatarObserver.disconnect()
      sharedAvatarObserver = null
    }
  }
}

export function loadAvatarSource(uri: string) {
  const cached = cachedAvatarSource(uri)
  if (cached) return Promise.resolve(cached)
  if (missingAvatarSources.has(uri)) return Promise.resolve(null)

  const source = matrixMXCMediaURL(uri)
  if (!source) {
    cacheMissingAvatar(uri)
    return Promise.resolve(null)
  }
  avatarSources.set(uri, source)
  const avatarLimit = diskCacheModeEnabled()
    ? MAX_CACHED_AVATARS_DISK_CACHE
    : lowSpecModeEnabled()
      ? MAX_CACHED_AVATARS_LOW_SPEC
      : MAX_CACHED_AVATARS
  trimAvatarCache(avatarLimit)
  return Promise.resolve(source)
}

export function Avatar({ uri, label, className, style, deferLoad = false }: {
  uri?: string
  label: string
  className: string
  style?: React.CSSProperties
  deferLoad?: boolean
}) {
  const avatarRef = useRef<HTMLDivElement>(null)
  const [source, setSource] = useState(() => uri ? cachedAvatarSource(uri) ?? null : null)
  const [nearViewport, setNearViewport] = useState(!deferLoad)

  useEffect(() => {
    if (!deferLoad || nearViewport || !uri) return
    const element = avatarRef.current
    if (!element) {
      setNearViewport(true)
      return
    }
    return observeAvatarVisibility(element, () => setNearViewport(true))
  }, [deferLoad, nearViewport, uri])

  useEffect(() => {
    let active = true
    const cached = uri ? cachedAvatarSource(uri) : undefined
    if (!uri || cached) {
      setSource(cached ?? null)
      return () => { active = false }
    }
    if (!nearViewport) {
      setSource(null)
      return () => { active = false }
    }

    setSource(null)
    void loadAvatarSource(uri).then((loadedSource) => {
      if (active) setSource(loadedSource)
    })
    return () => { active = false }
  }, [uri, nearViewport])

  return (
    <div ref={avatarRef} className={className} style={style}>
      {source ? <img className="avatar-image" src={source} alt="" loading="lazy" decoding="async" onError={() => {
        if (uri) cacheMissingAvatar(uri)
        setSource(null)
      }} /> : initials(label)}
    </div>
  )
}

export function networkHue(label: string) {
  let hash = 0
  for (const char of label) hash = (hash * 31 + char.charCodeAt(0)) % 360
  return hash
}
