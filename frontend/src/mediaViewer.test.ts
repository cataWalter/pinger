import { describe, expect, it } from 'vitest'
import { adjacentMediaIndex, clampMediaPan, clampMediaZoom, stepMediaZoom, zoomAroundPointer } from './mediaViewer'

describe('media zoom', () => {
  it('keeps zoom within the viewer limits', () => {
    expect(clampMediaZoom(0.2)).toBe(1)
    expect(clampMediaZoom(9)).toBe(4)
    expect(clampMediaZoom(Number.NaN)).toBe(1)
  })

  it('stops at the limits when stepping past them', () => {
    expect(stepMediaZoom(1, 'out')).toBe(1)
    expect(stepMediaZoom(4, 'in')).toBe(4)
  })

  it('returns to the starting zoom after stepping in and out', () => {
    expect(stepMediaZoom(stepMediaZoom(2, 'in'), 'out')).toBeCloseTo(2)
  })

  it('keeps the content under the pointer fixed while zooming', () => {
    const pan = { x: 30, y: -20 }
    const pointer = { x: 120, y: 60 }
    const nextPan = zoomAroundPointer(pan, pointer, 2, 3)
    const content = { x: (pointer.x - pan.x) / 2, y: (pointer.y - pan.y) / 2 }
    expect(nextPan.x + 3 * content.x).toBeCloseTo(pointer.x)
    expect(nextPan.y + 3 * content.y).toBeCloseTo(pointer.y)
  })

  it('does not move the pan when zooming at the image center', () => {
    expect(zoomAroundPointer({ x: 0, y: 0 }, { x: 0, y: 0 }, 1, 2)).toEqual({ x: 0, y: 0 })
  })
})

describe('media pan', () => {
  it('keeps an image that fits the viewport centered', () => {
    const pan = clampMediaPan({ x: 40, y: -40 }, { width: 300, height: 200 }, 1, { width: 800, height: 600 })
    expect(pan.x).toBeCloseTo(0)
    expect(pan.y).toBeCloseTo(0)
  })

  it('limits pan to the edges of the zoomed image', () => {
    const fitSize = { width: 400, height: 300 }
    const viewport = { width: 500, height: 400 }
    expect(clampMediaPan({ x: 500, y: -500 }, fitSize, 2, viewport)).toEqual({ x: 150, y: -100 })
    expect(clampMediaPan({ x: 10, y: 20 }, fitSize, 2, viewport)).toEqual({ x: 10, y: 20 })
  })
})

describe('adjacent media index', () => {
  it('moves to the neighboring item in either direction', () => {
    expect(adjacentMediaIndex(2, 5, 1)).toBe(3)
    expect(adjacentMediaIndex(2, 5, -1)).toBe(1)
  })

  it('returns null at either end of the list', () => {
    expect(adjacentMediaIndex(0, 5, -1)).toBeNull()
    expect(adjacentMediaIndex(4, 5, 1)).toBeNull()
  })

  it('returns null for an index outside the list', () => {
    expect(adjacentMediaIndex(-1, 5, 1)).toBeNull()
    expect(adjacentMediaIndex(5, 5, -1)).toBeNull()
  })
})
