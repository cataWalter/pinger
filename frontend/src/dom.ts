export function isTextEntryTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest('input, textarea, select, [contenteditable="true"]')))
}

export function isApplePlatform() {
  return /Mac|iPhone|iPad/.test(navigator.platform)
}

export function primaryModifierLabel() {
  return isApplePlatform() ? '⌘' : 'Ctrl'
}

let startupLowSpecMode: boolean | null = null
let startupDiskCacheMode: boolean | null = null

export function recordStartupLowSpecMode(enabled: boolean) {
  if (startupLowSpecMode === null) startupLowSpecMode = enabled
}

export function lowSpecRestartRequired(currentEnabled: boolean): boolean {
  return startupLowSpecMode !== null && startupLowSpecMode !== currentEnabled
}

export function resetStartupLowSpecMode() {
  startupLowSpecMode = null
}

export function recordStartupDiskCacheMode(enabled: boolean) {
  if (startupDiskCacheMode === null) startupDiskCacheMode = enabled
}

export function diskCacheRestartRequired(currentEnabled: boolean): boolean {
  return startupDiskCacheMode !== null && startupDiskCacheMode !== currentEnabled
}

export function resetStartupDiskCacheMode() {
  startupDiskCacheMode = null
}

export function lowSpecModeEnabled(): boolean {
  return document.documentElement.dataset.lowSpec === 'true'
}

export function diskCacheModeEnabled(): boolean {
  return document.documentElement.dataset.diskCache === 'true'
}

export function preferredScrollBehavior(behavior: ScrollBehavior = 'smooth'): ScrollBehavior {
  if (lowSpecModeEnabled()) return 'auto'
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : behavior
}

export function observeScrollChildren(
  container: HTMLElement,
  onResize: () => void,
  nestedSelector?: string,
  observerRef?: { current: ResizeObserver | null },
) {
  if (typeof ResizeObserver === 'undefined') return undefined
  const observer = observerRef?.current ?? new ResizeObserver(onResize)
  if (observerRef) observerRef.current = observer
  let mutationObserver: MutationObserver | null = null
  let observedVirtRoot: Element | null = null
  const observeTargets = () => {
    observer.disconnect()
    observer.observe(container)
    for (const child of Array.from(container.children)) observer.observe(child)
    if (nestedSelector) {
      for (const nested of Array.from(container.querySelectorAll(nestedSelector))) observer.observe(nested)
      const virtRoot = container.querySelector('[data-virtuoso-scroller]')
      if (virtRoot && virtRoot !== observedVirtRoot && mutationObserver) {
        observedVirtRoot = virtRoot
        mutationObserver.observe(virtRoot, { childList: true, subtree: true })
      }
    }
  }
  if (typeof MutationObserver !== 'undefined') {
    mutationObserver = new MutationObserver(observeTargets)
    mutationObserver.observe(container, { childList: true })
  }
  observeTargets()
  if (!mutationObserver) {
    return () => { if (!observerRef) observer.disconnect() }
  }
  return () => {
    mutationObserver.disconnect()
    if (!observerRef) observer.disconnect()
  }
}

export function syncPinnedScroll(
  element: HTMLElement,
  stickRef: { current: boolean },
  pinnedRef: { current: number | null },
  nearBottom: boolean,
  settling = false,
) {
  if (nearBottom && (stickRef.current || element.scrollTop > 0 || element.scrollHeight > element.clientHeight + 4)) {
    stickRef.current = true
  } else if (!settling && !nearBottom && !(pinnedRef.current !== null && element.scrollTop >= pinnedRef.current - 1)) {
    stickRef.current = false
  }
  if (stickRef.current && pinnedRef.current !== null && element.scrollTop > pinnedRef.current) {
    pinnedRef.current = element.scrollTop
  }
}
