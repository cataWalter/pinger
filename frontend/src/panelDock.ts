/** Minimum width beside the sidebar for a side panel to dock instead of overlay. */
export const DOCK_MIN_REMAINING_PX = 800

export type PanelPlacement = 'docked' | 'overlay'

export interface PanelPlacementInput {
  viewportWidth: number
  sidebarWidth: number
  /** Another panel (AI result or Language Tutor) is already docked; only one docks at a time. */
  hasOtherPanel?: boolean
}

/** Dock only when at least 800px remain beside the sidebar and no other panel owns the dock. */
export function panelPlacement({ viewportWidth, sidebarWidth, hasOtherPanel = false }: PanelPlacementInput): PanelPlacement {
  if (hasOtherPanel) return 'overlay'
  return viewportWidth - sidebarWidth >= DOCK_MIN_REMAINING_PX ? 'docked' : 'overlay'
}

/** Parse the `--sidebar-width` custom property set on `.app-shell`; falls back when unset. */
export function sidebarWidthFromShell(fallback = 320): number {
  const raw = typeof document !== 'undefined' ? getComputedStyle(document.querySelector('.app-shell') ?? document.documentElement).getPropertyValue('--sidebar-width') : ''
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
