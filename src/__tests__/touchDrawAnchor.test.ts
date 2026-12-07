import { describe, expect, it } from 'vitest'
import { touchDrawAnchor } from '../common/touchDrawAnchor'

const bounds = { width: 400, height: 300 }

describe('touchDrawAnchor', () => {
  it('keeps the crosshair where it is for a finger (trackpad mode)', () => {
    expect(touchDrawAnchor(false, { x: 200, y: 150 }, { x: 40, y: 260 }, bounds)).toEqual({ x: 200, y: 150 })
  })

  it('puts the point under a pen tip', () => {
    expect(touchDrawAnchor(true, { x: 200, y: 150 }, { x: 40, y: 260 }, bounds)).toEqual({ x: 40, y: 260 })
  })

  it('keeps a pen point inside the pane', () => {
    expect(touchDrawAnchor(true, { x: 200, y: 150 }, { x: -5, y: 320 }, bounds)).toEqual({ x: 0, y: 300 })
  })
})
