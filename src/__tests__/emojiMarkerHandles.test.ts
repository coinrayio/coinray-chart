import { describe, it, expect } from 'vitest'
import emojiMarker from '../extension/overlay/emojiMarker'
import type Coordinate from '../common/Coordinate'
import type { Overlay } from '../component/Overlay'

const ICON = 'svg:FM0 0L24 24Z'
const center = { x: 100, y: 100 }
const coordinates = [center]
const toPoint = (): never => { throw new Error('the point must not move') }

function setup (extendData: unknown = { text: ICON }) {
  const template = emojiMarker()
  const overlay = { id: 'o1', points: [{ dataIndex: 3, value: 5 }], extendData } as unknown as Overlay
  const handles = (): Coordinate[] => template.createExtraHandles!({ overlay, coordinates })
  const drag = (index: number, coordinate: Coordinate, shiftKey = false, pressCoordinate?: Coordinate): void => {
    template.moveExtraHandle!({ overlay, index, coordinate, coordinates, shiftKey, pressCoordinate, toPoint, toCoordinate: () => null, pressCoordinates: coordinates })
  }
  const size = (): unknown => template.getProperties!('o1').textFontSize
  return { template, overlay, handles, drag, size }
}

describe('icon handles', () => {
  it('puts four corners around the glyph and an unseen rotate zone outside each', () => {
    const handles = setup().handles()
    // Default size 40: half of it plus 4 of padding.
    expect(handles.slice(4)).toEqual([{ x: 76, y: 76 }, { x: 124, y: 76 }, { x: 124, y: 124 }, { x: 76, y: 124 }])
    handles.slice(0, 4).forEach((zone, i) => {
      expect(zone).toMatchObject({ zoneRadius: 12, hideWhileDragged: true })
      expect(Math.hypot(zone.x - handles[4 + i].x, zone.y - handles[4 + i].y)).toBeCloseTo(14)
      expect(Math.hypot(zone.x - 100, zone.y - 100)).toBeGreaterThan(Math.hypot(24, 24))
    })
  })

  it.each([4, 5, 6, 7])('corner %i sizes the icon and stays under the pointer, the point does not move', (index) => {
    const { overlay, handles, drag, size } = setup()
    const corner = handles()[index]
    const target = { x: 100 + (corner.x - 100) * 2, y: 100 + (corner.y - 100) * 2 }
    drag(index, target)
    expect(size()).toBe(88)
    expect(handles()[index]).toEqual(target)
    expect(overlay.points).toEqual([{ dataIndex: 3, value: 5 }])
  })

  it('keeps a smallest size', () => {
    const icon = setup()
    icon.drag(6, center)
    expect(icon.size()).toBe(10)
  })

  it('turns by how far the pointer went around it, from wherever it was grabbed', () => {
    const extendData = { text: ICON }
    const { overlay, handles, drag } = setup(extendData)
    const press = { x: 130, y: 100 }
    drag(1, press, false, press)
    expect((overlay.extendData as { angle: number }).angle).toBe(0)
    drag(1, { x: 110, y: 110 }, false, press)
    drag(1, { x: 100, y: 130 }, false, press)
    expect(overlay.extendData).toEqual({ text: ICON, angle: Math.PI / 2 })
    expect(extendData).toEqual({ text: ICON })
    // The top right corner is at the bottom right now.
    expect(handles()[5].x).toBeCloseTo(124)
    expect(handles()[5].y).toBeCloseTo(124)
    // A second grab goes on from there.
    const again = { x: 100, y: 130 }
    drag(1, { x: 70, y: 100 }, false, again)
    expect(Math.abs((overlay.extendData as { angle: number }).angle)).toBeCloseTo(Math.PI)
  })

  it('turns in 15 degree steps with Shift', () => {
    const { overlay, drag } = setup()
    drag(1, { x: 100 + Math.cos(0.5) * 60, y: 100 + Math.sin(0.5) * 60 }, true, { x: 160, y: 100 })
    expect((overlay.extendData as { angle: number }).angle).toBeCloseTo(Math.PI / 6)
  })

  it('keeps an icon stored as a plain string when it is turned', () => {
    const { overlay, drag } = setup('🚀')
    drag(0, { x: 100, y: 160 }, false, { x: 160, y: 100 })
    expect(overlay.extendData).toEqual({ text: '🚀', angle: Math.PI / 2 })
  })

  it('shows a rotate arrow outside the corners and resize arrows on them, following the turned box', () => {
    const { template, overlay } = setup()
    const cursors = (): Array<string | undefined> => [0, 1, 2, 3, 4, 5, 6, 7, 8].map(index => template.handleCursor!({ overlay, coordinates, index }))
    expect(cursors()[0]).toBeUndefined()
    expect(cursors().slice(5)).toEqual(['nwse-resize', 'nesw-resize', 'nwse-resize', 'nesw-resize'])
    const zones = cursors().slice(1, 5)
    expect(new Set(zones).size).toBe(4)
    zones.forEach(c => { expect(c).toMatch(/^url\("data:image\/svg\+xml,.*"\) 12 12, grab$/) })
    overlay.extendData = { text: ICON, angle: Math.PI / 4 }
    expect(cursors().slice(5, 7)).toEqual(['ns-resize', 'ew-resize'])
  })
})
