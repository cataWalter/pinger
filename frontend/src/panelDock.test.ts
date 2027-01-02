import { describe, expect, it } from 'vitest'
import { DOCK_MIN_REMAINING_PX, panelPlacement } from './panelDock'

describe('panelPlacement', () => {
  it('docks at exactly 800px beside the sidebar (default 1100px window, 300px sidebar)', () => {
    expect(panelPlacement({ viewportWidth: 1100, sidebarWidth: 300 })).toBe('docked')
    expect(panelPlacement({ viewportWidth: 1099, sidebarWidth: 300 })).toBe('overlay')
  })

  it('respects the exported threshold', () => {
    expect(panelPlacement({ viewportWidth: DOCK_MIN_REMAINING_PX + 280, sidebarWidth: 280 })).toBe('docked')
  })

  it('never docks when another panel is docked', () => {
    expect(panelPlacement({ viewportWidth: 1600, sidebarWidth: 280, hasOtherPanel: true })).toBe('overlay')
  })

})
