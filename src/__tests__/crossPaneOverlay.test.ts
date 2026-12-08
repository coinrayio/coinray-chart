/**
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at

 * http://www.apache.org/licenses/LICENSE-2.0

 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Overlays that span panes (`spansPanes`): TradingView's vertical line, drawn
 * on the price pane, runs through every indicator pane below it, and can be
 * picked, dragged and deleted from any of them.
 */

import { describe, it, expect } from 'vitest'
import StoreImp from '../Store'
import OverlayView from '../view/OverlayView'
import OverlayYAxisView from '../view/OverlayYAxisView'
import { registerOverlay, getOverlayClass } from '../extension/overlay/index'
import type { KLineData } from '../common/Data'
import type { DataLoader } from '../common/DataLoader'
import type { SymbolInfo } from '../common/SymbolInfo'
import type Chart from '../Chart'
import type OverlayImp from '../component/Overlay'

registerOverlay({ name: 'test-span', totalStep: 2, spansPanes: () => true, createPointFigures: () => [] })
registerOverlay({ name: 'test-own-pane', totalStep: 2, createPointFigures: () => [] })

const HOUR_MS = 3_600_000
const BASE = Date.UTC(2026, 3, 2)

interface Setup {
  store: StoreImp
  updates: Array<string | undefined>
  viewFor: (paneId: string, View?: typeof OverlayView) => OverlayView
}

function setup (): Setup {
  const updates: Array<string | undefined> = []
  const chartStub = { layout: () => {}, updatePane: (_level: unknown, paneId?: string) => { updates.push(paneId) } }
  const store = new StoreImp(chartStub as unknown as Chart)
  store.setSymbol({ ticker: 'AAA', pricePrecision: 2, volumePrecision: 0 } as SymbolInfo)
  store.setPeriod({ type: 'hour', span: 1 })
  const data: KLineData[] = []
  for (let i = 0; i < 10; i++) {
    data.push({ timestamp: BASE + i * HOUR_MS, open: 100, high: 101, low: 99, close: 100, volume: 1 })
  }
  const loader: DataLoader = {
    getBars: p => { if (p.type === 'init') p.callback(data, { backward: false, forward: false }) },
    subscribeBar: () => {},
    unsubscribeBar: () => {},
    getRange: p => { p.callback([]) }
  }
  store.setDataLoader(loader)
  // A different y scale per pane: a value read off the wrong pane is wrong.
  const xAxis = { convertFromPixel: (v: number) => v, convertToPixel: (v: number) => v }
  const yAxisOf = (paneId: string): { convertFromPixel: (v: number) => number, convertToPixel: (v: number) => number } =>
    paneId === 'candle_pane'
      ? { convertFromPixel: (v: number) => 1000 - v, convertToPixel: (v: number) => 1000 - v }
      : { convertFromPixel: (v: number) => v / 10, convertToPixel: (v: number) => v * 10 }
  const chart = {
    getChartStore: () => store,
    getStyles: () => ({ overlay: {} }),
    getXAxisPane: () => ({ getAxisComponent: () => xAxis }),
    updatePane: () => {}
  }
  const viewFor = (paneId: string, View: typeof OverlayView = OverlayView): OverlayView => {
    const pane = { getId: () => paneId, getChart: () => chart, getAxisComponent: () => yAxisOf(paneId) }
    const widget = { getPane: () => pane, setForceCursor: () => {}, getBounding: () => ({ width: 100, height: 80, left: 0, top: 0 }) }
    return new View(widget as never)
  }
  return { store, updates, viewFor }
}

// `getCompleteOverlays` is the list a pane both paints and hit-tests.
const listed = (view: OverlayView): string[] =>
  (view as unknown as { getCompleteOverlays: () => OverlayImp[] }).getCompleteOverlays().map(o => o.name)

const point = { timestamp: BASE + 3 * HOUR_MS, value: 123 }

describe('overlays that span panes', () => {
  it('an indicator pane paints and hit-tests a price-pane overlay that spans panes', () => {
    const { store, viewFor } = setup()
    store.addOverlays([
      { name: 'test-span', paneId: 'candle_pane', points: [point] },
      { name: 'test-own-pane', paneId: 'candle_pane', points: [point] }
    ], [true, true])
    expect(listed(viewFor('RSI'))).toEqual(['test-span'])
    // Its own pane lists it once, with the pane-only one.
    expect(listed(viewFor('candle_pane')).sort()).toEqual(['test-own-pane', 'test-span'])
  })

  it('the pane\'s own overlays come after the foreign ones, so they stay on top', () => {
    const { store, viewFor } = setup()
    store.addOverlays([
      { name: 'test-span', paneId: 'candle_pane', points: [point] },
      { name: 'test-own-pane', paneId: 'RSI', points: [point] }
    ], [true, true])
    expect(listed(viewFor('RSI'))).toEqual(['test-span', 'test-own-pane'])
  })

  it('a y-axis view keeps to its own pane: a foreign overlay has no price there', () => {
    const { store, viewFor } = setup()
    store.addOverlays([{ name: 'test-span', paneId: 'candle_pane', points: [point] }], [true])
    expect(listed(viewFor('RSI', OverlayYAxisView as unknown as typeof OverlayView))).toEqual([])
  })

  it('a point taken in a foreign pane keeps the overlay\'s own value: that pane\'s scale means nothing to it', () => {
    const { store, viewFor } = setup()
    store.addOverlays([{ name: 'test-span', paneId: 'candle_pane', points: [point] }], [true])
    const overlay = store.getOverlaysByPaneId('candle_pane')[0]
    const toPoint = (paneId: string): { value?: number, dataIndex?: number } =>
      (viewFor(paneId) as unknown as { _coordinateToPoint: (o: OverlayImp, e: { x: number, y: number }) => { value?: number, dataIndex?: number } })
        ._coordinateToPoint(overlay, { x: 5, y: 40 })
    expect(toPoint('RSI')).toMatchObject({ value: 123, dataIndex: 5 })
    // In its own pane the cursor's price is read as always.
    expect(toPoint('candle_pane').value).toBe(960)
  })

  it('a change to a spanning overlay repaints every pane, not only its own', () => {
    const { store, updates } = setup()
    const [id] = store.addOverlays([{ name: 'test-span', paneId: 'candle_pane', points: [point] }], [true])
    updates.length = 0
    store.overrideOverlay({ id: id!, points: [{ ...point, timestamp: BASE + 4 * HOUR_MS }] })
    // `undefined` is updatePane's "all panes".
    expect(updates).toContain(undefined)
  })
})

describe('switching Extend off', () => {
  it('repaints every pane, so the line comes off the panes it ran through', () => {
    const { store, updates } = setup()
    const [id] = store.addOverlays([{ name: 'verticalStraightLine', paneId: 'candle_pane', points: [point] }], [true])
    updates.length = 0
    store.overrideOverlay({ id: id!, extendData: { extendLine: false } })
    expect(updates).toContain(undefined)
    // And from then on it is the price pane's alone.
    updates.length = 0
    store.overrideOverlay({ id: id!, points: [{ ...point, timestamp: BASE + 4 * HOUR_MS }] })
    expect(updates).not.toContain(undefined)
  })
})

describe('vertical line', () => {
  const create = (extendData?: Record<string, unknown>): OverlayImp => {
    const Clazz = getOverlayClass('verticalStraightLine')!
    const overlay = new Clazz() as unknown as OverlayImp
    overlay.override({ id: 'v1', paneId: 'candle_pane', points: [point], ...(extendData !== undefined ? { extendData } : {}) })
    return overlay
  }

  it('runs through every pane by default, as TradingView\'s does, saved lines included', () => {
    expect(create().spansPanes?.(create())).toBe(true)
  })

  it('stays in its own pane with Extend switched off', () => {
    const line = create({ extendLine: false })
    expect(line.spansPanes?.(line)).toBe(false)
  })

  it('draws only the line in a foreign pane: its text stays on the pane it belongs to', () => {
    const line = create()
    const figures = (pane: string): string[] => {
      const out = line.createPointFigures?.({
        chart: {} as never, overlay: line, coordinates: [{ x: 10, y: 5 }],
        bounding: { width: 100, height: 80, left: 0, top: 0, right: 0, bottom: 0 } as never,
        xAxis: null, yAxis: null, paneId: pane
      }) ?? []
      return (Array.isArray(out) ? out : [out]).map(f => f.type)
    }
    expect(figures('candle_pane')).toContain('editableText')
    expect(figures('RSI')).toEqual(['line'])
  })
})

describe('vertical ray and vertical segment', () => {
  it('stay in their own pane, as in TradingView', () => {
    for (const name of ['verticalRayLine', 'verticalSegment']) {
      const Clazz = getOverlayClass(name)!
      const overlay = new Clazz()
      expect(overlay.spansPanes?.(overlay) ?? false).toBe(false)
    }
  })
})
