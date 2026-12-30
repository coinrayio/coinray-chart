import { describe, it, expect } from 'vitest'
import StoreImp from '../Store'
import Event from '../Event'
import OverlayView from '../view/OverlayView'
import type { KLineData } from '../common/Data'
import type { DataLoader } from '../common/DataLoader'
import type { MouseTouchEvent } from '../common/EventHandler'
import type { OverlayCreate } from '../component/Overlay'
import type { SymbolInfo } from '../common/SymbolInfo'
import type Chart from '../Chart'
import type OverlayImp from '../component/Overlay'

// ALT-241: a tool picked with a finger and drawn with a mouse (what a pen on a
// Windows laptop is to the browser), and a bars pattern over a range without candles.

const DAY = 86_400_000
const BASE = Date.UTC(2026, 3, 2)
const BARS = 20
const WIDTH = 400

;(globalThis as { window?: unknown }).window ??= {}
;(window as { matchMedia?: unknown }).matchMedia ??= () => ({ matches: false })
;(window as { navigator?: unknown }).navigator ??= { userAgent: '' }

type Pointer = 'touch' | 'pen' | 'mouse'
interface Guide { id: string, placed: number, total: number | null, moved: boolean }

interface Rig {
  store: StoreImp
  event: Event
  container: EventTarget
  /** The last `onTouchDrawingChange`; undefined before the first. */
  guide: () => Guide | null | undefined
  /** Press somewhere on the page with `pointer`, then start the tool. */
  pick: (pointer: Pointer, overlay: OverlayCreate) => string
  press: (pointer: Pointer) => void
  click: (x: number, y: number) => void
  tapAt: (x: number, y: number) => void
  x: (index: number) => number
}

function setup (bars = BARS): Rig {
  let event: Event | null = null
  const axis = { convertFromPixel: (v: number) => v, convertToPixel: (v: number) => v }
  const bounding = { left: 0, top: 0, width: WIDTH, height: 300 }
  const container = new EventTarget()
  const doc = new EventTarget()
  Object.assign(container, { ownerDocument: doc })
  const chart = {
    layout: () => {},
    updatePane: () => {},
    getContainer: () => container,
    getStyles: () => store.getStyles(),
    getXAxisPane: () => ({ getAxisComponent: () => ({ convertFromPixel: (px: number) => store.coordinateToDataIndex(px), convertToPixel: (i: number) => store.dataIndexToCoordinate(i) }) }),
    getSeparatorPanes: () => new Map(),
    getDrawPanes: () => [pane],
    getDrawPaneById: () => pane,
    getChartStore: () => store,
    getDataList: () => store.getDataList(),
    getSize: () => bounding,
    convertToPixel: ({ value }: { value: number }) => ({ y: value }),
    convertFromPixel: ([{ y }]: Array<{ y: number }>) => [{ value: y }],
    progressOverlayRemoved: () => { event?.progressOverlayRemoved() },
    createOverlay: (create: OverlayCreate) => {
      const [id] = store.addOverlays([create], [false])
      event?.overlayCreated()
      return id
    },
    removeOverlay: (filter: { id: string }) => store.removeOverlay(filter)
  }
  const store: StoreImp = new StoreImp(chart as unknown as Chart)
  store.setSymbol({ ticker: 'AAA', pricePrecision: 2, volumePrecision: 0 } as SymbolInfo)
  store.setPeriod({ type: 'day', span: 1 })
  const data: KLineData[] = Array.from({ length: bars }, (_, i) => ({ timestamp: BASE + i * DAY, open: 100, high: 110, low: 90, close: 105, volume: 1 }))
  const loader: DataLoader = {
    getBars: p => { if (p.type === 'init') p.callback(data, { backward: false, forward: false }) },
    subscribeBar: () => {},
    unsubscribeBar: () => {},
    getRange: p => { p.callback([]) }
  }
  store.setTotalBarSpace(WIDTH)
  store.setDataLoader(loader)
  store.setOffsetRightDistance(200, true)
  const widget = {
    getName: () => 'main',
    getPane: () => pane,
    getBounding: () => bounding,
    setForceCursor: () => {},
    getForceCursor: () => null,
    setCursor: () => {},
    setPinnedCrosshair: () => {},
    getPinnedCrosshair: () => null,
    dispatchEvent: (name: never, e: MouseTouchEvent) => view.dispatchEvent(name, e)
  }
  const pane = { getId: () => 'candle_pane', getChart: () => chart, getAxisComponent: () => axis, getBounding: () => bounding, getMainWidget: () => widget, getYAxisWidget: () => null }
  const view = new OverlayView(widget as never)
  event = new Event(container as unknown as HTMLElement, chart as unknown as Chart)
  const ev = event

  let guide: Guide | null | undefined
  store.subscribeAction('onTouchDrawingChange', (s) => { guide = s as Guide | null })
  const at = (x: number, y: number, isTouch = false): MouseTouchEvent => ({ x, y, pageX: x, pageY: y, isTouch })
  const press = (pointerType: Pointer): void => {
    for (const target of [doc, container]) target.dispatchEvent(Object.assign(new globalThis.Event('pointerdown'), { pointerType }))
  }
  return {
    store,
    event,
    container,
    guide: () => guide,
    press,
    pick: (pointer, overlay) => { press(pointer); return chart.createOverlay(overlay) as string },
    click: (x, y) => {
      press('mouse')
      ev.mouseDownEvent(at(x, y))
      ev.mouseUpEvent(at(x, y))
      ev.mouseClickEvent(at(x, y))
    },
    // Drags the crosshair to the spot, then taps, as the step guide asks.
    tapAt: (x, y) => {
      press('touch')
      ev.touchStartEvent(at(x, y, true))
      const point = (ev as unknown as { _touchDrawPoint: { x: number, y: number } | null })._touchDrawPoint ?? { x, y }
      ev.touchMoveEvent(at(x + (x - point.x), y + (y - point.y), true))
      ev.touchEndEvent(at(x, y, true))
      ev.touchStartEvent(at(x, y, true))
      ev.touchEndEvent(at(x, y, true))
      ev.tapEvent(at(x, y, true))
    },
    x: (i) => store.dataIndexToCoordinate(i)
  }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 5) }) }
const overlays = (store: StoreImp): OverlayImp[] => store.getOverlaysByFilter({})

describe('the touch step guide', () => {
  it('walks a drawing placed by touch and goes when it is done', () => {
    const { pick, tapAt, guide, x, store } = setup()
    const id = pick('touch', { name: 'measure' })
    expect(guide()).toEqual({ id, placed: 0, total: 2, moved: false })
    tapAt(x(3), 50)
    expect(guide()).toEqual({ id, placed: 1, total: 2, moved: false })
    tapAt(x(8), 90)
    expect(store.isOverlayDrawing()).toBe(false)
    expect(guide()).toBeNull()
  })

  it.each(['measure', 'barsPattern'])('goes when the mouse takes over a %s picked by touch', (name) => {
    const { pick, click, guide, x, store } = setup()
    pick('touch', { name })
    expect(guide()).not.toBeNull()
    click(x(3), 50)
    expect(guide()).toBeNull()
    click(x(8), 90)
    expect(store.isOverlayDrawing()).toBe(false)
    expect(guide()).toBeNull()
  })

  it('comes back where the drawing stands when touch takes over from the mouse', () => {
    const { pick, click, tapAt, guide, x, event } = setup()
    const id = pick('touch', { name: 'measure' })
    click(x(3), 50)
    event.touchStartEvent({ x: x(8), y: 90, pageX: 0, pageY: 0, isTouch: true })
    expect(guide()).toEqual({ id, placed: 1, total: 2, moved: false })
    event.touchEndEvent({ x: x(8), y: 90, pageX: 0, pageY: 0, isTouch: true })
    tapAt(x(8), 90)
    expect(guide()).toBeNull()
  })

  it('goes when a tool picked with the mouse replaces the one picked by touch', () => {
    const { pick, guide, store } = setup()
    const first = pick('touch', { name: 'measure' })
    const second = pick('mouse', { name: 'barsPattern' })
    expect(guide()).toBeNull()
    expect(store.getProgressOverlayInfo()?.overlay.id).toBe(second)
    expect(first).not.toBe(second)
  })

  it('stays when the app adds a finished overlay meanwhile', () => {
    const { pick, press, guide, x, tapAt } = setup()
    const id = pick('touch', { name: 'measure' })
    tapAt(x(3), 50)
    press('mouse')
    pick('mouse', { name: 'measure', points: [{ timestamp: BASE, value: 1 }, { timestamp: BASE + DAY, value: 2 }] })
    expect(guide()).toMatchObject({ id, placed: 1 })
  })

  it('goes when the drawing is cancelled', () => {
    const { pick, guide, store } = setup()
    const id = pick('touch', { name: 'measure' })
    store.removeOverlay({ id })
    expect(guide()).toBeNull()
  })
})

describe('a bars pattern over a range without candles', () => {
  const EMPTY = [BARS + 3, BARS + 7]

  it('copies a range that has candles', () => {
    const { pick, click, x, store } = setup()
    let ended = 0
    pick('mouse', { name: 'barsPattern', onDrawEnd: () => { ended++ } })
    click(x(3), 50)
    click(x(7), 60)
    expect(ended).toBe(1)
    expect((overlays(store)[0].extendData as { pattern: unknown[] }).pattern).toHaveLength(5)
  })

  it('is not finished: the tool goes back to its first point', () => {
    const { pick, click, x, store } = setup()
    let ended = 0
    const id = pick('mouse', { name: 'barsPattern', onDrawEnd: () => { ended++ } })
    click(x(EMPTY[0]), 50)
    click(x(EMPTY[1]), 60)
    expect(ended).toBe(0)
    const overlay = store.getProgressOverlayInfo()?.overlay
    expect(overlay?.id).toBe(id)
    expect(overlay?.isStart()).toBe(true)
    expect(overlay?.points).toEqual([])
    expect(store.getOverlaysByPaneId('candle_pane')).toEqual([])
    // Still armed: a range with candles finishes it.
    click(x(3), 50)
    click(x(7), 60)
    expect(ended).toBe(1)
    expect(store.isOverlayDrawing()).toBe(false)
  })

  it('is not finished by a double-click either', () => {
    const { pick, click, x, store, event } = setup()
    let ended = 0
    pick('mouse', { name: 'barsPattern', onDrawEnd: () => { ended++ } })
    click(x(EMPTY[0]), 50)
    click(x(EMPTY[0]), 50)
    event.mouseDoubleClickEvent({ x: x(EMPTY[0]), y: 50, pageX: 0, pageY: 0 })
    expect(ended).toBe(0)
    expect(store.getProgressOverlayInfo()?.overlay.isStart()).toBe(true)
    expect(store.getOverlaysByPaneId('candle_pane')).toEqual([])
  })

  it('does not take a drag on the refused press for its first point', () => {
    const { pick, click, x, store, event } = setup()
    pick('mouse', { name: 'barsPattern' })
    click(x(EMPTY[0]), 50)
    const at = (px: number): MouseTouchEvent => ({ x: px, y: 60, pageX: px, pageY: 60 })
    event.mouseDownEvent(at(x(EMPTY[1])))
    event.pressedMouseMoveEvent(at(x(5)))
    event.mouseUpEvent(at(x(5)))
    expect(store.getProgressOverlayInfo()?.overlay.isStart()).toBe(true)
  })

  it('sends the touch guide back to its first step', () => {
    const { pick, tapAt, x, guide } = setup()
    const id = pick('touch', { name: 'barsPattern' })
    tapAt(x(EMPTY[0]), 50)
    expect(guide()).toMatchObject({ id, placed: 1 })
    tapAt(x(EMPTY[1]), 60)
    expect(guide()).toEqual({ id, placed: 0, total: 2, moved: false })
  })

  it('shades the range while picking, and paints nothing once saved without candles', () => {
    const figures = (overlay: OverlayImp): unknown => overlay.createPointFigures?.({
      chart: {} as Chart,
      overlay,
      coordinates: [{ x: 10, y: 5 }, { x: 60, y: 9 }],
      bounding: { left: 0, right: 0, top: 0, bottom: 0, width: WIDTH, height: 300 },
      xAxis: null,
      yAxis: {} as never
    })
    // Before its candles load, as on a restore.
    const { store, pick } = setup(0)
    const id = pick('mouse', { name: 'barsPattern', extendData: null, points: [{ timestamp: BASE, value: 1 }, { timestamp: BASE + DAY, value: 2 }] })
    expect(figures(store.getOverlaysByFilter({ id })[0])).toEqual([])
    const picking = pick('mouse', { name: 'barsPattern' })
    expect(figures(store.getOverlaysByFilter({ id: picking })[0])).toMatchObject([{ key: 'range' }])
  })
})

describe('the quick measure', () => {
  it.each<Pointer>(['touch', 'pen', 'mouse'])('goes on the next %s press', async (pointer) => {
    const { event, store, x, press } = setup()
    const at = (px: number, py: number): MouseTouchEvent => ({ x: px, y: py, pageX: px, pageY: py, shiftKey: true })
    press('mouse')
    event.mouseDownEvent(at(x(3), 50))
    event.mouseUpEvent(at(x(3), 50))
    event.mouseDownEvent(at(x(8), 90))
    event.mouseUpEvent(at(x(8), 90))
    await tick()
    expect(overlays(store).map((o) => o.name)).toEqual(['measure'])
    press(pointer)
    expect(overlays(store)).toHaveLength(0)
  })
})

// TradingView redraws the moment Shift or Ctrl goes down or up. Here the line
// waited for the next mouse move, so holding the key looked like it did nothing.
describe('a modifier pressed or released with the mouse at rest', () => {
  const key = (doc: EventTarget, type: 'keydown' | 'keyup', mods: { shiftKey?: boolean, ctrlKey?: boolean }, k: string): void => {
    doc.dispatchEvent(Object.assign(new globalThis.Event(type), { key: k, shiftKey: false, ctrlKey: false, metaKey: false, ...mods }))
  }
  const doc = (container: EventTarget): EventTarget => (container as unknown as { ownerDocument: EventTarget }).ownerDocument

  it('Shift snaps the point being placed straight away, and letting go frees it', () => {
    const { pick, click, event, container, x, store } = setup()
    const id = pick('mouse', { name: 'segment' })
    click(x(3), 50)
    event.mouseMoveEvent({ x: x(8), y: 60, pageX: x(8), pageY: 60 })
    const second = (): number => store.getOverlaysByFilter({ id })[0].points[1].value as number
    expect(second()).toBeCloseTo(60)
    key(doc(container), 'keydown', { shiftKey: true }, 'Shift')
    expect(second()).toBeCloseTo(50)
    key(doc(container), 'keyup', {}, 'Shift')
    expect(second()).toBeCloseTo(60)
  })

  it('leaves the chart alone when nothing is being drawn or dragged', () => {
    const { event, container, store } = setup()
    event.mouseMoveEvent({ x: 100, y: 60, pageX: 100, pageY: 60 })
    expect(() => { key(doc(container), 'keydown', { shiftKey: true }, 'Shift') }).not.toThrow()
    expect(store.getOverlaysByFilter({})).toHaveLength(0)
  })
})

describe('selecting a drawing the mouse just finished', () => {
  it.each([['emojiMarker', 1], ['segment', 2]])('selects a new %s, so the arrow keys move it', (name, clicks) => {
    const { pick, click, x, store } = setup()
    const selected: string[] = []
    const id = pick('mouse', { name, onSelected: ({ overlay }) => { selected.push(overlay.id) } })
    for (let i = 0; i < clicks; i++) click(x(3 + i * 4), 50 + i * 10)
    expect(selected).toEqual([id])
    expect(store.getSelectedOverlayIds()).toEqual([id])
    expect(store.getClickOverlayInfo().overlay?.id).toBe(id)
  })

  it('leaves the selection alone after a measure', () => {
    const { pick, click, x, store } = setup()
    const id = pick('mouse', { name: 'segment' })
    click(x(3), 50)
    click(x(7), 60)
    pick('mouse', { name: 'measure' })
    click(x(9), 50)
    click(x(12), 60)
    expect(store.getSelectedOverlayIds()).toEqual([id])
  })

  it('does not select a drawing its onDrawEnd removed', () => {
    const { pick, click, x, store } = setup()
    pick('mouse', { name: 'emojiMarker', onDrawEnd: ({ overlay }) => { store.removeOverlay({ id: overlay.id }) } })
    click(x(3), 50)
    expect(store.getSelectedOverlayIds()).toEqual([])
    expect(store.getClickOverlayInfo().overlay).toBeNull()
  })
})
