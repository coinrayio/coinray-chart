import { describe, it, expect } from 'vitest'
import ChartImp from '../Chart'

interface StubPane {
  id: string
  height: number
}

const X_AXIS_HEIGHT = 26

function stub (p: StubPane): unknown {
  return {
    getId: () => p.id,
    getOptions: () => ({ state: 'normal', minHeight: 30, order: 0 }),
    getBounding: () => ({ height: p.height }),
    setBounding: (b: { height?: number }) => { if (b.height !== undefined) p.height = b.height },
    getVisible: () => true,
    syncSecondaryYAxis: () => false,
    getAxisComponent: () => ({ getAutoSize: () => X_AXIS_HEIGHT })
  }
}

const settle = async (): Promise<void> => { await new Promise(resolve => setTimeout(resolve, 0)) }

/**
 * A host that hides the chart (`display: none` on an inactive tab) makes its
 * container 0px high, and the resize that follows used to squeeze every
 * indicator pane to 0. Their heights are only stored on the panes, so showing
 * the chart again gave the price pane the whole chart (chat 47040).
 */
describe('resizing a chart whose container is hidden', () => {
  function setup (): { candle: StubPane, rsi: StubPane, macd: StubPane, resizeTo: (height: number) => Promise<void> } {
    const candle = { id: 'candle_pane', height: 600 }
    const rsi = { id: 'rsi', height: 100 }
    const macd = { id: 'macd', height: 74 }
    const xAxis = { id: 'x_axis_pane', height: X_AXIS_HEIGHT }
    const container = { clientWidth: 900, clientHeight: 800 }
    const chart = Object.create(ChartImp.prototype) as ChartImp
    const candlePane = stub(candle)
    const xAxisPane = stub(xAxis)
    Object.assign(chart, {
      _chartContainer: container,
      _chartBounding: { width: 900, height: 800 },
      _candlePane: candlePane,
      _xAxisPane: xAxisPane,
      _drawPanes: [candlePane, stub(rsi), stub(macd), xAxisPane],
      _separatorPanes: new Map(),
      _layoutPending: false,
      _layoutOptions: {},
      getStyles: () => ({ separator: { size: 1 } })
    })
    // Only the height pass: the rest of a layout needs a canvas.
    chart.layout = () => { ChartImp.prototype.layout.call(chart, { measureHeight: true }) }
    const resizeTo = async (height: number): Promise<void> => {
      container.clientHeight = height
      chart.resize()
      await settle()
    }
    return { candle, rsi, macd, resizeTo }
  }

  it('gives every pane its height back when it is shown again', async () => {
    const { candle, rsi, macd, resizeTo } = setup()
    await resizeTo(0)
    await resizeTo(800)
    expect([candle.height, rsi.height, macd.height]).toEqual([600, 100, 74])
  })

  it('still fits the panes to a new height', async () => {
    const { candle, rsi, macd, resizeTo } = setup()
    await resizeTo(0)
    await resizeTo(500)
    expect([candle.height, rsi.height, macd.height]).toEqual([300, 100, 74])
  })
})
