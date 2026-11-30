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
