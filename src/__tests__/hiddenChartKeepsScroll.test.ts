import { describe, it, expect, vi } from 'vitest'
import StoreImp from '../Store'
import type Chart from '../Chart'
import type { KLineData } from '../common/Data'
import type { DataLoader } from '../common/DataLoader'
import type { SymbolInfo } from '../common/SymbolInfo'

const HOUR_MS = 3_600_000
const WIDTH = 1100
// What the layout passes for a container 0px wide: 0 less the price axis.
const HIDDEN = -78

const bar = (i: number): KLineData => ({ timestamp: i * HOUR_MS, open: 100, high: 101, low: 99, close: 100, volume: 1 })

function setup (initialWidth = WIDTH): { store: StoreImp, push: (data: KLineData) => void } {
  const chart = { layout: () => {}, updatePane: () => {} } as unknown as Chart
  const store = new StoreImp(chart)
  store.setSymbol({ ticker: 'AAA', pricePrecision: 2, volumePrecision: 0 } as SymbolInfo)
  store.setPeriod({ type: 'hour', span: 1 })
  let push: (data: KLineData) => void = () => {}
  const loader: DataLoader = {
    getBars: (params) => {
      if (params.type === 'init') params.callback(Array.from({ length: 500 }, (_, i) => bar(i)), { backward: false, forward: false })
    },
    subscribeBar: (params) => { push = params.callback },
    unsubscribeBar: () => {},
    getRange: (params) => { params.callback([]) }
  }
  store.setTotalBarSpace(initialWidth)
  store.setDataLoader(loader)
  return { store, push: (data) => { push(data) } }
}

/**
 * Hiding the chart (`display: none` on an inactive tab) left the time scale a
 * negative width, and fitting the scroll position to that pushed the newest
 * candles past the right edge for good (chat 47040).
 */
describe('scroll position of a chart whose container is hidden', () => {
  function hideAndShow (store: StoreImp): void {
    store.setTotalBarSpace(HIDDEN)
    store.setTotalBarSpace(WIDTH)
  }

  it('stays at the latest bar with its right offset', () => {
    const { store } = setup()
    store.setOffsetRightDistance(80, true)
    const range = store.getVisibleRange()
    hideAndShow(store)
    expect(store.getOffsetRightDistance()).toBeCloseTo(80, 6)
    expect(store.getVisibleRange()).toEqual(range)
  })

  it('stays where the user scrolled and zoomed to', () => {
    const { store } = setup()
    store.setBarSpace(14)
    store.setLastBarRightSideDiffBarCount(-200)
    // A width change, so the visible range is worked out for that position.
    store.setTotalBarSpace(WIDTH - 1)
    store.setTotalBarSpace(WIDTH)
    const range = store.getVisibleRange()
    hideAndShow(store)
    expect(store.getLastBarRightSideDiffBarCount()).toBe(-200)
    expect(store.getBarSpace().bar).toBe(14)
    expect(store.getVisibleRange()).toEqual(range)
  })

  it('reports no visible range change', () => {
    const { store } = setup()
    const changed = vi.fn()
    store.subscribeAction('onVisibleRangeChange', changed)
    hideAndShow(store)
    expect(changed).not.toHaveBeenCalled()
  })

  it('follows candles that arrive while hidden, unless scrolled back', () => {
    const { store, push } = setup()
    store.setOffsetRightDistance(80, true)
    store.setTotalBarSpace(HIDDEN)
    push(bar(500))
    push(bar(501))
    store.setTotalBarSpace(WIDTH)
    expect(store.getDataList()).toHaveLength(502)
    expect(store.getOffsetRightDistance()).toBeCloseTo(80, 6)
    expect(store.getVisibleRange().to).toBe(502)

    store.setLastBarRightSideDiffBarCount(-200)
    store.setTotalBarSpace(HIDDEN)
    push(bar(502))
    store.setTotalBarSpace(WIDTH)
    expect(store.getLastBarRightSideDiffBarCount()).toBe(-201)
  })

  it('opens at its right offset when it loaded while hidden', () => {
    const { store } = setup(HIDDEN)
    store.setTotalBarSpace(WIDTH)
    expect(store.getOffsetRightDistance()).toBeCloseTo(store.getInitialOffsetRightDistance(), 6)
  })

  it('still fits the scroll position to a real, narrower width', () => {
    const { store } = setup()
    store.setOffsetRightDistance(600, true)
    store.setTotalBarSpace(300)
    expect(store.getOffsetRightDistance()).toBeLessThan(300)
    expect(store.getVisibleRange().to).toBe(500)
  })
})
