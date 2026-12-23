const REGION_ID = 'app-announcer'

// announce speaks a short status message through one polite live region. The region is cleared first so that
// repeating the same message is announced again.
export function announce(message: string) {
  if (typeof document === 'undefined' || !message) return
  let region = document.getElementById(REGION_ID)
  if (!region) {
    region = document.createElement('div')
    region.id = REGION_ID
    region.className = 'visually-hidden'
    region.setAttribute('role', 'status')
    region.setAttribute('aria-live', 'polite')
    region.setAttribute('aria-atomic', 'true')
    document.body.append(region)
  }
  const target = region
  target.textContent = ''
  window.setTimeout(() => {
    target.textContent = message
  }, 100)
}
