import { Flags } from '@wailsio/runtime'

const runtimeConfigReadyEvent = 'wails:runtime-config-ready'

function isMacLiquidGlassEnabled(): boolean {
  try {
    return Flags.GetFlag('macLiquidGlass') === true
  } catch {
    return false
  }
}

// On macOS the Wails runtime injects its flags after the page starts loading, so the flag is read again once the runtime reports its config is ready. Outside Wails the flag never appears and the page keeps its opaque background.
// Reduce transparency and increased contrast both ask for solid surfaces, so the glass layer is left off.
const solidSurfaceQueries = ['(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)']

function prefersSolidSurfaces(): boolean {
  if (typeof window.matchMedia !== 'function') {
    return false
  }
  return solidSurfaceQueries.some((query) => window.matchMedia(query).matches)
}

// Returns false until the runtime flag is available. Otherwise sets or clears the glass flag to match the accessibility settings.
function syncLiquidGlass(): boolean {
  if (!isMacLiquidGlassEnabled()) {
    return false
  }
  if (prefersSolidSurfaces()) {
    delete document.documentElement.dataset.liquidGlass
  } else {
    document.documentElement.dataset.liquidGlass = 'true'
  }
  return true
}

export function markLiquidGlassWhenReady(): void {
  if (!syncLiquidGlass()) {
    window.addEventListener(runtimeConfigReadyEvent, () => syncLiquidGlass(), { once: true })
  }
  if (typeof window.matchMedia === 'function') {
    for (const query of solidSurfaceQueries) {
      window.matchMedia(query).addEventListener('change', () => syncLiquidGlass())
    }
  }
}
