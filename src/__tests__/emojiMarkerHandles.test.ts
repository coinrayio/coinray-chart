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
  const drag = (index: number, coordinate: Coordinate, shiftKey = false): void => {
    template.moveExtraHandle!({ overlay, index, coordinate, coordinates, shiftKey, toPoint, toCoordinate: () => null, pressCoordinates: coordinates })
  }
  const size = (): unknown => template.getProperties!('o1').textFontSize
  return { template, overlay, handles, drag, size }
}

describe('icon handles', () => {
  it('puts four corners around the glyph and the rotate handle above it', () => {
    // Default size 40: half of it plus 4 of padding.
    expect(setup().handles()).toEqual([{ x: 76, y: 76 }, { x: 124, y: 76 }, { x: 124, y: 124 }, { x: 76, y: 124 }, { x: 100, y: 52 }])
  })

  it.each([0, 1, 2, 3])('corner %i sizes the icon and stays under the pointer, the point does not move', (index) => {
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
    icon.drag(2, center)
    expect(icon.size()).toBe(10)
  })

  it('turns the icon with the handle above it, keeping its text and the old object', () => {
    const extendData = { text: ICON }
    const { overlay, handles, drag } = setup(extendData)
    drag(4, { x: 160, y: 100 })
    expect(overlay.extendData).toEqual({ text: ICON, angle: Math.PI / 2 })
    expect(extendData).toEqual({ text: ICON })
    const handle = handles()[4]
    expect(handle.x).toBeCloseTo(148)
    expect(handle.y).toBeCloseTo(100)
  })

  it('turns in 15 degree steps with Shift', () => {
    const { overlay, drag } = setup()
    drag(4, { x: 100 + Math.sin(0.5) * 60, y: 100 - Math.cos(0.5) * 60 }, true)
    expect((overlay.extendData as { angle: number }).angle).toBeCloseTo(Math.PI / 6)
  })

  it('keeps an icon stored as a plain string when it is turned', () => {
    const { overlay, drag } = setup('🚀')
    drag(4, { x: 160, y: 100 })
    expect(overlay.extendData).toEqual({ text: '🚀', angle: Math.PI / 2 })
  })

  it('shows resize arrows that follow the turned box', () => {
    const { template, overlay } = setup()
    const cursors = (): Array<string | undefined> => [0, 1, 2, 3, 4, 5].map(index => template.handleCursor!({ overlay, coordinates, index }))
    expect(cursors()).toEqual([undefined, 'nwse-resize', 'nesw-resize', 'nwse-resize', 'nesw-resize', 'grab'])
    overlay.extendData = { text: ICON, angle: Math.PI / 4 }
    expect(cursors().slice(1, 3)).toEqual(['ns-resize', 'ew-resize'])
  })
})
