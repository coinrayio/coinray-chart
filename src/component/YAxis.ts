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

import type Bounding from '../common/Bounding'
import type Nullable from '../common/Nullable'
import { isFunction, isNumber, isString, isValid, merge } from '../common/utils/typeChecks'
import { index10, getPrecision, nice, round } from '../common/utils/number'
import { calcTextWidth } from '../common/utils/canvas'
import { candleTypeUsesHighLow } from '../common/Styles'
import { formatPrecision, foldZeroCount } from '../common/utils/format'
import { SymbolDefaultPrecisionConstants } from '../common/SymbolInfo'

import AxisImp, {
  type AxisTemplate, type Axis, type AxisRange,
  type AxisTick, type AxisValueToValueCallback,
  type AxisMinSpanCallback, type AxisCreateRangeCallback,
  type AxisPosition
} from './Axis'

import type DrawPane from '../pane/DrawPane'

import { PaneIdConstants } from '../pane/types'
import { getRebaseFactor, isBoundToAxis, isRebased } from './Indicator'
import type IndicatorImp from './Indicator'

export type YAxisTemplate = AxisTemplate

const TICK_COUNT = 8

export interface YAxis extends Axis, Required<YAxisTemplate> {
  getPriceToBarRatio: () => Nullable<number>
  isFromZero: () => boolean
  isInCandle: () => boolean
  /** The pane's secondary axis: auto-ranges over the indicators bound to it alone. */
  isSecondary: () => boolean
  convertToNicePixel: (value: number) => number
}

export type YAxisConstructor = new (parent: DrawPane) => YAxis

export default abstract class YAxisImp extends AxisImp implements YAxis {
  reverse = false
  inside = false
  scaleSeriesOnly = false
  /** Set by the pane on its secondary axis, right after construction. */
  secondary = false
  priceToBarRatio: Nullable<number> = null
  position: AxisPosition = 'right'
  gap = {
    top: 0.2,
    bottom: 0.1
  }

  // `priceToBarRatio: null` arrived before the first layout, so the range to
  // read the ratio from did not exist yet.
  private _lockPending = false

  createRange: AxisCreateRangeCallback = params => params.defaultRange
  minSpan: AxisMinSpanCallback = precision => index10(-precision)
  valueToRealValue: AxisValueToValueCallback = value => value
  realValueToDisplayValue: AxisValueToValueCallback = value => value
  displayValueToRealValue: AxisValueToValueCallback = value => value
  realValueToValue: AxisValueToValueCallback = value => value
  displayValueToText: ((value: number, precision: number) => string) = (value, precision) => formatPrecision(value, precision)

  constructor (parent: DrawPane, yAxis: YAxisTemplate) {
    super(parent)
    this.override(yAxis)
  }

  override (yAxis: YAxisTemplate): void {
    const {
      name,
      gap,
      priceToBarRatio,
      ...others
    } = yAxis
    if (!isString(this.name)) {
      this.name = name
    }
    merge(this.gap, gap)
    merge(this, others)
    if (priceToBarRatio !== undefined) {
      this._lockPriceToBar(priceToBarRatio)
    }
  }

  getPriceToBarRatio (): Nullable<number> {
    return this.priceToBarRatio
  }

  override setAutoCalcTickFlag (flag: boolean): void {
    if (flag) {
      this.priceToBarRatio = null
      this._lockPending = false
    }
    super.setAutoCalcTickFlag(flag)
  }

  override setRange (range: AxisRange): void {
    super.setRange(range)
    if (this.priceToBarRatio !== null || this._lockPending) {
      this._lockFromRange(range)
    }
  }

  override buildTicks (force: boolean): boolean {
    if (!this.getAutoCalcTickFlag()) {
      this._rebaseManualRange()
    }
    if (this.priceToBarRatio !== null || this._lockPending) {
      this._deriveLockedRange()
    }
    return super.buildTicks(force)
  }

  /**
   * A manual range (the price axis was dragged, or the ratio is locked) skips
   * `createRangeImp`, and with it the template's `createRange`. Run that over
   * the current value window so an axis whose real space depends on the view,
   * the percentage scale on the first visible close, follows the view (ALT-34).
   * The value window is kept, so the candles do not move; only the labels do.
   * For `normal` and `logarithm` this recomputes the same bounds.
   */
  private _rebaseManualRange (): void {
    const current = this.getRange()
    const { from, to } = current
    if (!(to > from)) {
      return
    }
    const parent = this.getParent()
    const range = to - from
    const rebased = this.createRange({
      chart: parent.getChart(),
      paneId: parent.getId(),
      defaultRange: { from, to, range, realFrom: from, realTo: to, realRange: range, displayFrom: from, displayTo: to, displayRange: range }
    })
    if (rebased.realFrom !== current.realFrom || rebased.realTo !== current.realTo) {
      this.assignRange(rebased)
    }
  }

  private _lockPriceToBar (ratio: Nullable<number>): void {
    if (isNumber(ratio) && ratio > 0 && Number.isFinite(ratio)) {
      this.priceToBarRatio = ratio
      this._lockPending = false
    } else {
      this._lockPending = true
    }
    super.setAutoCalcTickFlag(false)
    if (this._lockPending) {
      this._lockFromRange(this.getRange())
    }
  }

  // Ratio is in real space, the space the pixel mapping is linear in.
  /**
   * The pane's indicators plotted against this axis. A hidden one draws
   * nothing, so it has no say in the range, the precision or the width, as on
   * TradingView: hidden yearly pivots on a coin that fell 90% squashed the
   * candles of every market opened (chat #51280).
   */
  protected getBoundIndicators (): IndicatorImp[] {
    const parent = this.getParent()
    const secondary = this.secondary
    return parent.getChart().getChartStore().getIndicatorsByPaneId(parent.getId())
      .filter(indicator => isBoundToAxis(indicator, secondary) && indicator.visible)
  }

  private _lockFromRange (range: AxisRange): void {
    const height = this.getBounding().height
    const barSpace = this.getParent().getChart().getChartStore().getBarSpace().bar
    if (height > 0 && barSpace > 0 && range.realRange > 0) {
      this.priceToBarRatio = range.realRange / height * barSpace
      this._lockPending = false
    }
  }

  private _deriveLockedRange (): void {
    const height = this.getBounding().height
    const barSpace = this.getParent().getChart().getChartStore().getBarSpace().bar
    if (height <= 0 || barSpace <= 0) {
      return
    }
    const current = this.getRange()
    const base = current.realRange > 0 ? current : this.createRangeImp()
    if (this._lockPending) {
      this._lockFromRange(base)
    }
    if (this.priceToBarRatio === null) {
      return
    }
    const centre = (base.realFrom + base.realTo) / 2
    const half = this.priceToBarRatio / barSpace * height / 2
    const realFrom = centre - half
    const realTo = centre + half
    const from = this.realValueToValue(realFrom, { range: base })
    const to = this.realValueToValue(realTo, { range: base })
    const displayFrom = this.realValueToDisplayValue(realFrom, { range: base })
    const displayTo = this.realValueToDisplayValue(realTo, { range: base })
    this.assignRange({
      from,
      to,
      range: to - from,
      realFrom,
      realTo,
      realRange: realTo - realFrom,
      displayFrom,
      displayTo,
      displayRange: displayTo - displayFrom
    })
  }

  protected override createRangeImp (): AxisRange {
    const parent = this.getParent()
    const chart = parent.getChart()
    const chartStore = chart.getChartStore()
    const paneId = parent.getId()
    let min = Number.MAX_SAFE_INTEGER
    let max = Number.MIN_SAFE_INTEGER
    let shouldOhlc = false
    let specifyMin = Number.MAX_SAFE_INTEGER
    let specifyMax = Number.MIN_SAFE_INTEGER
    let indicatorPrecision = Number.MAX_SAFE_INTEGER
    const indicators = this.getBoundIndicators()
    // A rebased indicator is scaled to meet the candles at the left edge; the
    // range has to cover it where it is drawn, not where its own values are.
    const rebaseFactors = indicators.map(indicator =>
      isRebased(indicator, paneId) ? getRebaseFactor(chart, indicator) : 1)
    // Only the candle pane has a price series to scale to; elsewhere the flag is moot.
    const seriesOnly = this.scaleSeriesOnly && this.isInCandle()
    indicators.forEach(indicator => {
      shouldOhlc ||= indicator.shouldOhlc
      // Only an indicator that plots figures on this axis has a say in its
      // minimum span. One that draws on its own scale (the price pane's
      // Volume, precision 0) would otherwise pad a sub-1 price range by ±4.
      if (indicator.figures.length > 0) {
        indicatorPrecision = Math.min(indicatorPrecision, indicator.precision)
      }
      if (seriesOnly) {
        return
      }
      if (isNumber(indicator.minValue)) {
        specifyMin = Math.min(specifyMin, indicator.minValue)
      }
      if (isNumber(indicator.maxValue)) {
        specifyMax = Math.max(specifyMax, indicator.maxValue)
      }
    })

    let precision = 4
    const inCandle = this.isInCandle()
    if (inCandle) {
      const pricePrecision = chartStore.getSymbol()?.pricePrecision ?? SymbolDefaultPrecisionConstants.PRICE
      if (indicatorPrecision !== Number.MAX_SAFE_INTEGER) {
        precision = Math.min(indicatorPrecision, pricePrecision)
      } else {
        precision = pricePrecision
      }
    } else {
      if (indicatorPrecision !== Number.MAX_SAFE_INTEGER) {
        precision = indicatorPrecision
      }
    }
    const visibleRangeDataList = chartStore.getVisibleRangeDataList()
    const candleStyles = chart.getStyles().candle
    const candleType = candleStyles.type
    // Close-only series must not stretch the range to wicks they never draw.
    const usesHighLow = candleTypeUsesHighLow(candleType)
    const areaValueKey = candleType === 'area' ? candleStyles.area.value : 'close'
    const shouldCompareHighLow = (inCandle && usesHighLow) || (!inCandle && shouldOhlc)
    visibleRangeDataList.forEach((visibleData) => {
      const dataIndex = visibleData.dataIndex
      const data = visibleData.data.current
      if (isValid(data)) {
        if (shouldCompareHighLow) {
          min = Math.min(min, data.low)
          max = Math.max(max, data.high)
        }
        if (inCandle && !usesHighLow) {
          const value = data[areaValueKey]
          if (isNumber(value)) {
            min = Math.min(min, value)
            max = Math.max(max, value)
          }
        }
      }
      if (seriesOnly) {
        return
      }
      indicators.forEach(({ result, figures }, position) => {
        const data = result[dataIndex] ?? {}
        const factor = rebaseFactors[position]
        figures.forEach(figure => {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- ignore
          const value = data[figure.key]
          if (isNumber(value)) {
            const drawn = value * factor
            min = Math.min(min, drawn)
            max = Math.max(max, drawn)
            // A column grows from its base, so in its own pane the base is in
            // range, as TradingView has it: Volume starts at 0 rather than at
            // the quietest bar, and a constant series (Chop Zone's 1s) fills
            // the pane from 0 instead of collapsing to a line. Not on the
            // price pane, where reaching 0 would flatten the candles.
            if (!inCandle && figure.type === 'bar' && isNumber(figure.baseValue)) {
              min = Math.min(min, figure.baseValue)
              max = Math.max(max, figure.baseValue)
            }
          }
        })
      })
    })

    if (min !== Number.MAX_SAFE_INTEGER && max !== Number.MIN_SAFE_INTEGER) {
      min = Math.min(specifyMin, min)
      max = Math.max(specifyMax, max)
    } else {
      min = 0
      max = 10
    }
    const defaultDiff = max - min
    const defaultRange = {
      from: min,
      to: max,
      range: defaultDiff,
      realFrom: min,
      realTo: max,
      realRange: defaultDiff,
      displayFrom: min,
      displayTo: max,
      displayRange: defaultDiff
    }

    const range = this.createRange({
      chart,
      paneId,
      defaultRange
    })
    let realFrom = range.realFrom
    let realTo = range.realTo
    let realRange = range.realRange
    const minSpan = this.minSpan(precision, range)
    if (
      realFrom === realTo || realRange < minSpan
    ) {
      const minCheck = specifyMin === realFrom
      const maxCheck = specifyMax === realTo
      const halfTickCount = TICK_COUNT / 2
      realFrom = minCheck ? realFrom : (maxCheck ? realFrom - TICK_COUNT * minSpan : realFrom - halfTickCount * minSpan)
      realTo = maxCheck ? realTo : (minCheck ? realTo + TICK_COUNT * minSpan : realTo + halfTickCount * minSpan)
    }

    const height = this.getBounding().height
    const { top, bottom } = this.gap
    let topRate = top
    if (topRate >= 1) {
      topRate = topRate / height
    }
    let bottomRate = bottom
    if (bottomRate >= 1) {
      bottomRate = bottomRate / height
    }
    realRange = realTo - realFrom
    realFrom = realFrom - realRange * bottomRate
    realTo = realTo + realRange * topRate

    const from = this.realValueToValue(realFrom, { range })
    const to = this.realValueToValue(realTo, { range })
    const displayFrom = this.realValueToDisplayValue(realFrom, { range })
    const displayTo = this.realValueToDisplayValue(realTo, { range })
    return {
      from,
      to,
      range: to - from,
      realFrom,
      realTo,
      realRange: realTo - realFrom,
      displayFrom,
      displayTo,
      displayRange: displayTo - displayFrom
    }
  }

  /**
   * 是否是蜡烛图轴
   * @return {boolean}
   */
  isInCandle (): boolean {
    return !this.secondary && this.getParent().getId() === PaneIdConstants.CANDLE
  }

  isSecondary (): boolean {
    return this.secondary
  }

  /**
   * 是否从y轴0开始
   * @return {boolean}
   */
  isFromZero (): boolean {
    return (
      (this.position === 'left' && this.inside) ||
      (this.position === 'right' && !this.inside)
    )
  }

  protected override createTicksImp (): AxisTick[] {
    const range = this.getRange()
    const { displayFrom, displayTo, displayRange } = range
    const ticks: AxisTick[] = []

    if (displayRange >= 0) {
      let interval = nice(displayRange / TICK_COUNT)
      // On a price axis (display value is a price) a tick step below one
      // price unit makes adjacent ticks format to the same label (TRD-003).
      if (this.isInCandle() && (this.name === 'normal' || this.name === 'logarithm')) {
        const pricePrecision = this.getParent().getChart().getChartStore().getSymbol()?.pricePrecision ?? SymbolDefaultPrecisionConstants.PRICE
        interval = Math.max(interval, index10(-pricePrecision))
      }
      const precision = getPrecision(interval)

      const first = round(Math.ceil(displayFrom / interval) * interval, precision)
      const last = round(Math.floor(displayTo / interval) * interval, precision)
      let n = 0
      let f = first

      if (interval !== 0) {
        while (f <= last) {
          const v = f.toFixed(precision)
          ticks[n] = { text: v, coord: 0, value: v }
          ++n
          f += interval
        }
      }
    }

    const pane = this.getParent()
    const height = this.getBounding().height
    const chartStore = pane.getChart().getChartStore()
    const optimalTicks: AxisTick[] = []
    const indicators = this.getBoundIndicators()
    const styles = chartStore.getStyles()
    let precision = 0
    let shouldFormatBigNumber = false
    // A unit the scale shows only when every indicator on it reads in it: an
    // RSI sharing Aroon's pane is not in percent.
    let suffix: string | null = null
    if (this.isInCandle()) {
      precision = chartStore.getSymbol()?.pricePrecision ?? SymbolDefaultPrecisionConstants.PRICE
    } else {
      indicators.forEach(indicator => {
        precision = Math.max(precision, indicator.precision)
        shouldFormatBigNumber ||= indicator.shouldFormatBigNumber
        const own = indicator.valueSuffix
        suffix = suffix === null || suffix === own ? own : ''
      })
    }
    const formatter = chartStore.getInnerFormatter()
    const thousandsSeparator = chartStore.getThousandsSeparator()
    const decimalFold = chartStore.getDecimalFold()
    const textHeight = styles.xAxis.tickText.size
    let validY = NaN
    ticks.forEach(({ value }) => {
      let v = this.displayValueToText(+value, precision)
      const y = this.convertToPixel(
        this.realValueToValue(
          this.displayValueToRealValue(+value, { range }),
          { range }
        )
      )
      if (shouldFormatBigNumber) {
        v = formatter.formatBigNumber(value)
      }
      v = thousandsSeparator.format(v)
      if (suffix !== null && suffix !== '') v += suffix
      const validYNumber = isNumber(validY)
      if (
        y > textHeight &&
        y < height - textHeight &&
        ((validYNumber && (Math.abs(validY - y) > textHeight * 2)) || !validYNumber)) {
        optimalTicks.push({ text: v, coord: y, value })
        validY = y
      }
    })
    // Fold the labels as a set so they share one zero count (ALT-34): folding
    // each on its own switched from `₉` to `₈` partway up the axis.
    const texts = optimalTicks.map(tick => tick.text)
    const folded = isFunction(decimalFold.formatAll) ? decimalFold.formatAll(texts) : texts.map(text => decimalFold.format(text))
    optimalTicks.forEach((tick, i) => { tick.text = folded[i] })
    // The price labels beside this axis fold to its count (`formatPrice`).
    if (this.isInCandle()) chartStore.setPriceFoldZeroCount(foldZeroCount(texts, decimalFold.threshold))
    if (isFunction(this.createTicks)) {
      return this.createTicks({
        range: this.getRange(),
        bounding: this.getBounding(),
        defaultTicks: optimalTicks
      })
    }
    return optimalTicks
  }

  override getAutoSize (): number {
    const pane = this.getParent()
    const chart = pane.getChart()
    const chartStore = chart.getChartStore()
    const styles = chartStore.getStyles()
    const yAxisStyles = styles.yAxis
    const width = yAxisStyles.size
    if (width !== 'auto') {
      return width
    }
    let yAxisWidth = 0
    if (yAxisStyles.show) {
      if (yAxisStyles.axisLine.show) {
        yAxisWidth += yAxisStyles.axisLine.size
      }
      if (yAxisStyles.tickLine.show) {
        yAxisWidth += yAxisStyles.tickLine.length
      }
      if (yAxisStyles.tickText.show) {
        let textWidth = 0
        this.getTicks().forEach(tick => {
          textWidth = Math.max(textWidth, calcTextWidth(tick.text, yAxisStyles.tickText.size, yAxisStyles.tickText.weight, yAxisStyles.tickText.family))
        })
        yAxisWidth += (yAxisStyles.tickText.marginStart + yAxisStyles.tickText.marginEnd + textWidth)
      }
    }

    const priceMarkStyles = styles.candle.priceMark
    // The countdown rows show without the price label, so they size the axis too.
    const lastPriceTextShown = priceMarkStyles.last.text.show
    const lastPriceMarkTextVisible = !this.secondary && priceMarkStyles.show && priceMarkStyles.last.show &&
      (lastPriceTextShown || priceMarkStyles.last.extendTexts.some(item => item.show))
    let lastPriceTextWidth = 0

    const crosshairStyles = styles.crosshair
    const crosshairHorizontalTextVisible = crosshairStyles.show && crosshairStyles.horizontal.show && crosshairStyles.horizontal.text.show
    let crosshairHorizontalTextWidth = 0

    if (lastPriceMarkTextVisible || crosshairHorizontalTextVisible) {
      const pricePrecision = chartStore.getSymbol()?.pricePrecision ?? SymbolDefaultPrecisionConstants.PRICE
      const max = this.getRange().displayTo

      if (lastPriceMarkTextVisible) {
        const dataList = chartStore.getDataList()
        const data = dataList[dataList.length - 1]
        if (isValid(data)) {
          const { paddingLeft, paddingRight, size, family, weight } = priceMarkStyles.last.text
          lastPriceTextWidth = lastPriceTextShown ? paddingLeft + calcTextWidth(formatPrecision(data.close, pricePrecision), size, weight, family) + paddingRight : 0
          const formatExtendText = chartStore.getInnerFormatter().formatExtendText
          priceMarkStyles.last.extendTexts.forEach((item, index) => {
            const text = formatExtendText({ type: 'last_price', data, index })
            if (text.length > 0 && item.show) {
              lastPriceTextWidth = Math.max(lastPriceTextWidth, item.paddingLeft + calcTextWidth(text, item.size, item.weight, item.family) + item.paddingRight)
            }
          })
        }
      }

      if (crosshairHorizontalTextVisible) {
        const indicators = this.getBoundIndicators()
        let indicatorPrecision = 0
        let shouldFormatBigNumber = false
        indicators.forEach(indicator => {
          indicatorPrecision = Math.max(indicator.precision, indicatorPrecision)
          shouldFormatBigNumber ||= indicator.shouldFormatBigNumber
        })
        let precision = 2
        if (this.isInCandle()) {
          const lastValueMarkStyles = styles.indicator.lastValueMark
          if (lastValueMarkStyles.show && lastValueMarkStyles.text.show) {
            precision = Math.max(indicatorPrecision, pricePrecision)
          } else {
            precision = pricePrecision
          }
        } else {
          precision = indicatorPrecision
        }
        let valueText = formatPrecision(max, precision)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
        if (shouldFormatBigNumber) {
          valueText = chartStore.getInnerFormatter().formatBigNumber(valueText)
        }
        valueText = this.isInCandle() ? chartStore.getDecimalFold().formatPrice(valueText) : chartStore.getDecimalFold().format(valueText)
        crosshairHorizontalTextWidth += (
          crosshairStyles.horizontal.text.paddingLeft +
          crosshairStyles.horizontal.text.paddingRight +
          crosshairStyles.horizontal.text.borderSize * 2 +
          calcTextWidth(
            valueText,
            crosshairStyles.horizontal.text.size,
            crosshairStyles.horizontal.text.weight,
            crosshairStyles.horizontal.text.family
          )
        )
      }
    }
    return Math.max(yAxisWidth, lastPriceTextWidth, crosshairHorizontalTextWidth)
  }

  protected override getBounding (): Bounding {
    const parent = this.getParent()
    // Both widgets span the pane's height; the secondary one is the one measured.
    return (this.secondary ? parent.getSecondaryYAxisWidget() : null)?.getBounding() ?? parent.getYAxisWidget()!.getBounding()
  }

  private getHeight (): number {
    const parent = this.getParent()
    return ((this.secondary ? parent.getSecondaryYAxisWidget() : null) ?? parent.getYAxisWidget())?.getBounding().height ?? 0
  }

  convertFromPixel (pixel: number): number {
    const height = this.getBounding().height
    const range = this.getRange()
    const { realFrom, realRange } = range
    const rate = this.reverse ? pixel / height : 1 - pixel / height
    const realValue = rate * realRange + realFrom
    return this.realValueToValue(realValue, { range })
  }

  convertToPixel (value: number): number {
    const range = this.getRange()
    const realValue = this.valueToRealValue(value, { range })
    const height = this.getHeight()
    const { realFrom, realRange } = range
    const rate = (realValue - realFrom) / realRange
    return this.reverse ? Math.round(rate * height) : Math.round((1 - rate) * height)
  }

  convertToNicePixel (value: number): number {
    const height = this.getHeight()
    const pixel = this.convertToPixel(value)
    return Math.round(Math.max(height * 0.05, Math.min(pixel, height * 0.98)))
  }

  static extend (template: YAxisTemplate): YAxisConstructor {
    class Custom extends YAxisImp {
      constructor (parent: DrawPane) {
        super(parent, template)
      }
    }
    return Custom
  }
}
