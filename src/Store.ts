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

import type Nullable from './common/Nullable'
import type PickPartial from './common/PickPartial'
import type DeepPartial from './common/DeepPartial'
import type PickRequired from './common/PickRequired'
import type { KLineData, VisibleRangeData } from './common/Data'
import type { FootprintBarData } from './common/Footprint'
import type VisibleRange from './common/VisibleRange'
import type Coordinate from './common/Coordinate'
import { getDefaultVisibleRange } from './common/VisibleRange'
import TaskScheduler from './common/TaskScheduler'
import type Crosshair from './common/Crosshair'
import type BarSpace from './common/BarSpace'
import type { Period } from './common/Period'
import { SymbolDefaultPrecisionConstants, type SymbolInfo } from './common/SymbolInfo'

import Action from './common/Action'
import type { ActionType, ActionCallback } from './common/Action'
import { formatValue, formatTimestampByTemplate, formatBigNumber, formatThousands, formatFoldDecimal, formatFoldDecimals, formatFoldDecimalsAt } from './common/utils/format'
import { getDefaultStyles, type Styles, type TooltipLegend } from './common/Styles'
import { isArray, isString, isValid, isNumber, isBoolean, isFunction, merge } from './common/utils/typeChecks'
import { createId } from './common/utils/id'
import { binarySearchNearest } from './common/utils/number'
import { logWarn } from './common/utils/logger'
import { windowPixelRatio } from './common/utils/canvas'
import { UpdateLevel } from './common/Updater'
import { handleStep } from './common/indicatorHandles'
import type { DataLoader, DataLoaderGetBarsParams, DataLoadMore, DataLoadType } from './common/DataLoader'

import type { Options, Formatter, ThousandsSeparator, DecimalFold, BarSpaceLimit, FormatDateType, FormatDateParams, FormatBigNumber, FormatExtendText, FormatExtendTextParams, ZoomAnchor, ZoomAnchorType } from './Options'

import type { IndicatorOverride, IndicatorCreate, IndicatorFilter } from './component/Indicator'
import type IndicatorImp from './component/Indicator'
import { invalidateFigureStyles } from './component/Indicator'
import { getIndicatorClass } from './extension/indicator/index'

import type OverlayImp from './component/Overlay'
import type Point from './common/Point'
import { type Overlay, type OverlayCreate, OVERLAY_ID_PREFIX, type OverlayFilter, type OverlayFigure, type OverlayOverride, type OverlayMode } from './component/Overlay'
import { getOverlayInnerClass } from './extension/overlay/index'

import { getStyles as getExtensionStyles } from './extension/styles/index'

import type { ReplayEngine as ReplayEngineImp } from './replay/ReplayEngine'
import { createReplayEngine } from './replay/registry'
import type { ReplayStatus, ReplayEngine } from './replay/types'

import { PaneIdConstants } from './pane/types'

import type Chart from './Chart'

/** Pages `loadRangeBackward` asks for at most before applying what it has. */
const MAX_RANGE_PAGES = 50

const DEFAULT_BAR_SPACE_LIMIT = {
  MIN: 0.5,
  MAX: 50
}

type ScrollLimitRole = 'bar_count' | 'distance'

export interface ProgressOverlayInfo {
  paneId: string
  overlay: OverlayImp
  appointPaneFlag: boolean
}

export type EventOverlayInfoFigureType = 'none' | 'point' | 'other'

export interface EventOverlayInfo {
  paneId: string
  overlay: Nullable<OverlayImp>
  figureType: EventOverlayInfoFigureType
  figureIndex: number
  figure: Nullable<OverlayFigure>
}

type ProcessOverlayEventCallback = (overlay: OverlayImp, figure: Nullable<OverlayFigure>) => boolean

/**
 * A marquee drag in progress. `x1/y1` is where the press landed and `x2/y2`
 * follows the pointer, so either may be the smaller — consumers normalise.
 */
export interface OverlaySelectionRect {
  paneId: string
  x1: number
  y1: number
  x2: number
  y2: number
}

interface XY { x: number, y: number }

/**
 * Does the segment `a`→`b` meet the axis-aligned rect? Uses Cohen–Sutherland
 * region codes: trivially accept when either end is inside, trivially reject
 * when both ends share an outside region, and otherwise clip the segment
 * against the offending edge and retry.
 */
function segmentIntersectsRect (a: XY, b: XY, left: number, top: number, right: number, bottom: number): boolean {
  const code = (p: XY): number =>
    (p.x < left ? 1 : 0) | (p.x > right ? 2 : 0) | (p.y < top ? 4 : 0) | (p.y > bottom ? 8 : 0)
  let { x: x1, y: y1 } = a
  let { x: x2, y: y2 } = b
  let c1 = code({ x: x1, y: y1 })
  let c2 = code({ x: x2, y: y2 })
  for (;;) {
    if ((c1 | c2) === 0) return true
    if ((c1 & c2) !== 0) return false
    const outside = c1 !== 0 ? c1 : c2
    let x = 0
    let y = 0
    if ((outside & 8) !== 0) {
      x = x1 + (x2 - x1) * (bottom - y1) / (y2 - y1)
      y = bottom
    } else if ((outside & 4) !== 0) {
      x = x1 + (x2 - x1) * (top - y1) / (y2 - y1)
      y = top
    } else if ((outside & 2) !== 0) {
      y = y1 + (y2 - y1) * (right - x1) / (x2 - x1)
      x = right
    } else {
      y = y1 + (y2 - y1) * (left - x1) / (x2 - x1)
      x = left
    }
    if (outside === c1) {
      x1 = x
      y1 = y
      c1 = code({ x: x1, y: y1 })
    } else {
      x2 = x
      y2 = y
      c2 = code({ x: x2, y: y2 })
    }
  }
}

// TradingView's default spacing. At 10 a chart showed about 60% of the bars
// TradingView shows in the same space.
const DEFAULT_BAR_SPACE = 6

const DEFAULT_OFFSET_RIGHT_DISTANCE = 80

const BAR_GAP_RATIO = 0.2

export const SCALE_MULTIPLIER = 10

export type OverlayNudgeDirection = 'left' | 'right' | 'up' | 'down'

// A one-tick vertical step would be invisible on high-priced symbols.
const NUDGE_PIXELS = 4

export const DEFAULT_MIN_TIME_SPAN = 15 * 60 * 1000

export type { ReplayStatus }

export interface Store {
  setStyles: (value: string | DeepPartial<Styles>) => void
  getStyles: () => Styles
  setFormatter: (formatter: Partial<Formatter>) => void
  getFormatter: () => Formatter
  setLocale: (locale: string) => void
  getLocale: () => string
  setTimezone: (timezone: string) => void
  getTimezone: () => string
  setThousandsSeparator: (thousandsSeparator: Partial<ThousandsSeparator>) => void
  getThousandsSeparator: () => ThousandsSeparator
  setDecimalFold: (decimalFold: Partial<DecimalFold>) => void
  getDecimalFold: () => DecimalFold
  setSymbol: (symbol: PickPartial<SymbolInfo, 'pricePrecision' | 'volumePrecision'>) => void
  getSymbol: () => Nullable<SymbolInfo>
  setPeriod: (period: Period) => void
  getPeriod: () => Nullable<Period>
  getDataList: (mutateToCandleType?: boolean) => KLineData[]
  setOffsetRightDistance: (distance: number) => void
  getOffsetRightDistance: () => number
  setMaxOffsetLeftDistance: (distance: number) => void
  setMaxOffsetRightDistance: (distance: number) => void
  setLeftMinVisibleBarCount: (barCount: number) => void
  setRightMinVisibleBarCount: (barCount: number) => void
  setBarSpace: (space: number) => void
  getBarSpace: () => BarSpace
  setBarSpaceLimit: (limit: Partial<BarSpaceLimit>) => void
  getBarSpaceLimit: () => BarSpaceLimit
  getVisibleRange: () => VisibleRange
  setDataLoader: (dataLoader: DataLoader) => void
  // `IndicatorOverride` is a Partial — `name` becomes optional so
  // callers can broadcast-override (e.g. `{ visible }` to hide
  // every indicator at once). The implementation has always
  // accepted Partial; this aligns the public type with that.
  overrideIndicator: (override: IndicatorOverride) => boolean
  removeIndicator: (filter?: IndicatorFilter) => boolean
  overrideOverlay: (override: Partial<OverlayCreate>) => boolean
  removeOverlay: (filter?: OverlayFilter) => boolean
  setZoomEnabled: (enabled: boolean) => void
  isZoomEnabled: () => boolean
  setOverlayInteractionEnabled: (enabled: boolean) => void
  isOverlayInteractionEnabled: () => boolean
  setZoomAnchor: (behavior: ZoomAnchor) => void
  getZoomAnchor: () => ZoomAnchor
  setScrollEnabled: (enabled: boolean) => void
  isScrollEnabled: () => boolean
  /** Per-bar colour for the main candles (Pine `barcolor`): body, border and
   *  wick of a bar take the returned colour; `null` keeps the bar's own. */
  setBarColorResolver: (resolver: Nullable<(data: KLineData) => Nullable<string>>) => void
  /** Per-bar footprint data for `candle.type: 'footprint'`; a bar it returns
   *  `null` for is drawn as a candle. Setting it (even to the same function)
   *  repaints the candle pane, which is how a host signals new data. */
  setFootprintResolver: (resolver: Nullable<(data: KLineData) => Nullable<FootprintBarData>>) => void
  /** Further gate on drawing an overlay, on top of its own `visible`: an
   *  overlay is drawn only while this returns true for it. The host re-lays
   *  out (any indicator or overlay change does) when its answer changes. */
  setOverlayVisibilityResolver: (resolver: Nullable<(overlay: Overlay) => boolean>) => void
  resetData: () => void
  getReplayEngine: () => Nullable<ReplayEngine>

  // ALTD-1915.13 tail — crosshair magnet mode. `weak` snaps X
  // to the nearest bar centre; `strong` also snaps Y to the
  // nearest OHLC on the candle pane. `normal` disables snap.
  setMagnetMode: (mode: 'normal' | 'weak' | 'strong') => void
  getMagnetMode: () => 'normal' | 'weak' | 'strong'

  // ALTD-1915.5 tail — include seconds in the x-axis tick label
  // formatter when the current period is minute or hour. The
  // `second` period already includes seconds; larger periods
  // (day+) have no time component to extend.
  setShowSeconds: (show: boolean) => void
  getShowSeconds: () => boolean
}

/** Whether `overlay` runs through every pane (`Overlay.spansPanes`). */
export function overlaySpansPanes (overlay: OverlayImp): boolean {
  return overlay.spansPanes?.(overlay) === true
}

export default class StoreImp implements Store {
  /**
   * Internal chart
   */
  private readonly _chart: Chart

  /**
   * Styles
   */
  private readonly _styles = getDefaultStyles()

  /**
   * Custom api
   */
  private readonly _formatter = {
    formatDate: ({
      dateTimeFormat,
      timestamp,
      template
    }: FormatDateParams) => formatTimestampByTemplate(dateTimeFormat, timestamp, template),
    formatBigNumber,
    formatExtendText: (_: FormatExtendTextParams) => ''
  }

  /**
   * Inner formatter
   * @description Internal use only
   */
  private readonly _innerFormatter = {
    formatDate: (timestamp: number, template: string, type: FormatDateType) => this._formatter.formatDate({ dateTimeFormat: this._dateTimeFormat, timestamp, template, type }),
    formatBigNumber: (value: number | string) => this._formatter.formatBigNumber(value),
    formatExtendText: (params: FormatExtendTextParams) => this._formatter.formatExtendText(params)
  }

  /**
   * Locale
   */
  private _locale = 'en-US'

  /**
   * Thousands separator
   */
  private readonly _thousandsSeparator = {
    sign: ',',
    format: (value: string | number) => formatThousands(value, this._thousandsSeparator.sign)
  }

  /**
   * Decimal fold
   */
  private readonly _decimalFold = {
    // ALT-34: `0.0009` prints in full; folding starts at 0.000001 (`0.0₅1`).
    threshold: 5,
    format: (value: string | number) => formatFoldDecimal(value, this._decimalFold.threshold),
    formatAll: (values: Array<string | number>) => formatFoldDecimals(values, this._decimalFold.threshold),
    formatPrice: (value: string | number) => formatFoldDecimalsAt([value], this._priceFoldZeroCount, this._decimalFold.threshold)[0],
    formatPrices: (values: Array<string | number>) => formatFoldDecimalsAt(values, this._priceFoldZeroCount, this._decimalFold.threshold)
  }

  /** The zero count the candle pane's price axis folded its ticks to; null when they did not fold. */
  private _priceFoldZeroCount: number | null = null

  /**
   * Symbol
   */
  private _symbol: Nullable<SymbolInfo> = null

  /**
   * Period
   */
  private _period: Nullable<Period> = null

  /**
   * Data source
   */
  private _dataList: KLineData[] = []

  /**
   * Replay engine — owns all playback state and logic. Null unless
   * `enableReplay()` ran before this chart was created (replay/registry.ts).
   */
  private readonly _replayEngine: Nullable<ReplayEngineImp>

  /**
   * Load more data callback
   */
  private _dataLoader: Nullable<DataLoader> = null

  /**
   * Is loading data flag
   */
  private _loading = false

  /**
   * Set for the life of a period switch's init load (`setPeriod` through the
   * `_addData('init', …)` that applies the new bars). While true, overlay
   * views skip drawing entirely.
   *
   * Without this, a timestamp-anchored overlay keeps rendering against the
   * *old* period's bars for however long the fetch takes, then snaps once
   * `_addData` swaps `_dataList` in — a different bar count/spacing
   * generally maps the same timestamp to a different pixel. The visible
   * result is a drawing appearing to jump right after the new candles land.
   * Hiding it for that window and revealing it once the new data (and its
   * coordinates) are in place reads as "the drawing loaded with the chart"
   * instead.
   */
  private _periodSwitchPending = false

  /** Safety net for `_periodSwitchPending`: a data loader whose `getBars`
   *  never calls back (a failed request, a host that swallows the error)
   *  would otherwise hide every overlay for the rest of the session. */
  private _periodSwitchTimer: ReturnType<typeof setTimeout> | null = null

  private _setPeriodSwitchPending (pending: boolean): void {
    if (this._periodSwitchTimer !== null) {
      clearTimeout(this._periodSwitchTimer)
      this._periodSwitchTimer = null
    }
    this._periodSwitchPending = pending
    if (pending) {
      this._periodSwitchTimer = setTimeout(() => {
        this._periodSwitchTimer = null
        this._periodSwitchPending = false
        this._chart.updatePane(UpdateLevel.Overlay)
      }, 10000)
    }
  }

  /**
   * Init-type load specifically — distinct from `_loading` because only
   * init resets scroll offset (`_addData` case 'init') and consumers gate
   * deferred operations like `setVisibleRange` on this.
   */
  private _initLoadInFlight = false

  /**
   * Monotonically incremented on every `_processDataLoad('init')` call.
   * Captured by each init-load callback closure; if the captured value no
   * longer matches when the callback fires, that load was superseded by a
   * later setSymbol/setPeriod/resetData and the callback bails out without
   * touching state. Prevents stale data from a slow first request from
   * clobbering the buffer or firing onInitLoadComplete prematurely.
   */
  private _initLoadGeneration = 0

  /**
  * Whether there are forward and backward more flag
   */
  private readonly _dataLoadMore = { forward: false, backward: false }

  /**
     * Time format
     */
  private _dateTimeFormat: Intl.DateTimeFormat

  /**
   * Scale enabled flag
   */
  private _zoomEnabled = true

  /**
   * Whether overlays take pointer events (hover, select, drag, click). Off
   * while a host picks a price or time off the chart, so a click over a
   * drawing reaches the chart instead of selecting the drawing.
   */
  private _overlayInteractionEnabled = true

  /**
   * Zoom anchor point flag
   */
  private readonly _zoomAnchor: ZoomAnchor = {
    main: 'cursor',
    xAxis: 'cursor'
  }

  /**
   * Scroll enabled flag
   */
  private _scrollEnabled = true

  private _barColorResolver: Nullable<(data: KLineData) => Nullable<string>> = null
  private _footprintResolver: Nullable<(data: KLineData) => Nullable<FootprintBarData>> = null

  private _overlayVisibilityResolver: Nullable<(overlay: Overlay) => boolean> = null

  /**
   * Total space of drawing area
   */
  private _totalBarSpace = 0

  /**
   * Space occupied by a single piece of data
   */
  private _barSpace = DEFAULT_BAR_SPACE

  /**
   * `window.devicePixelRatio`, read once per bar-space or visible-range change
   * rather than on every `dataIndexToCoordinate`: that getter is a DOM call, and
   * with thousands of bars times every view it was a quarter of a frame.
   */
  private _pixelRatio = windowPixelRatio()

  /**
   * Bar space limit
   */
  private readonly _barSpaceLimit: BarSpaceLimit = {
    min: DEFAULT_BAR_SPACE_LIMIT.MIN,
    max: DEFAULT_BAR_SPACE_LIMIT.MAX
  }

  /**
   * The space of the draw bar
   */
  private _gapBarSpace: number
  private _halfGapBarSpace = 0
  private _wickSpace = 1
  private _halfWickSpace = 0

  /**
   * Distance from the last data to the right of the drawing area
   */
  private _offsetRightDistance = DEFAULT_OFFSET_RIGHT_DISTANCE

  /**
   * The number of bar calculated from the distance of the last data to the right of the drawing area
   */
  private _lastBarRightSideDiffBarCount: number

  /**
   * The number of bar to the right of the drawing area from the last data when scrolling starts
   */
  private _startLastBarRightSideDiffBarCount = 0

  /**
   * Scroll limit role
   */
  private _scrollLimitRole: ScrollLimitRole = 'bar_count'

  /**
   * Scroll to the leftmost and rightmost visible bar
   */
  private readonly _minVisibleBarCount = { left: 2, right: 2 }

  /**
   * Scroll to the leftmost and rightmost distance
   */
  private readonly _maxOffsetDistance = { left: 50, right: 50 }

  /**
   * Start and end points of visible area data index
   */
  private _visibleRange = getDefaultVisibleRange()

  /**
   * Visible data array
   */
  private _visibleRangeDataList: VisibleRangeData[] = []

  /**
   * Visible highest lowest price data
   */
  private _visibleRangeHighLowPrice = [
    { x: 0, price: Number.MIN_SAFE_INTEGER },
    { x: 0, price: Number.MAX_SAFE_INTEGER }
  ]

  /**
   * Crosshair info
   */
  private _crosshair: Crosshair = {}

  /**
   * The time and value a pinned crosshair (touch) stays on. A pointer
   * crosshair is wherever the pointer is; one set by a finger has nothing
   * holding it, so a zoom, scroll or price-scale change moves it with the
   * chart instead of leaving it on the same pixels (`reanchorCrosshair`).
   */
  private _crosshairAnchor: Nullable<{ timestamp: number, value: number, paneId: string }> = null

  /**
   * ALTD-1915.13 tail — crosshair magnet mode. `weak` snaps the
   * X coordinate to the nearest bar centre; `strong` adds an OHLC
   * snap on the candle pane so the horizontal crosshair sits on
   * open / high / low / close whichever is nearest to the cursor.
   * `normal` disables snap. Read by `setCrosshair`.
   */
  private _magnetMode: 'normal' | 'weak' | 'strong' = 'normal'

  /**
   * The magnet strength to switch ON when Meta/Ctrl inverts magnet during a
   * draw and the tool's own mode is `normal` — i.e. the last magnet the user
   * picked. Tracked in `overrideOverlay`, since that is how the host sets it.
   */
  private _preferredMagnetMode: Exclude<OverlayMode, 'normal'> = 'weak_magnet'

  /**
   * ALTD-1915.5 tail — extend the x-axis tick label with seconds
   * on sub-hour periods. Read by `XAxis.createTicksImp` when
   * building the tick text.
   */
  private _showSeconds = false

  /**
   * Actions
   */
  private readonly _actions = new Map<ActionType, Action>()

  /**
   * Indicator
   */
  private readonly _indicators = new Map<string, IndicatorImp[]>()

  /**
   * Task scheduler
   */
  private readonly _taskScheduler: TaskScheduler

  /**
   * Overlay
   */
  private readonly _overlays = new Map<string, OverlayImp[]>()

  /**
   * Overlay information in painting
   */
  private _progressOverlayInfo: Nullable<ProgressOverlayInfo> = null

  /**
   * Overlay information by the mouse pressed
   */
  private _pressedOverlayInfo: EventOverlayInfo = {
    paneId: '',
    overlay: null,
    figureType: 'none',
    figureIndex: -1,
    figure: null
  }

  /**
   * Overlay information by hover
   */
  private _hoverOverlayInfo: EventOverlayInfo = {
    paneId: '',
    overlay: null,
    figureType: 'none',
    figureIndex: -1,
    figure: null
  }

  /**
   * Overlay information by the mouse click
   */
  private _clickOverlayInfo: EventOverlayInfo = {
    paneId: '',
    overlay: null,
    figureType: 'none',
    figureIndex: -1,
    figure: null
  }

  /**
   * Ids of every selected overlay.
   *
   * `_clickOverlayInfo` is the single overlay the last click landed on — it
   * drives per-overlay events (onSelected / onDeselected) and the inline text
   * editor. This set is the wider selection a Cmd/Ctrl-click or a marquee
   * builds up, and is what "delete everything selected" acts on. A plain click
   * collapses it to the one clicked overlay, so the two never disagree about
   * what a single-selection looks like.
   */
  private _selectedOverlayIds = new Set<string>()

  /**
   * The in-flight marquee (Cmd/Ctrl-drag on empty chart space), in pane-local
   * pixels. Non-null only while the drag is running.
   */
  private _overlaySelectionRect: Nullable<OverlaySelectionRect> = null

  constructor (chart: Chart, options?: Options) {
    this._chart = chart
    this._calcOptimalBarSpace()
    this._lastBarRightSideDiffBarCount = this._offsetRightDistance / this._barSpace
    const { styles, locale, timezone, formatter, thousandsSeparator, decimalFold, barSpaceLimit, zoomAnchor } = options ?? {}
    if (isValid(styles)) {
      this.setStyles(styles)
    }
    if (isString(locale)) {
      this.setLocale(locale)
    }
    this.setTimezone(timezone ?? '')
    if (isValid(formatter)) {
      this.setFormatter(formatter)
    }
    if (isValid(thousandsSeparator)) {
      this.setThousandsSeparator(thousandsSeparator)
    }
    if (isValid(decimalFold)) {
      this.setDecimalFold(decimalFold)
    }
    if (isValid(zoomAnchor)) {
      this.setZoomAnchor(zoomAnchor)
    }
    if (isValid(barSpaceLimit)) {
      this.setBarSpaceLimit(barSpaceLimit)
    }
    this._taskScheduler = new TaskScheduler(() => {
      this._chart.layout({
        measureWidth: true,
        update: true,
        buildYAxisTick: true
      })
    })

    this._replayEngine = createReplayEngine(this)
  }

  setStyles (value: string | DeepPartial<Styles>): void {
    let styles: Nullable<DeepPartial<Styles>> = null
    if (isString(value)) {
      styles = getExtensionStyles(value)
    } else {
      styles = value
    }
    merge(this._styles, styles)
    invalidateFigureStyles()
    // `candle.tooltip.custom` should override
    if (isArray(styles?.candle?.tooltip?.legend?.template)) {
      this._styles.candle.tooltip.legend.template = styles.candle.tooltip.legend.template as TooltipLegend[]
    }
  }

  getStyles (): Styles { return this._styles }

  setFormatter (formatter: Partial<Formatter>): void {
    merge(this._formatter, formatter)
  }

  getFormatter (): Formatter { return this._formatter }

  getInnerFormatter (): {
    formatDate: (timestamp: number, template: string, type: FormatDateType) => string
    formatBigNumber: FormatBigNumber,
    formatExtendText: FormatExtendText
    } {
    return this._innerFormatter
  }

  setLocale (locale: string): void { this._locale = locale }

  getLocale (): string { return this._locale }

  setTimezone (timezone: string): void {
    if (
      !isValid(this._dateTimeFormat) ||
      (this.getTimezone() !== timezone)
    ) {
      const options: Intl.DateTimeFormatOptions = {
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }
      if (timezone.length > 0) {
        options.timeZone = timezone
      }
      let dateTimeFormat: Nullable<Intl.DateTimeFormat> = null
      try {
        dateTimeFormat = new Intl.DateTimeFormat('en', options)
      } catch {
        logWarn('', '', 'Timezone is error!!!')
      }
      if (dateTimeFormat !== null) {
        this._dateTimeFormat = dateTimeFormat
      }
    }
  }

  getTimezone (): string { return this._dateTimeFormat.resolvedOptions().timeZone }

  getDateTimeFormat (): Intl.DateTimeFormat {
    return this._dateTimeFormat
  }

  setThousandsSeparator (thousandsSeparator: Partial<ThousandsSeparator>): void {
    merge(this._thousandsSeparator, thousandsSeparator)
  }

  getThousandsSeparator (): ThousandsSeparator { return this._thousandsSeparator }

  setDecimalFold (decimalFold: Partial<DecimalFold>): void {
    // A custom `format` must reach the axis too, not just the single labels.
    if (isFunction(decimalFold.format) && !isFunction(decimalFold.formatAll)) {
      const format = decimalFold.format
      decimalFold = { ...decimalFold, formatAll: values => values.map(format) }
    }
    if (isFunction(decimalFold.format) && !isFunction(decimalFold.formatPrice)) {
      const format = decimalFold.format
      decimalFold = { ...decimalFold, formatPrice: format, formatPrices: values => values.map(format) }
    }
    merge(this._decimalFold, decimalFold)
  }

  getDecimalFold (): DecimalFold { return this._decimalFold }

  setPriceFoldZeroCount (zeroCount: number | null): void { this._priceFoldZeroCount = zeroCount }

  setSymbol (symbol: PickPartial<SymbolInfo, 'pricePrecision' | 'volumePrecision'>): void {
    if (this._replayEngine?.isInReplay() === true) {
      // Exit playback mode before changing symbol
      this._replayEngine.exitPlayback()
    }
    this.resetData(() => {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
      // @ts-expect-error
      this._symbol = {
        pricePrecision: SymbolDefaultPrecisionConstants.PRICE,
        volumePrecision: SymbolDefaultPrecisionConstants.VOLUME,
        ...this._symbol,
        ...symbol
      }
      this._synchronizeIndicatorSeriesPrecision()
    })
  }

  getSymbol (): Nullable<SymbolInfo> {
    return this._symbol
  }

  setPeriod (period: Period): void {
    this._setPeriodSwitchPending(true)
    if (this._replayEngine?.isInReplay() === true) {
      // Playback mode: delegate to engine which handles period change logic
      this._replayEngine.handlePeriodChange(period, () => {
        this.resetData(() => { this._period = period })
      })
    } else {
      this.resetData(() => {
        this._period = period
      })
    }
  }

  /** True from `setPeriod` until the new period's init load has been
   *  applied — see `_periodSwitchPending`. */
  isPeriodSwitchPending (): boolean {
    return this._periodSwitchPending
  }

  getPeriod (): Nullable<Period> {
    return this._period
  }

  getDataList (mutateToCandleType = false): KLineData[] {
    if (!mutateToCandleType || this._styles.candle.type !== 'heikin_ashi') {
      return this._dataList
    }

    let prevHaBar: Nullable<KLineData> = null
    return this._dataList.map(value => {
      const data = this.ohlcvToHeikinAshi(value, prevHaBar)
      prevHaBar = data
      return data
    })
  }

  getVisibleRangeDataList (mutateToCandleType = false): VisibleRangeData[] {
    if (!mutateToCandleType || this._styles.candle.type !== 'heikin_ashi') {
      return this._visibleRangeDataList
    }

    const result: VisibleRangeData[] = []
    let prevHaBar: Nullable<KLineData> = null
    const list = this._visibleRangeDataList
    const len = list.length

    for (let i = 0; i < len; i++) {
      const curOrig: Nullable<KLineData> = list[i].data.current ?? null
      if (curOrig === null) {
        continue
      }
      const curHa = this.ohlcvToHeikinAshi(curOrig, prevHaBar)
      const prevHa = prevHaBar

      let nextHa: Nullable<KLineData> = null
      if (i + 1 < len) {
        const nextOrig: Nullable<KLineData> = list[i + 1].data.current ?? null
        nextHa = nextOrig === null ? null : this.ohlcvToHeikinAshi(nextOrig, curHa)
      } else {
        nextHa = null
      }

      result.push({
        dataIndex: list[i].dataIndex,
        x: list[i].x,
        data: {
          prev: prevHa,
          current: curHa,
          next: nextHa
        }
      })

      prevHaBar = curHa
    }

    return result
  }

  getVisibleRangeHighLowPrice (): Array<{ price: number; x: number }> {
    return this._visibleRangeHighLowPrice
  }

  private ohlcvToHeikinAshi (currentBar: KLineData, prevHaBar: Nullable<KLineData>): KLineData {
    if (prevHaBar === null) {
      const firstHaBar: KLineData = {
        timestamp: currentBar.timestamp,
        open: (currentBar.open + currentBar.close) / 2, // Some methods use currentBar.o, but averaging is more common
        high: currentBar.high,
        low: currentBar.low,
        close: (currentBar.open + currentBar.high + currentBar.low + currentBar.close) / 4
      }

      return firstHaBar
    }

    const haClose = (currentBar.open + currentBar.high + currentBar.low + currentBar.close) / 4
    const haOpen = (prevHaBar.open + prevHaBar.close) / 2
    const haHigh = Math.max(currentBar.high, haOpen, haClose)
    const haLow = Math.min(currentBar.low, haOpen, haClose)

    const newHaBar: KLineData = {
      timestamp: currentBar.timestamp,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose
    }

    return newHaBar
  }

  private _addData (
    data: KLineData | KLineData[],
    type: DataLoadType,
    more?: DataLoadMore
  ): void {
    let success = false
    let adjustFlag = false
    let dataLengthChange = 0
    if (isArray<KLineData>(data)) {
      const realMore = { backward: false, forward: false }
      if (isBoolean(more)) {
        realMore.backward = more
        realMore.forward = more
      } else {
        realMore.backward = more?.backward ?? false
        realMore.forward = more?.forward ?? false
      }
      dataLengthChange = data.length
      switch (type) {
        case 'init': {
          this._clearData()
          this._dataList = data
          this._dataLoadMore.backward = realMore.backward
          this._dataLoadMore.forward = realMore.forward
          this.setOffsetRightDistance(this._offsetRightDistance)
          adjustFlag = true
          this._initLoadInFlight = false
          this._setPeriodSwitchPending(false)
          this.executeAction('onInitLoadComplete', undefined)
          break
        }
        case 'backward': {
          this._dataList = this._dataList.concat(data)
          this._dataLoadMore.backward = realMore.backward
          this._lastBarRightSideDiffBarCount -= dataLengthChange
          adjustFlag = dataLengthChange > 0
          break
        }
        case 'forward': {
          this._dataList = data.concat(this._dataList)
          this._dataLoadMore.forward = realMore.forward
          adjustFlag = dataLengthChange > 0
          break
        }
        default: {
          break
        }
      }
      success = true
    } else {
      // Block live updates in replay mode. The engine's _drawCandle bypasses this
      // guard by temporarily clearing its own _currentTimeLimit before calling _addData.
      if (this._replayEngine?.isInReplay() === true && type === 'update') {
        return
      }
      const dataCount = this._dataList.length
      // Determine where individual data should be added
      const timestamp = data.timestamp
      const lastDataTimestamp = formatValue(this._dataList[dataCount - 1], 'timestamp', 0) as number
      if (timestamp > lastDataTimestamp) {
        this._dataList.push(data)
        let lastBarRightSideDiffBarCount = this.getLastBarRightSideDiffBarCount()
        if (lastBarRightSideDiffBarCount < 0) {
          this.setLastBarRightSideDiffBarCount(--lastBarRightSideDiffBarCount)
        }
        dataLengthChange = 1
        success = true
        adjustFlag = true
      } else if (timestamp === lastDataTimestamp) {
        this._dataList[dataCount - 1] = data
        success = true
        adjustFlag = true
      }
    }
    // An engine-driven init load in playback mode must not paint yet: the data
    // ends in the raw candle straddling the replay cursor, and painting it
    // reveals the rest of that candle's price action — exactly the future
    // replay hides. ReplayEngine repaints once it has swapped in the partial.
    // Gated on isAwaitingInit so an init from elsewhere (setDataLoader, say)
    // still paints itself.
    if (success && adjustFlag && type === 'init' && this._replayEngine?.isAwaitingInit() === true) {
      return
    }
    if (success && adjustFlag) {
      this._adjustVisibleRange()
      this.setCrosshair(this._crosshair, { notInvalidate: true })
      const filterIndicators = this.getIndicatorsByFilter({})
      if (filterIndicators.length > 0) {
        this._calcIndicator(filterIndicators)
      } else {
        this._chart.layout({
          measureWidth: true,
          update: true,
          buildYAxisTick: true,
          cacheYAxisWidth: type !== 'init'
        })
      }
    }
  }

  setDataLoader (dataLoader: DataLoader): void {
    this.resetData(() => {
      this._dataLoader = dataLoader
    })
  }

  isInitLoadInFlight (): boolean {
    return this._initLoadInFlight
  }

  getDefaultBarSpace (): number {
    return DEFAULT_BAR_SPACE
  }

  getDefaultOffsetRightDistance (): number {
    return DEFAULT_OFFSET_RIGHT_DISTANCE
  }

  async fetchFirstCandleTime (): Promise<number | null> {
    const dataLoader = this._dataLoader
    const symbol = this._symbol
    const period = this._period
    if (dataLoader?.getFirstCandleTime == null || symbol === null || period === null) {
      return null
    }
    const getFirstCandleTime = dataLoader.getFirstCandleTime
    return await new Promise<number | null>(resolve => {
      void getFirstCandleTime({ symbol, period, callback: resolve })
    })
  }

  /**
   * Loads history back to `from`. A loader may answer one page at a time
   * (a datafeed's own limit), so it keeps asking for the next older page
   * until the data reaches `from`, a page comes back empty or makes no
   * progress, or `MAX_RANGE_PAGES`.
   */
  loadRangeBackward (from: number, to: number, callback: () => void): void {
    if (
      !isValid(this._dataLoader) ||
      !isValid(this._symbol) ||
      !isValid(this._period) ||
      this._dataLoader.getRange == null ||
      this._replayEngine?.isInReplay() === true
    ) {
      callback()
      return
    }
    const loader = this._dataLoader
    const symbol = this._symbol
    const period = this._period
    const page = (pageTo: number, pagesLeft: number): void => {
      void loader.getRange?.({
        symbol,
        period,
        from,
        to: pageTo,
        callback: (data: KLineData[]) => {
          if (this._symbol !== symbol || this._period !== period || this._dataList.length === 0) {
            callback()
            return
          }
          const firstTimestamp = this._dataList[0].timestamp
          const filtered = data.filter(d => d.timestamp < firstTimestamp)
          if (filtered.length > 0) {
            this._addData(filtered, 'forward', { forward: true, backward: this._dataLoadMore.backward })
          }
          // The next page ends at the oldest bar either side has: a load-more
          // running alongside may already have added this page's bars.
          const nextTo = Math.min(this._dataList[0].timestamp, data[0]?.timestamp ?? Infinity)
          if (data.length === 0 || nextTo <= from || nextTo >= pageTo || pagesLeft <= 1) {
            callback()
            return
          }
          page(nextTo, pagesLeft - 1)
        }
      })
    }
    page(to, MAX_RANGE_PAGES)
  }

  /**
   * The candle body and wick widths, in whole device pixels as TradingView sizes
   * them: the body is the bar space less a gap that shrinks as bars widen, then
   * trimmed to the wick's parity so both centre on one line. Zooming then grows a
   * body one device-pixel pair at a time, not a whole CSS-pixel pair.
   */
  private _calcOptimalBarSpace (): void {
    this._pixelRatio = windowPixelRatio()
    const pixelRatio = this._pixelRatio
    const specialBarSpace = 4
    const ratio = 1 - BAR_GAP_RATIO * Math.atan(Math.max(specialBarSpace, this._barSpace) - specialBarSpace) / (Math.PI * 0.5)
    const wick = Math.max(1, Math.floor(pixelRatio))
    let body = Math.max(wick, Math.min(Math.floor(this._barSpace * ratio * pixelRatio), Math.floor(this._barSpace * pixelRatio)))
    if (body > wick && body % 2 !== wick % 2) {
      --body
    }
    this._gapBarSpace = body / pixelRatio
    this._halfGapBarSpace = Math.floor(body / 2) / pixelRatio
    this._wickSpace = wick / pixelRatio
    this._halfWickSpace = Math.floor(wick / 2) / pixelRatio
  }

  private _adjustVisibleRange (): void {
    // The ratio changes when the window moves to another screen or the page is
    // zoomed; picking that up here, on the next scroll, zoom, resize or data
    // change, also re-sizes the candle bodies for the new pixel grid.
    if (windowPixelRatio() !== this._pixelRatio) {
      this._calcOptimalBarSpace()
    }
    const totalBarCount = this._dataList.length
    const visibleBarCount = this._totalBarSpace / this._barSpace

    let leftMinVisibleBarCount = 0
    let rightMinVisibleBarCount = 0

    if (this._scrollLimitRole === 'distance') {
      leftMinVisibleBarCount = (this._totalBarSpace - this._maxOffsetDistance.right) / this._barSpace
      rightMinVisibleBarCount = (this._totalBarSpace - this._maxOffsetDistance.left) / this._barSpace
    } else {
      leftMinVisibleBarCount = this._minVisibleBarCount.left
      rightMinVisibleBarCount = this._minVisibleBarCount.right
    }

    leftMinVisibleBarCount = Math.max(0, leftMinVisibleBarCount)
    rightMinVisibleBarCount = Math.max(0, rightMinVisibleBarCount)

    // Nothing to fit the scroll position to before the chart has a width, as
    // when its data loads while its container is hidden.
    if (this._totalBarSpace > 0) {
      const maxRightOffsetBarCount = visibleBarCount - Math.min(leftMinVisibleBarCount, totalBarCount)
      if (this._lastBarRightSideDiffBarCount > maxRightOffsetBarCount) {
        this._lastBarRightSideDiffBarCount = maxRightOffsetBarCount
      }

      const minRightOffsetBarCount = -totalBarCount + Math.min(rightMinVisibleBarCount, totalBarCount)
      if (this._lastBarRightSideDiffBarCount < minRightOffsetBarCount) {
        this._lastBarRightSideDiffBarCount = minRightOffsetBarCount
      }
    }

    let to = Math.round(this._lastBarRightSideDiffBarCount + totalBarCount + 0.5)
    const realTo = to
    if (to > totalBarCount) {
      to = totalBarCount
    }
    let from = Math.round(to - visibleBarCount) - 1
    if (from < 0) {
      from = 0
    }
    const realFrom = this._lastBarRightSideDiffBarCount > 0 ? Math.round(totalBarCount + this._lastBarRightSideDiffBarCount - visibleBarCount) - 1 : from
    const prevRange = this._visibleRange
    this._visibleRange = { from, to, realFrom, realTo }
    if (prevRange.from !== from || prevRange.to !== to || prevRange.realFrom !== realFrom || prevRange.realTo !== realTo) {
      this.executeAction('onVisibleRangeChange', this._visibleRange)
    }
    this._visibleRangeDataList = []
    this._visibleRangeHighLowPrice = [
      { x: 0, price: Number.MIN_SAFE_INTEGER },
      { x: 0, price: Number.MAX_SAFE_INTEGER }
    ]
    for (let i = realFrom; i < realTo; i++) {
      const kLineData = this._dataList[i]
      const x = this.dataIndexToCoordinate(i)
      this._visibleRangeDataList.push({
        dataIndex: i,
        x,
        data: {
          prev: this._dataList[i - 1] ?? kLineData,
          current: kLineData,
          next: this._dataList[i + 1] ?? kLineData
        }
      })
      if (isValid(kLineData)) {
        if (this._visibleRangeHighLowPrice[0].price < kLineData.high) {
          this._visibleRangeHighLowPrice[0].price = kLineData.high
          this._visibleRangeHighLowPrice[0].x = x
        }
        if (this._visibleRangeHighLowPrice[1].price > kLineData.low) {
          this._visibleRangeHighLowPrice[1].price = kLineData.low
          this._visibleRangeHighLowPrice[1].x = x
        }
      }
    }
    // More processing and loading, more loading if there are callback methods and no data is being loaded
    if (from === 0) {
      if (this._dataLoadMore.forward) {
        this._processDataLoad('forward')
      }
    } else if (to === totalBarCount) {
      if (this._dataLoadMore.backward) {
        this._processDataLoad('backward')
      }
    }
  }

  private _processDataLoad (type: DataLoadType): void {
    if (!this._loading && isValid(this._dataLoader) && isValid(this._symbol) && isValid(this._period)) {
      this._loading = true
      let loadGen = 0
      if (type === 'init') {
        this._initLoadInFlight = true
        loadGen = ++this._initLoadGeneration
      }
      const params: DataLoaderGetBarsParams = {
        type,
        symbol: this._symbol,
        period: this._period,
        timestamp: null,
        callback: (data: KLineData[], more?: DataLoadMore) => {
          if (type === 'init' && loadGen !== this._initLoadGeneration) {
            // Superseded by a newer init-load; drop this callback entirely.
            return
          }
          this._loading = false
          this._addData(data, type, more)
          if (type === 'init' && this._replayEngine?.isInReplay() !== true) {
            this._dataLoader?.subscribeBar?.({
              symbol: this._symbol!,
              period: this._period!,
              callback: (data: KLineData) => {
                this._addData(data, 'update')
              }
            })
          }
          if (type === 'init') {
            this._replayEngine?.notifyInitComplete()
          }
        }
      }
      switch (type) {
        case 'init': {
          // In replay mode, fetch history ending at the current cursor position
          if (this._replayEngine?.isInReplay() === true) {
            params.timestamp = this._replayEngine.getCurrentTimeLimit()
          }
          break
        }
        case 'backward': {
          params.timestamp = this._dataList[this._dataList.length - 1]?.timestamp ?? null
          break
        }
        case 'forward': {
          params.timestamp = this._dataList[0]?.timestamp ?? null
          break
        }
        default: {
          break
        }
      }
      void this._dataLoader.getBars(params)
    } else if (type === 'init') {
      // Nothing is actually going to load (no data loader configured yet,
      // already loading, ...) — don't leave overlays hidden forever waiting
      // for an init that never resolves.
      this._setPeriodSwitchPending(false)
    }
  }

  private _processDataUnsubscribe (): void {
    if (isValid(this._dataLoader) && isValid(this._symbol) && isValid(this._period)) {
      this._dataLoader.unsubscribeBar?.({
        symbol: this._symbol,
        period: this._period
      })
    }
  }

  resetData (fn?: () => void): void {
    this._processDataUnsubscribe()
    fn?.()
    this._loading = false
    this._processDataLoad('init')
  }

  // ---------------------------------------------------------------------------
  // Replay engine accessor
  // ---------------------------------------------------------------------------

  getReplayEngine (): Nullable<ReplayEngine> {
    return this._replayEngine
  }

  getBarSpace (): BarSpace {
    return {
      bar: this._barSpace,
      halfBar: this._barSpace / 2,
      gapBar: this._gapBarSpace,
      halfGapBar: this._halfGapBarSpace,
      wick: this._wickSpace,
      halfWick: this._halfWickSpace
    }
  }

  setBarSpaceLimit (limit: Partial<BarSpaceLimit>): void {
    if (isValid(limit.min) && isNumber(limit.min)) {
      this._barSpaceLimit.min = Math.max(0, limit.min)
    }
    if (isValid(limit.max) && isNumber(limit.max)) {
      this._barSpaceLimit.max = Math.max(this._barSpaceLimit.min, limit.max)
    }
  }

  getBarSpaceLimit (): BarSpaceLimit {
    return { ...this._barSpaceLimit }
  }

  setBarSpace (barSpace: number, adjustBeforeFunc?: () => void): void {
    // Clamped, not refused, so a zoom reaches the limit rather than stopping a
    // step short of it. Like TradingView, a bar is never wider than half the
    // chart.
    const max = this._totalBarSpace > 0 ? Math.min(this._barSpaceLimit.max, this._totalBarSpace / 2) : this._barSpaceLimit.max
    const clamped = Math.min(Math.max(barSpace, this._barSpaceLimit.min), Math.max(max, this._barSpaceLimit.min))
    if (!Number.isFinite(clamped) || this._barSpace === clamped) {
      return
    }
    this._barSpace = clamped
    this._calcOptimalBarSpace()
    adjustBeforeFunc?.()
    this._adjustVisibleRange()
    this.setCrosshair(this._crosshair, { notInvalidate: true })
    this._chart.layout({
      measureWidth: true,
      update: true,
      buildYAxisTick: true,
      cacheYAxisWidth: true
    })
  }

  getTotalBarSpace (): number {
    return this._totalBarSpace
  }

  setTotalBarSpace (totalSpace: number): void {
    // A chart in a hidden container (`display: none` on an inactive tab) has no
    // room for bars: 0 less the price axis. Keep the last real width, so the
    // scroll position is still there when the chart is shown again.
    if (totalSpace <= 0) return
    if (this._totalBarSpace !== totalSpace) {
      this._totalBarSpace = totalSpace
      this._adjustVisibleRange()
      this.setCrosshair(this._crosshair, { notInvalidate: true })
    }
  }

  setOffsetRightDistance (distance: number, isUpdate?: boolean): this {
    this._offsetRightDistance = this._scrollLimitRole === 'distance' ? Math.min(this._maxOffsetDistance.right, distance) : distance
    this._lastBarRightSideDiffBarCount = this._offsetRightDistance / this._barSpace
    if (isUpdate ?? false) {
      this._adjustVisibleRange()
      this.setCrosshair(this._crosshair, { notInvalidate: true })
      this._chart.layout({
        measureWidth: true,
        update: true,
        buildYAxisTick: true,
        cacheYAxisWidth: true
      })
    }
    return this
  }

  getInitialOffsetRightDistance (): number {
    return this._offsetRightDistance
  }

  getOffsetRightDistance (): number {
    return Math.max(0, this._lastBarRightSideDiffBarCount * this._barSpace)
  }

  getLastBarRightSideDiffBarCount (): number {
    return this._lastBarRightSideDiffBarCount
  }

  setLastBarRightSideDiffBarCount (barCount: number): void {
    this._lastBarRightSideDiffBarCount = barCount
  }

  setMaxOffsetLeftDistance (distance: number): void {
    this._scrollLimitRole = 'distance'
    this._maxOffsetDistance.left = distance
  }

  setMaxOffsetRightDistance (distance: number): void {
    this._scrollLimitRole = 'distance'
    this._maxOffsetDistance.right = distance
  }

  setLeftMinVisibleBarCount (barCount: number): void {
    this._scrollLimitRole = 'bar_count'
    this._minVisibleBarCount.left = barCount
  }

  setRightMinVisibleBarCount (barCount: number): void {
    this._scrollLimitRole = 'bar_count'
    this._minVisibleBarCount.right = barCount
  }

  getVisibleRange (): VisibleRange {
    return this._visibleRange
  }

  startScroll (): void {
    this._startLastBarRightSideDiffBarCount = this._lastBarRightSideDiffBarCount
  }

  scroll (distance: number): void {
    if (!this._scrollEnabled) {
      return
    }
    const distanceBarCount = distance / this._barSpace
    const prevLastBarRightSideDistance = this._lastBarRightSideDiffBarCount * this._barSpace
    this._lastBarRightSideDiffBarCount = this._startLastBarRightSideDiffBarCount - distanceBarCount
    this._adjustVisibleRange()
    this.setCrosshair(this._crosshair, { notInvalidate: true })
    this._chart.layout({
      measureWidth: true,
      update: true,
      buildYAxisTick: true,
      cacheYAxisWidth: true
    })
    const realDistance = Math.round(
      prevLastBarRightSideDistance - this._lastBarRightSideDiffBarCount * this._barSpace
    )
    if (realDistance !== 0) {
      this.executeAction('onScroll', { distance: realDistance })
    }
  }

  getDataByDataIndex (dataIndex: number): Nullable<KLineData> {
    return this._dataList[dataIndex] ?? null
  }

  coordinateToFloatIndex (x: number): number {
    const dataCount = this._dataList.length
    const deltaFromRight = (this._totalBarSpace - x) / this._barSpace
    const index = dataCount + this._lastBarRightSideDiffBarCount - deltaFromRight
    return Math.round(index * 1000000) / 1000000
  }

  dataIndexToTimestamp (dataIndex: number): Nullable<number> {
    const length = this._dataList.length
    if (length === 0) {
      return null
    }
    const data = this.getDataByDataIndex(dataIndex)
    if (isValid(data)) {
      return data.timestamp
    }
    if (isValid(this._period)) {
      const lastIndex = length - 1
      let referenceTimestamp: Nullable<number | null> = null
      let diff = 0
      if (dataIndex > lastIndex) {
        referenceTimestamp = this._dataList[lastIndex].timestamp
        diff = dataIndex - lastIndex
      } else if (dataIndex < 0) {
        referenceTimestamp = this._dataList[0].timestamp
        diff = dataIndex
      }
      if (isNumber(referenceTimestamp)) {
        const { type, span } = this._period
        switch (type) {
          case 'second': {
            return referenceTimestamp + span * 1000 * diff
          }
          case 'minute': {
            return referenceTimestamp + span * 60 * 1000 * diff
          }
          case 'hour': {
            return referenceTimestamp + span * 60 * 60 * 1000 * diff
          }
          case 'day': {
            return referenceTimestamp + span * 24 * 60 * 60 * 1000 * diff
          }
          case 'week': {
            return referenceTimestamp + span * 7 * 24 * 60 * 60 * 1000 * diff
          }
          case 'month': {
            const date = new Date(referenceTimestamp)
            const referenceDay = date.getDate()

            date.setDate(1)

            date.setMonth(date.getMonth() + span * diff)
            const lastDayOfTargetMonth = new Date(
              date.getFullYear(),
              date.getMonth() + 1,
              0
            ).getDate()
            date.setDate(Math.min(referenceDay, lastDayOfTargetMonth))
            return date.getTime()
          }
          case 'year': {
            const date = new Date(referenceTimestamp)
            date.setFullYear(date.getFullYear() + span * diff)
            return date.getTime()
          }
        }
      }
    }
    return null
  }

  timestampToDataIndex (timestamp: number): number {
    const length = this._dataList.length
    if (length === 0) {
      return 0
    }
    if (isValid(this._period)) {
      let referenceTimestamp: Nullable<number | null> = null
      let baseDataIndex = 0

      const lastIndex = length - 1
      const lastTimestamp = this._dataList[lastIndex].timestamp
      if (timestamp > lastTimestamp) {
        referenceTimestamp = lastTimestamp
        baseDataIndex = lastIndex
      }
      const firstTimestamp = this._dataList[0].timestamp
      if (timestamp < firstTimestamp) {
        referenceTimestamp = firstTimestamp
        baseDataIndex = 0
      }
      if (isNumber(referenceTimestamp)) {
        const { type, span } = this._period
        switch (type) {
          case 'second': {
            return baseDataIndex + Math.floor((timestamp - referenceTimestamp) / (span * 1000))
          }
          case 'minute': {
            return baseDataIndex + Math.floor((timestamp - referenceTimestamp) / (span * 60 * 1000))
          }
          case 'hour': {
            return baseDataIndex + Math.floor((timestamp - referenceTimestamp) / (span * 60 * 60 * 1000))
          }
          case 'day': {
            return baseDataIndex + Math.floor((timestamp - referenceTimestamp) / (span * 24 * 60 * 60 * 1000))
          }
          case 'week': {
            return baseDataIndex + Math.floor((timestamp - referenceTimestamp) / (span * 7 * 24 * 60 * 60 * 1000))
          }
          case 'month': {
            const referenceDate = new Date(referenceTimestamp)
            const currentDate = new Date(timestamp)
            const referenceYear = referenceDate.getFullYear()
            const currentYear = currentDate.getFullYear()
            const referenceMonth = referenceDate.getMonth()
            const currentMonth = currentDate.getMonth()
            return baseDataIndex + Math.floor(((currentYear - referenceYear) * 12 + (currentMonth - referenceMonth)) / span)
          }
          case 'year': {
            const referenceYear = new Date(referenceTimestamp).getFullYear()
            const currentYear = new Date(timestamp).getFullYear()
            return baseDataIndex + Math.floor((currentYear - referenceYear) / span)
          }
        }
      }
    }
    return binarySearchNearest(this._dataList, 'timestamp', timestamp)
  }

  dataIndexToCoordinate (dataIndex: number): number {
    // Rounded to device pixels, not CSS pixels (as TradingView does): with a
    // fractional bar space two neighbouring gaps can differ by one device pixel,
    // half of what whole-CSS-pixel rounding gave on a 2x screen, and zoom stays continuous.
    const ratio = this._pixelRatio
    const dataCount = this._dataList.length
    const deltaFromRight = dataCount + this._lastBarRightSideDiffBarCount - dataIndex
    return Math.round((this._totalBarSpace - (deltaFromRight - 0.5) * this._barSpace) * ratio) / ratio
  }

  coordinateToDataIndex (x: number): number {
    return Math.ceil(this.coordinateToFloatIndex(x)) - 1
  }

  /**
   * Converts a float data index to an interpolated timestamp.
   * This allows sub-bar precision for smooth freehand drawings.
   * Supports extrapolation beyond the data range (drawing in the "future").
   * @param floatIndex - A floating point index (e.g., 42.75)
   * @returns An interpolated timestamp between two bars
   */
  floatIndexToTimestamp (floatIndex: number): Nullable<number> {
    const length = this._dataList.length
    if (length === 0) {
      return null
    }

    const lastIndex = length - 1

    // Handle float index beyond the last bar (extrapolate into the future)
    if (floatIndex > lastIndex && length >= 2) {
      const lastTimestamp = this._dataList[lastIndex].timestamp
      const secondLastTimestamp = this._dataList[lastIndex - 1].timestamp
      const barDuration = lastTimestamp - secondLastTimestamp
      if (barDuration > 0) {
        const barsBeyondLast = floatIndex - lastIndex
        return Math.round(lastTimestamp + barsBeyondLast * barDuration)
      }
    }

    // Handle float index before the first bar (extrapolate into the past)
    if (floatIndex < 0 && length >= 2) {
      const firstTimestamp = this._dataList[0].timestamp
      const secondTimestamp = this._dataList[1].timestamp
      const barDuration = secondTimestamp - firstTimestamp
      if (barDuration > 0) {
        return Math.round(firstTimestamp + floatIndex * barDuration)
      }
    }

    // Normal case: interpolate between two bars within the data range
    const intIndex = Math.floor(floatIndex)
    const fraction = floatIndex - intIndex

    // Get timestamp at the integer index
    const timestampAtInt = this.dataIndexToTimestamp(intIndex)

    // If no fractional part, return the integer timestamp
    if (fraction === 0 || !isNumber(timestampAtInt)) {
      return timestampAtInt
    }

    // Get timestamp at the next index for interpolation
    const timestampAtNext = this.dataIndexToTimestamp(intIndex + 1)

    if (isNumber(timestampAtNext)) {
      // Linear interpolation between the two timestamps
      return Math.round(timestampAtInt + (timestampAtNext - timestampAtInt) * fraction)
    }

    return timestampAtInt
  }

  /**
   * Converts a precise timestamp to a float data index.
   * This preserves sub-bar precision for smooth freehand drawings across timeframe changes.
   * Supports extrapolation beyond the data range (drawing in the "future").
   * @param timestamp - A precise timestamp (possibly between or beyond bars)
   * @returns A floating point index representing the exact position
   */
  timestampToFloatIndex (timestamp: number): number {
    const length = this._dataList.length
    if (length === 0) {
      return 0
    }

    const firstTimestamp = this._dataList[0].timestamp
    const lastTimestamp = this._dataList[length - 1].timestamp

    // Handle timestamp beyond the last bar (drawing in the "future")
    if (timestamp > lastTimestamp && length >= 2) {
      // Calculate average bar duration from the last two bars
      const secondLastTimestamp = this._dataList[length - 2].timestamp
      const barDuration = lastTimestamp - secondLastTimestamp
      if (barDuration > 0) {
        const timeBeyondLast = timestamp - lastTimestamp
        const barsBeyond = timeBeyondLast / barDuration
        return length - 1 + barsBeyond
      }
    }

    // Handle timestamp before the first bar
    if (timestamp < firstTimestamp && length >= 2) {
      const secondTimestamp = this._dataList[1].timestamp
      const barDuration = secondTimestamp - firstTimestamp
      if (barDuration > 0) {
        const timeBeforeFirst = firstTimestamp - timestamp
        const barsBefore = timeBeforeFirst / barDuration
        return -barsBefore
      }
    }

    // Find the floor bar index using binary search
    // We need the bar where barTimestamp <= timestamp < nextBarTimestamp
    let left = 0
    let right = length - 1
    let floorIndex = 0

    while (left <= right) {
      const mid = Math.floor((left + right) / 2)
      const midTimestamp = this._dataList[mid].timestamp

      if (midTimestamp <= timestamp) {
        floorIndex = mid
        left = mid + 1
      } else {
        right = mid - 1
      }
    }

    // Get the floor bar and the next bar for interpolation
    const dataAtFloor = this._dataList[floorIndex]
    const dataAtNext = floorIndex + 1 < length ? this._dataList[floorIndex + 1] : null

    if (isValid(dataAtFloor) && isValid(dataAtNext)) {
      const timestampAtFloor = dataAtFloor.timestamp
      const timestampAtNext = dataAtNext.timestamp

      // Calculate fractional position between the two bars
      if (timestamp >= timestampAtFloor && timestampAtNext > timestampAtFloor) {
        const fraction = (timestamp - timestampAtFloor) / (timestampAtNext - timestampAtFloor)
        return floorIndex + Math.min(fraction, 1) // Clamp to max 1
      }
    }

    return floorIndex
  }

  zoom (scale: number, coordinate: Nullable<Partial<Coordinate>>, position: 'main' | 'xAxis', anchorAtCursor = false): void {
    if (!this._zoomEnabled) {
      return
    }
    const zoomCoordinate: Partial<Coordinate> = coordinate ?? { x: this._crosshair.x ?? this._totalBarSpace / 2 }

    const anchor = anchorAtCursor ? 'cursor' : this._zoomAnchor[position]
    if (anchor === 'last_bar') {
      // The bar's exact centre, not dataIndexToCoordinate's whole pixel: pinning
      // the rounded x lands the centre just across a half pixel, the next step
      // rounds the other way, and the whole chart flips a pixel back and forth.
      const lastBarX = this._totalBarSpace - (this._lastBarRightSideDiffBarCount + 0.5) * this._barSpace
      if (lastBarX >= 0 && lastBarX <= this._totalBarSpace) {
        zoomCoordinate.x = lastBarX
      }
    } else if (anchor === 'right_edge') {
      // TradingView's default (right_bar_stays_on_scroll): the bar at the right
      // edge stays there, so a gap right of the last bar scales with the zoom.
      zoomCoordinate.x = this._totalBarSpace
    }
    const x = zoomCoordinate.x!
    const floatIndex = this.coordinateToFloatIndex(x)
    const prevBarSpace = this._barSpace
    const barSpace = this._barSpace + scale * (this._barSpace / SCALE_MULTIPLIER)
    this.setBarSpace(barSpace, () => {
      this._lastBarRightSideDiffBarCount += (floatIndex - this.coordinateToFloatIndex(x))
    })
    const realScale = this._barSpace / prevBarSpace
    if (realScale !== 1) {
      this.executeAction('onZoom', { scale: realScale })
    }
  }

  setZoomEnabled (enabled: boolean): void {
    this._zoomEnabled = enabled
  }

  isZoomEnabled (): boolean {
    return this._zoomEnabled
  }

  setOverlayInteractionEnabled (enabled: boolean): void {
    if (this._overlayInteractionEnabled === enabled) return
    this._overlayInteractionEnabled = enabled
    if (!enabled && this._hoverOverlayInfo.overlay !== null) {
      // Nothing reaches the overlays any more, so no mouse-leave would clear it
      this._hoverOverlayInfo = { paneId: this._hoverOverlayInfo.paneId, overlay: null, figureType: 'none', figureIndex: -1, figure: null }
      this._chart.updatePane(UpdateLevel.Overlay)
    }
  }

  isOverlayInteractionEnabled (): boolean {
    return this._overlayInteractionEnabled
  }

  setZoomAnchor (anchor: ZoomAnchorType | Partial<ZoomAnchor>): void {
    if (isString(anchor)) {
      this._zoomAnchor.main = anchor
      this._zoomAnchor.xAxis = anchor
    } else {
      if (isString(anchor.main)) {
        this._zoomAnchor.main = anchor.main
      }
      if (isString(anchor.xAxis)) {
        this._zoomAnchor.xAxis = anchor.xAxis
      }
    }
  }

  getZoomAnchor (): ZoomAnchor {
    return { ...this._zoomAnchor }
  }

  setScrollEnabled (enabled: boolean): void {
    this._scrollEnabled = enabled
  }

  isScrollEnabled (): boolean {
    return this._scrollEnabled
  }

  setBarColorResolver (resolver: Nullable<(data: KLineData) => Nullable<string>>): void {
    this._barColorResolver = resolver
    this._chart.updatePane(UpdateLevel.Main, PaneIdConstants.CANDLE)
  }

  setOverlayVisibilityResolver (resolver: Nullable<(overlay: Overlay) => boolean>): void {
    this._overlayVisibilityResolver = resolver
    this._chart.updatePane(UpdateLevel.Overlay)
  }

  /** The overlay's `visible`, and the host's resolver if it set one. */
  isOverlayShown (overlay: Overlay): boolean {
    return overlay.visible && (this._overlayVisibilityResolver?.(overlay) ?? true)
  }

  getBarColor (data: KLineData): Nullable<string> {
    return this._barColorResolver?.(data) ?? null
  }

  setFootprintResolver (resolver: Nullable<(data: KLineData) => Nullable<FootprintBarData>>): void {
    this._footprintResolver = resolver
    this._chart.updatePane(UpdateLevel.Main, PaneIdConstants.CANDLE)
  }

  getFootprint (data: KLineData): Nullable<FootprintBarData> {
    return this._footprintResolver?.(data) ?? null
  }

  setCrosshair (
    crosshair?: Nullable<Crosshair>,
    options?: { notInvalidate?: boolean, notExecuteAction?: boolean, forceInvalidate?: boolean, anchor?: boolean }
  ): void {
    const { notInvalidate, notExecuteAction, forceInvalidate, anchor } = options ?? {}
    const cr = crosshair ?? {}
    // Re-applying the current crosshair (after a zoom or a data load) keeps
    // its pin; any other crosshair replaces it.
    if (crosshair !== this._crosshair && !(anchor ?? false)) {
      this._crosshairAnchor = null
    }
    let realDataIndex = 0
    let dataIndex = 0
    if (isNumber(cr.x)) {
      realDataIndex = this.coordinateToDataIndex(cr.x)
      if (realDataIndex < 0) {
        dataIndex = 0
      } else if (realDataIndex > this._dataList.length - 1) {
        dataIndex = this._dataList.length - 1
      } else {
        dataIndex = realDataIndex
      }
    } else {
      realDataIndex = this._dataList.length - 1
      dataIndex = realDataIndex
    }
    const kLineData: Nullable<KLineData> = this._dataList[dataIndex]
    const realX = this.dataIndexToCoordinate(realDataIndex)

    // ALTD-1915.13 tail — magnet snap. `weak` pulls X to the
    // bar centre; `strong` also drags Y to the nearest OHLC on
    // the candle pane. Applied before the crosshair snapshot so
    // downstream views (line + tooltip) see the snapped
    // coordinates.
    let magnetX: Nullable<number> = null
    let magnetY: Nullable<number> = null
    if (this._magnetMode !== 'normal' && isNumber(cr.x)) {
      magnetX = realX
      if (
        this._magnetMode === 'strong' &&
        isNumber(cr.y) &&
        isValid(kLineData) &&
        cr.paneId === PaneIdConstants.CANDLE
      ) {
        // `getDrawPaneById` + `getAxisComponent` live on the
        // ChartImp/DrawPane concrete classes; the Store only
        // holds a `Chart` interface reference so the cast is
        // needed. Chart lookups on missing panes return
        // Nullable, so the optional-chain guards below cover
        // the runtime miss.
        interface DrawPaneLike { getAxisComponent: () => { convertToPixel: (value: number) => number } }
        interface ChartLike { getDrawPaneById: (id: string) => DrawPaneLike | null }
        const pane = (this._chart as unknown as ChartLike).getDrawPaneById(cr.paneId)
        const axis = pane?.getAxisComponent()
        if (axis != null) {
          const prices = [kLineData.open, kLineData.high, kLineData.low, kLineData.close]
          let nearest = cr.y
          let minDist = Infinity
          for (const p of prices) {
            if (!isNumber(p)) continue
            const py = axis.convertToPixel(p)
            if (isNumber(py)) {
              const d = Math.abs(py - cr.y)
              if (d < minDist) {
                minDist = d
                nearest = py
              }
            }
          }
          magnetY = nearest
        }
      }
    }

    const prevCrosshair = { x: this._crosshair.x, y: this._crosshair.y, paneId: this._crosshair.paneId }
    this._crosshair = {
      ...cr,
      ...(magnetX != null ? { x: magnetX } : {}),
      ...(magnetY != null ? { y: magnetY } : {}),
      realX,
      kLineData,
      realDataIndex,
      dataIndex,
      timestamp: this.dataIndexToTimestamp(realDataIndex) ?? undefined
    }
    if (
      prevCrosshair.x !== cr.x ||
      prevCrosshair.y !== cr.y ||
      prevCrosshair.paneId !== cr.paneId ||
      (forceInvalidate ?? false)
    ) {
      if (isValid(kLineData) && !(notExecuteAction ?? false) && this.hasAction('onCrosshairChange') && isString(this._crosshair.paneId)) {
        // The resolved bar (kLineData, dataIndex, timestamp) with the pointer's
        // own x/y: the raw input carries no bar, so a legend listening here
        // could only ever show the last one, and the resolved x/y may be
        // magnet-snapped.
        this.executeAction('onCrosshairChange', { ...this._crosshair, ...cr })
      } else if (!(notExecuteAction ?? false) && this.hasAction('onCrosshairChange') && isString(prevCrosshair.paneId) && !isString(cr.paneId)) {
        // Cleared (the pointer left the pane, or moved onto an axis): say so,
        // with no position and no bar. Without it a listener that follows the
        // crosshair (a cursor button, a legend) is left showing the last one.
        this.executeAction('onCrosshairChange', {})
      }
      if (!(notInvalidate ?? false)) {
        this._chart.updatePane(UpdateLevel.Overlay)
      }
    }
  }

  getCrosshair (): Crosshair {
    return this._crosshair
  }

  /**
   * Shows the crosshair at `crosshair` and pins it to the time and value
   * there: a later zoom, scroll or price-scale change keeps it on them.
   */
  setAnchoredCrosshair (crosshair: Crosshair, options?: { notInvalidate?: boolean }): void {
    const { x, y, paneId } = crosshair
    const axis = isString(paneId) ? this._yAxisOf(paneId) : null
    this.setCrosshair(crosshair, { ...options, anchor: true })
    const timestamp = isNumber(x) ? this.floatIndexToTimestamp(this.coordinateToFloatIndex(x)) : null
    this._crosshairAnchor = isNumber(timestamp) && isNumber(y) && axis !== null && isString(paneId)
      ? { timestamp, value: axis.convertFromPixel(y), paneId }
      : null
  }

  /**
   * Moves a pinned crosshair back onto its time and value, once the axes have
   * their new scale. Called by the chart's layout.
   */
  reanchorCrosshair (options?: { notInvalidate?: boolean }): void {
    const anchor = this._crosshairAnchor
    if (anchor === null || this._dataList.length === 0) return
    const axis = this._yAxisOf(anchor.paneId)
    if (axis === null) return
    // A float index runs from a bar's left edge; dataIndexToCoordinate gives bar centres.
    const x = this.dataIndexToCoordinate(this.timestampToFloatIndex(anchor.timestamp) - 0.5)
    const y = axis.convertToPixel(anchor.value)
    if (!isNumber(x) || !isNumber(y)) return
    this.setCrosshair({ x, y, paneId: anchor.paneId }, { ...options, anchor: true })
  }

  private _yAxisOf (paneId: string): Nullable<{ convertToPixel: (value: number) => number, convertFromPixel: (px: number) => number }> {
    interface DrawPaneLike { getAxisComponent: () => { convertToPixel: (value: number) => number, convertFromPixel: (px: number) => number } }
    interface ChartLike { getDrawPaneById: (id: string) => DrawPaneLike | null }
    return (this._chart as unknown as ChartLike).getDrawPaneById(paneId)?.getAxisComponent() ?? null
  }

  /**
   * ALTD-1915.13 tail — magnet mode setter. `weak` snaps the
   * crosshair X to the nearest bar centre; `strong` also snaps
   * Y to the nearest OHLC on the candle pane. Re-invokes
   * `setCrosshair` so the current cursor position picks up the
   * new snap without waiting for the next mouse event.
   */
  setMagnetMode (mode: 'normal' | 'weak' | 'strong'): void {
    if (this._magnetMode === mode) return
    this._magnetMode = mode
    this.setCrosshair(this._crosshair, { forceInvalidate: true })
  }

  getMagnetMode (): 'normal' | 'weak' | 'strong' {
    return this._magnetMode
  }

  getPreferredMagnetMode (): Exclude<OverlayMode, 'normal'> {
    return this._preferredMagnetMode
  }

  /**
   * ALTD-1915.5 tail — toggle the seconds-in-x-axis format. Pure
   * state mutation; the caller (Chart.setShowSeconds) is expected
   * to run the `_setOptions` layout pass so the x-axis tick cache
   * gets invalidated and the new format string is picked up.
   */
  setShowSeconds (show: boolean): void {
    this._showSeconds = show
  }

  getShowSeconds (): boolean {
    return this._showSeconds
  }

  executeAction (type: ActionType, data?: unknown): void {
    this._actions.get(type)?.execute(data)
  }

  subscribeAction (type: ActionType, callback: ActionCallback): void {
    if (!this._actions.has(type)) {
      this._actions.set(type, new Action())
    }
    this._actions.get(type)?.subscribe(callback)
  }

  unsubscribeAction (type: ActionType, callback?: ActionCallback): void {
    const action = this._actions.get(type)
    if (isValid(action)) {
      action.unsubscribe(callback)
      if (action.isEmpty()) {
        this._actions.delete(type)
      }
    }
  }

  hasAction (type: ActionType): boolean {
    const action = this._actions.get(type)
    return isValid(action) && !action.isEmpty()
  }

  private _sortIndicators (paneId?: string): void {
    if (isString(paneId)) {
      this._indicators.get(paneId)?.sort((i1, i2) => i1.zLevel - i2.zLevel)
    } else {
      this._indicators.forEach(paneIndicators => {
        paneIndicators.sort((i1, i2) => i1.zLevel - i2.zLevel)
      })
    }
  }

  private _calcIndicator (data: IndicatorImp | IndicatorImp[]): void {
    let indicators: IndicatorImp[] = []
    indicators = indicators.concat(data)
    if (indicators.length > 0) {
      const tasks: Record<string, Promise<unknown>> = {}
      indicators.forEach(indicator => {
        tasks[indicator.id] = indicator.calcImp(this._dataList)
      })
      this._taskScheduler.add(tasks)
    }
  }

  addIndicator (create: PickRequired<IndicatorCreate, 'id' | 'name'>, paneId: string, isStack: boolean): boolean {
    const { name } = create
    const filterIndicators = this.getIndicatorsByFilter(create)
    if (filterIndicators.length > 0) {
      return false
    }
    let paneIndicators = this.getIndicatorsByPaneId(paneId)
    const IndicatorClazz = getIndicatorClass(name)!
    const indicator = new IndicatorClazz()

    this._synchronizeIndicatorSeriesPrecision(indicator)
    indicator.paneId = paneId
    indicator.override(create)
    if (!isStack) {
      this.removeIndicator({ paneId })
      paneIndicators = []
    }
    paneIndicators.push(indicator)
    this._indicators.set(paneId, paneIndicators)
    this._sortIndicators(paneId)
    this._calcIndicator(indicator)
    return true
  }

  getIndicatorsByPaneId (paneId: string): IndicatorImp[] {
    return this._indicators.get(paneId) ?? []
  }

  getIndicatorsByFilter (filter: IndicatorFilter): IndicatorImp[] {
    const { paneId, name, id } = filter
    const match: ((overlay: IndicatorImp) => boolean) = indicator => {
      if (isValid(id)) {
        return indicator.id === id
      }
      return !isValid(name) || indicator.name === name
    }
    let indicators: IndicatorImp[] = []
    if (isValid(paneId)) {
      indicators = indicators.concat(this.getIndicatorsByPaneId(paneId).filter(match))
    } else {
      this._indicators.forEach(paneIndicators => {
        indicators = indicators.concat(paneIndicators.filter(match))
      })
    }
    return indicators
  }

  removeIndicator (filter: IndicatorFilter): boolean {
    let removed = false
    const filterIndicators = this.getIndicatorsByFilter(filter)
    filterIndicators.forEach(indicator => {
      const paneIndicators = this.getIndicatorsByPaneId(indicator.paneId)
      const index = paneIndicators.findIndex(ins => ins.id === indicator.id)
      if (index > -1) {
        paneIndicators.splice(index, 1)
        removed = true
      }
      if (paneIndicators.length === 0) {
        this._indicators.delete(indicator.paneId)
      }
    })
    return removed
  }

  hasIndicators (paneId: string): boolean {
    return this._indicators.has(paneId)
  }

  private _synchronizeIndicatorSeriesPrecision (indicator?: IndicatorImp): void {
    if (isValid(this._symbol)) {
      const {
        pricePrecision = SymbolDefaultPrecisionConstants.PRICE,
        volumePrecision = SymbolDefaultPrecisionConstants.VOLUME
      } = this._symbol
      const synchronize: ((indicator: IndicatorImp) => void) = indicator => {
        switch (indicator.series) {
          case 'price': {
            indicator.setSeriesPrecision(pricePrecision)
            break
          }
          case 'volume': {
            indicator.setSeriesPrecision(volumePrecision)
            break
          }
          default: { break }
        }
      }

      if (isValid(indicator)) {
        synchronize(indicator)
      } else {
        this._indicators.forEach(paneIndicators => {
          paneIndicators.forEach(indicator => {
            synchronize(indicator)
          })
        })
      }
    }
  }

  overrideIndicator (override: IndicatorOverride): boolean {
    let updateFlag = false
    let sortFlag = false
    let axisFlag = false
    const filterIndicators = this.getIndicatorsByFilter(override)
    filterIndicators.forEach(indicator => {
      indicator.override(override)
      axisFlag ||= indicator.axisLayoutChanged()
      const { calc, draw, sort } = indicator.shouldUpdateImp()
      if (sort) {
        sortFlag = true
      }
      if (calc) {
        this._calcIndicator(indicator)
      } else {
        if (draw) {
          updateFlag = true
        }
      }
    })

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
    if (sortFlag) {
      this._sortIndicators()
    }
    // The axes follow the indicators: which one an indicator sits on, whether
    // it is shown, how it is rebased and its precision all change what they
    // span and how wide they are, so they are rebuilt, not only repainted.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
    if (axisFlag) {
      this._chart.layout({
        measureWidth: true,
        update: true,
        buildYAxisTick: true,
        forceBuildYAxisTick: true
      })
      return true
    }
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
    if (updateFlag) {
      this._chart.layout({ update: true })
      return true
    }
    return false
  }

  /**
   * Force recalculation of indicators matching the filter.
   * Clears existing results first to prevent stale data from being rendered.
   */
  recalcIndicator (filter: IndicatorFilter): void {
    const indicators = this.getIndicatorsByFilter(filter)
    if (indicators.length > 0) {
      // Clear existing results to prevent stale data flickering
      indicators.forEach(indicator => {
        indicator.result = []
      })
      // Force immediate synchronous redraw with cleared data before async calc starts
      this._chart.updatePane(UpdateLevel.All)
      this._calcIndicator(indicators)
    }
  }

  /**
   * Clear indicator results without recalculating.
   * Use this when you want to clear stale data but will trigger recalc later.
   */
  clearIndicatorResults (filter: IndicatorFilter): void {
    const indicators = this.getIndicatorsByFilter(filter)
    indicators.forEach(indicator => {
      indicator.result = []
    })
    if (indicators.length > 0) {
      this._chart.updatePane(UpdateLevel.All)
    }
  }

  getOverlaysByFilter (filter: OverlayFilter): OverlayImp[] {
    const { id, groupId, paneId, name } = filter
    const match: ((overlay: OverlayImp) => boolean) = overlay => {
      if (isValid(id)) {
        return overlay.id === id
      } else {
        if (isValid(groupId)) {
          return overlay.groupId === groupId && (!isValid(name) || overlay.name === name)
        }
      }
      return !isValid(name) || overlay.name === name
    }

    let overlays: OverlayImp[] = []
    if (isValid(id)) {
      // ids are globally unique, so at most one overlay can match — stop scanning as
      // soon as it is found instead of filtering (and concatenating) every pane's array
      if (isValid(paneId)) {
        const overlay = this.getOverlaysByPaneId(paneId).find(match)
        if (isValid(overlay)) {
          overlays.push(overlay)
        }
      } else {
        for (const paneOverlays of this._overlays.values()) {
          const overlay = paneOverlays.find(match)
          if (isValid(overlay)) {
            overlays.push(overlay)
            break
          }
        }
      }
    } else if (isValid(paneId)) {
      overlays = overlays.concat(this.getOverlaysByPaneId(paneId).filter(match))
    } else {
      this._overlays.forEach(paneOverlays => {
        overlays = overlays.concat(paneOverlays.filter(match))
      })
    }
    const progressOverlay = this._progressOverlayInfo?.overlay
    if (isValid(progressOverlay) && match(progressOverlay)) {
      overlays.push(progressOverlay)
    }
    return overlays
  }

  /**
   * The overlays outside `paneId` that run through every pane (`spansPanes`):
   * what that pane paints and hit-tests beside its own.
   */
  getSpanningOverlays (exceptPaneId: string): OverlayImp[] {
    const out: OverlayImp[] = []
    this._overlays.forEach((paneOverlays, paneId) => {
      if (paneId === exceptPaneId) return
      for (const overlay of paneOverlays) {
        if (overlaySpansPanes(overlay)) out.push(overlay)
      }
    })
    return out
  }

  /**
   * Repaint the overlays of `paneIds` after `overlays` changed there: every
   * pane when one of them spans panes, since each pane draws it.
   */
  private _repaintOverlayPanes (paneIds: string[], overlays: OverlayImp[]): void {
    if (overlays.some(overlaySpansPanes)) {
      this._chart.updatePane(UpdateLevel.Overlay)
      return
    }
    paneIds.forEach(paneId => {
      this._chart.updatePane(UpdateLevel.Overlay, paneId)
    })
    this._chart.updatePane(UpdateLevel.Overlay, PaneIdConstants.X_AXIS)
  }

  getOverlaysByPaneId (paneId?: string): OverlayImp[] {
    if (!isString(paneId)) {
      let overlays: OverlayImp[] = []
      this._overlays.forEach(paneOverlays => {
        overlays = overlays.concat(paneOverlays)
      })
      return overlays
    }
    return this._overlays.get(paneId) ?? []
  }

  private _sortOverlays (paneId?: string): void {
    // Hover is a sort key, not a zLevel override, so the drawing's chosen
    // zLevel is never clobbered while it's hovered.
    const hoverId = this._hoverOverlayInfo.overlay?.id
    const compare = (o1: OverlayImp, o2: OverlayImp): number => {
      const hoverDiff = Number(o1.id === hoverId) - Number(o2.id === hoverId)
      return hoverDiff !== 0 ? hoverDiff : o1.zLevel - o2.zLevel
    }
    if (isString(paneId)) {
      this._overlays.get(paneId)?.sort(compare)
    } else {
      this._overlays.forEach(paneOverlays => {
        paneOverlays.sort(compare)
      })
    }
  }

  addOverlays (os: OverlayCreate[], appointPaneFlags: boolean[]): Array<Nullable<string>> {
    const updatePaneIds: string[] = []
    const ids = os.map((create, index) => {
      if (isValid(create.id)) {
        let findOverlay: Nullable<OverlayImp> = null
        for (const item of this._overlays) {
          const overlays = item[1]
          const overlay = overlays.find(o => o.id === create.id)
          if (isValid(overlay)) {
            findOverlay = overlay
            break
          }
        }
        if (isValid(findOverlay)) {
          return create.id
        }
      }
      const OverlayClazz = getOverlayInnerClass(create.name)
      if (isValid(OverlayClazz)) {
        const id = create.id ?? createId(OVERLAY_ID_PREFIX)
        const overlay = new OverlayClazz()
        const paneId = create.paneId ?? PaneIdConstants.CANDLE
        // The overlay knows the pane it is filed under: override, remove and
        // the panes it runs through (`spansPanes`) all go by `overlay.paneId`.
        create.paneId = paneId
        create.id = id
        create.groupId ??= id
        const zLevel = this.getOverlaysByPaneId(paneId).length
        create.zLevel ??= zLevel
        overlay.override(create)
        if (!updatePaneIds.includes(paneId)) {
          updatePaneIds.push(paneId)
        }
        if (overlay.isDrawing()) {
          this._progressOverlayInfo = { paneId, overlay, appointPaneFlag: appointPaneFlags[index] }
        } else {
          if (!this._overlays.has(paneId)) {
            this._overlays.set(paneId, [])
          }
          this._overlays.get(paneId)?.push(overlay)
        }
        if (overlay.isStart()) {
          overlay.onDrawStart?.(({ overlay, chart: this._chart }))
        }
        return id
      }
      return null
    })
    if (updatePaneIds.length > 0) {
      // only the panes this call actually appended to need re-sorting — every other
      // pane's array is already sorted from prior insertions, so re-sorting it here
      // would be a no-op that still costs an O(n log n) pass
      updatePaneIds.forEach(paneId => {
        this._sortOverlays(paneId)
      })
      const added = ids.filter(isString).flatMap(id => this.getOverlaysByFilter({ id }))
      this._repaintOverlayPanes(updatePaneIds, added)
    }
    return ids
  }

  getProgressOverlayInfo (): Nullable<ProgressOverlayInfo> {
    return this._progressOverlayInfo
  }

  progressOverlayComplete (): void {
    if (this._progressOverlayInfo !== null) {
      const { overlay, paneId } = this._progressOverlayInfo
      if (!overlay.isDrawing()) {
        if (!this._overlays.has(paneId)) {
          this._overlays.set(paneId, [])
        }
        this._overlays.get(paneId)?.push(overlay)
        this._sortOverlays(paneId)
        this._progressOverlayInfo = null
      }
    }
  }

  updateProgressOverlayInfo (paneId: string, appointPaneFlag?: boolean): void {
    if (this._progressOverlayInfo !== null) {
      if (isBoolean(appointPaneFlag) && appointPaneFlag) {
        this._progressOverlayInfo.appointPaneFlag = appointPaneFlag
      }
      this._progressOverlayInfo.paneId = paneId
      this._progressOverlayInfo.overlay.override({ paneId })
    }
  }

  overrideOverlay (override: OverlayOverride): boolean {
    // Remember the magnet strength the user last chose, so the Meta/Ctrl
    // invert knows which magnet to turn ON when the current mode is
    // `normal`. The host toggles magnet through this same call, so there is
    // nothing extra for it to wire up.
    if (isValid(override.mode) && override.mode !== 'normal') {
      this._preferredMagnetMode = override.mode
    }
    let sortFlag = false
    const updatePaneIds: string[] = []
    const filterOverlays = this.getOverlaysByFilter(override)
    // One that stops spanning panes here (Extend switched off) still has to
    // come off the panes it ran through.
    const spannedBefore = filterOverlays.some(overlaySpansPanes)
    filterOverlays.forEach(overlay => {
      overlay.override(override)
      const { sort, draw } = overlay.shouldUpdate()
      if (sort) {
        sortFlag = true
      }
      if (sort || draw) {
        if (!updatePaneIds.includes(overlay.paneId)) {
          updatePaneIds.push(overlay.paneId)
        }
      }
    })

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
    if (sortFlag) {
      this._sortOverlays()
    }
    if (updatePaneIds.length > 0) {
      if (spannedBefore) this._chart.updatePane(UpdateLevel.Overlay)
      else this._repaintOverlayPanes(updatePaneIds, filterOverlays)
      return true
    }
    return false
  }

  removeOverlay (filter: OverlayFilter): boolean {
    const updatePaneIds: string[] = []
    // Compared after the loop rather than tracked with a flag: the deletions
    // happen inside a callback, where a `let` wouldn't narrow.
    const selectionSizeBefore = this._selectedOverlayIds.size
    const filterOverlays = this.getOverlaysByFilter(filter)
    if (filterOverlays.length > 1) {
      // Bulk path: a groupId/name filter can match thousands of overlays (e.g. a script's
      // teardown). Removing them one at a time below costs a findIndex+splice per overlay —
      // O(n) against a shrinking pane array, O(n*m) overall. Instead, run every overlay's
      // onRemoved callback first (in the same order as the single-match path), collect the
      // removed ids per pane, then rewrite each touched pane's array with a single
      // in-place pass.
      const idsByPaneId = new Map<string, Set<string>>()
      filterOverlays.forEach(overlay => {
        const paneId = overlay.paneId
        // A removed overlay must not linger in the selection — otherwise a
        // later "delete selected" would chase an id that no longer exists.
        this._selectedOverlayIds.delete(overlay.id)
        overlay.onRemoved?.({ overlay, chart: this._chart })
        if (!updatePaneIds.includes(paneId)) {
          updatePaneIds.push(paneId)
        }
        if (overlay.isDrawing()) {
          this._progressOverlayInfo = null
          // A touch drawing cancelled from outside: its crosshair and step guide go.
          this._chart.progressOverlayRemoved()
        } else {
          let ids = idsByPaneId.get(paneId)
          if (!isValid(ids)) {
            ids = new Set<string>()
            idsByPaneId.set(paneId, ids)
          }
          ids.add(overlay.id)
        }
      })
      idsByPaneId.forEach((ids, paneId) => {
        // mutate the array in place (rather than replacing the map entry) since
        // getOverlaysByPaneId hands out this exact array reference to callers
        const paneOverlays = this.getOverlaysByPaneId(paneId)
        let writeIndex = 0
        for (const overlay of paneOverlays) {
          if (!ids.has(overlay.id)) {
            paneOverlays[writeIndex] = overlay
            writeIndex++
          }
        }
        paneOverlays.length = writeIndex
        if (paneOverlays.length === 0) {
          this._overlays.delete(paneId)
        }
      })
    } else {
      filterOverlays.forEach(overlay => {
        const paneId = overlay.paneId
        const paneOverlays = this.getOverlaysByPaneId(overlay.paneId)
        // A removed overlay must not linger in the selection — otherwise a
        // later "delete selected" would chase an id that no longer exists.
        this._selectedOverlayIds.delete(overlay.id)
        overlay.onRemoved?.({ overlay, chart: this._chart })
        if (!updatePaneIds.includes(paneId)) {
          updatePaneIds.push(paneId)
        }
        if (overlay.isDrawing()) {
          this._progressOverlayInfo = null
          // A touch drawing cancelled from outside: its crosshair and step guide go.
          this._chart.progressOverlayRemoved()
        } else {
          // NOTE: this re-scans paneOverlays even though getOverlaysByFilter() just
          // located `overlay` in it — left as-is. Collapsing the two scans needs
          // getOverlaysByFilter to hand back a splice index (or the storage to move off
          // plain arrays), and that method is shared by getOverlays()/overrideOverlay()
          // with multi-match, non-id filters where no single index applies. Special-casing
          // it just for removeOverlay's id-filter path risks the "byte-identical behaviour"
          // requirement for a win that only matters when many overlays share one pane.
          const index = paneOverlays.findIndex(o => o.id === overlay.id)
          if (index > -1) {
            paneOverlays.splice(index, 1)
          }
        }
        if (paneOverlays.length === 0) {
          this._overlays.delete(paneId)
        }
      })
    }
    if (this._selectedOverlayIds.size !== selectionSizeBefore) {
      this.executeAction('onSelectedOverlaysChange', this.getSelectedOverlayIds())
    }
    if (updatePaneIds.length > 0) {
      // Still readable after removal: a removed overlay that spanned panes
      // leaves a line to clear in each of them.
      this._repaintOverlayPanes(updatePaneIds, filterOverlays)
      return true
    }
    return false
  }

  setPressedOverlayInfo (info: EventOverlayInfo): void {
    this._pressedOverlayInfo = info
  }

  getPressedOverlayInfo (): EventOverlayInfo {
    return this._pressedOverlayInfo
  }

  setHoverOverlayInfo (
    info: EventOverlayInfo,
    processOnMouseEnterEvent: ProcessOverlayEventCallback,
    processOnMouseLeaveEvent: ProcessOverlayEventCallback
  ): void {
    const { overlay, figureType, figureIndex, figure } = this._hoverOverlayInfo
    const infoOverlay = info.overlay
    if (
      overlay?.id !== infoOverlay?.id ||
      figureType !== info.figureType ||
      figureIndex !== info.figureIndex
    ) {
      this._hoverOverlayInfo = info
      if (overlay?.id !== infoOverlay?.id) {
        let ignoreUpdateFlag = false
        let sortFlag = false
        if (overlay !== null) {
          sortFlag = true
          if (processOnMouseLeaveEvent(overlay, figure)) {
            ignoreUpdateFlag = true
          }
        }

        if (infoOverlay !== null) {
          sortFlag = true
          if (processOnMouseEnterEvent(infoOverlay, info.figure)) {
            ignoreUpdateFlag = true
          }
        }
        if (sortFlag) {
          this._sortOverlays()
        }
        if (!ignoreUpdateFlag) {
          this._chart.updatePane(UpdateLevel.Overlay)
        }
      }
    }
  }

  getHoverOverlayInfo (): EventOverlayInfo {
    return this._hoverOverlayInfo
  }

  setClickOverlayInfo (
    info: EventOverlayInfo,
    processOnSelectedEvent: ProcessOverlayEventCallback,
    processOnDeselectedEvent: ProcessOverlayEventCallback
  ): void {
    const { paneId, overlay, figureType, figure, figureIndex } = this._clickOverlayInfo
    const infoOverlay = info.overlay
    if (overlay?.id !== infoOverlay?.id || figureType !== info.figureType || figureIndex !== info.figureIndex) {
      this._clickOverlayInfo = info
      if (overlay?.id !== infoOverlay?.id) {
        if (isValid(overlay)) {
          processOnDeselectedEvent(overlay, figure)
          // Handles are drawn for the hovered overlay too. A mouse has moved
          // off this one before clicking elsewhere; a tap is a click with no
          // move before it, so the drawing the finger last touched is still
          // "hovered" and would keep its handles once deselected.
          if (this._hoverOverlayInfo.overlay?.id === overlay.id) {
            this._hoverOverlayInfo = { paneId: this._hoverOverlayInfo.paneId, overlay: null, figureType: 'none', figureIndex: -1, figure: null }
          }
        }
        if (isValid(infoOverlay)) {
          processOnSelectedEvent(infoOverlay, info.figure)
        }
        const changed = [overlay, infoOverlay].filter(isValid)
        this._repaintOverlayPanes(paneId !== info.paneId ? [info.paneId, paneId] : [info.paneId], changed)
      }
    }
  }

  getClickOverlayInfo (): EventOverlayInfo {
    return this._clickOverlayInfo
  }

  getSelectedOverlayIds (): string[] {
    return [...this._selectedOverlayIds]
  }

  isOverlaySelected (id: string): boolean {
    return this._selectedOverlayIds.has(id)
  }

  /** The indicator selected on the chart, by name: its plots carry handles. */
  private _selectedIndicator: Nullable<string> = null

  getSelectedIndicator (): Nullable<string> {
    return this._selectedIndicator
  }

  /** Bars between the selected indicator's handles, fixed when it was selected. */
  private _selectedIndicatorHandleStep = 1

  getSelectedIndicatorHandleStep (): number {
    return this._selectedIndicatorHandleStep
  }

  /** Select an indicator by name, or none with `null`; repaints its handles. */
  setSelectedIndicator (name: Nullable<string>): void {
    if (name === this._selectedIndicator) return
    this._selectedIndicator = name
    this._selectedIndicatorHandleStep = name === null ? 1 : handleStep(this.getBarSpace().bar)
    this._chart.updatePane(UpdateLevel.Main)
  }

  /** Replace the selection wholesale. Pass `[]` to clear. */
  setSelectedOverlayIds (ids: string[]): void {
    const next = new Set(ids)
    if (next.size === this._selectedOverlayIds.size && ids.every(id => this._selectedOverlayIds.has(id))) {
      return
    }
    this._selectedOverlayIds = next
    this._notifySelectionChanged()
  }

  /** Add or remove one overlay — the Cmd/Ctrl-click gesture. */
  toggleSelectedOverlayId (id: string): void {
    if (this._selectedOverlayIds.has(id)) {
      this._selectedOverlayIds.delete(id)
    } else {
      this._selectedOverlayIds.add(id)
    }
    this._notifySelectionChanged()
  }

  /** Repaint the handles and tell subscribers (the host's multi-select
   *  toolbar) what is selected now. */
  private _notifySelectionChanged (): void {
    this._chart.updatePane(UpdateLevel.Overlay)
    this.executeAction('onSelectedOverlaysChange', this.getSelectedOverlayIds())
  }

  getOverlaySelectionRect (): Nullable<OverlaySelectionRect> {
    return this._overlaySelectionRect
  }

  setOverlaySelectionRect (rect: Nullable<OverlaySelectionRect>): void {
    this._overlaySelectionRect = rect
    this._chart.updatePane(UpdateLevel.Overlay)
  }

  /**
   * Every overlay whose drawn shape meets the given pane-local rect. Points are
   * tested individually and the segments between consecutive points are tested
   * too, so a trendline crossing the marquee counts even when both of its
   * handles sit outside it.
   */
  selectOverlaysByRect (rect: OverlaySelectionRect): string[] {
    // Same cast as `_magnet`: the Store holds the `Chart` interface, while
    // pane lookup and the y-axis live on the concrete ChartImp / DrawPane.
    interface DrawPaneLike { getAxisComponent: () => { convertToPixel: (value: number) => number } }
    interface ChartLike { getDrawPaneById: (id: string) => DrawPaneLike | null }
    const yAxis = (this._chart as unknown as ChartLike).getDrawPaneById(rect.paneId)?.getAxisComponent()
    if (yAxis == null) return []
    const left = Math.min(rect.x1, rect.x2)
    const right = Math.max(rect.x1, rect.x2)
    const top = Math.min(rect.y1, rect.y2)
    const bottom = Math.max(rect.y1, rect.y2)
    const ids: string[] = []
    this.getOverlaysByPaneId(rect.paneId).forEach(overlay => {
      if (!this.isOverlayShown(overlay) || overlay.isDrawing()) return
      const coordinates = overlay.points.map(point => {
        const dataIndex = isNumber(point.timestamp)
          ? this.timestampToFloatIndex(point.timestamp)
          : point.dataIndex
        return {
          x: isNumber(dataIndex) ? this.dataIndexToCoordinate(dataIndex) : 0,
          y: isNumber(point.value) ? yAxis.convertToPixel(point.value) : 0
        }
      })
      if (coordinates.length === 0) return
      const hit = coordinates.some(c => c.x >= left && c.x <= right && c.y >= top && c.y <= bottom) ||
        coordinates.some((c, i) => (
          i > 0 && segmentIntersectsRect(coordinates[i - 1], c, left, top, right, bottom)
        ))
      if (hit) ids.push(overlay.id)
    })
    return ids
  }

  /**
   * Arrow-key nudge. Left/right moves every point exactly one bar; up/down moves
   * it a fixed on-screen distance (converted per point, so it holds on log and
   * percentage axes). Locked overlays stay put. Each moved overlay then gets
   * `onPressedMoveEnd`, the hook hosts already persist drags from.
   * Returns false when nothing moved.
   */
  nudgeOverlays (ids: string[], direction: OverlayNudgeDirection): boolean {
    interface AxisLike { convertToPixel: (value: number) => number, convertFromPixel: (pixel: number) => number }
    interface ChartLike { getDrawPaneById: (id: string) => Nullable<{ getAxisComponent: () => AxisLike }> }
    const horizontal = direction === 'left' || direction === 'right'
    const moved: OverlayImp[] = []
    ids.forEach(id => {
      const overlay = this.getOverlaysByFilter({ id })[0] as OverlayImp | undefined
      if (overlay === undefined || overlay.lock || overlay.isDrawing() || overlay.points.length === 0) return
      const ext = overlay.extendData as { lockPrice?: boolean, lockTime?: boolean } | null | undefined
      if ((horizontal ? ext?.lockTime : ext?.lockPrice) === true) return
      const yAxis = (this._chart as unknown as ChartLike).getDrawPaneById(overlay.paneId)?.getAxisComponent()
      if (!horizontal && yAxis === undefined) return

      const float = overlay.isContinuousDrawing()
      const next: Array<Partial<Point>> = []
      for (const p of overlay.points) {
        const point = { ...p }
        if (horizontal) {
          let dataIndex = p.dataIndex
          if (isNumber(p.timestamp)) {
            dataIndex = float ? this.timestampToFloatIndex(p.timestamp) : this.timestampToDataIndex(p.timestamp)
          }
          if (!isNumber(dataIndex)) continue
          point.dataIndex = dataIndex + (direction === 'left' ? -1 : 1)
          point.timestamp = this.floatIndexToTimestamp(point.dataIndex) ?? p.timestamp
        } else if (isNumber(p.value) && yAxis !== undefined) {
          point.value = yAxis.convertFromPixel(yAxis.convertToPixel(p.value) + (direction === 'up' ? -NUDGE_PIXELS : NUDGE_PIXELS))
        }
        next.push(point)
      }
      if (next.length !== overlay.points.length) return
      overlay.points = next
      moved.push(overlay)
    })
    if (moved.length === 0) return false
    this._chart.updatePane(UpdateLevel.Overlay)
    moved.forEach(overlay => {
      overlay.onPressedMoveEnd?.({ chart: this._chart, overlay })
    })
    return true
  }

  isOverlayEmpty (): boolean {
    return this._overlays.size === 0 && this._progressOverlayInfo === null
  }

  /**
   * Whether the last press on the page was a finger (or a pen, which reaches
   * the chart as touch events). Drawing handles are drawn larger then, as on
   * TradingView, so the handle you see matches what a finger can grab.
   */
  // A phone or tablet starts out as touch, before its first tap.
  private _touchInput = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

  isTouchInput (): boolean {
    return this._touchInput
  }

  /** Returns whether it changed. */
  setTouchInput (touch: boolean): boolean {
    if (this._touchInput === touch) return false
    this._touchInput = touch
    return true
  }

  isOverlayDrawing (): boolean {
    const info = this._progressOverlayInfo
    if (info !== null) {
      return info.overlay.isDrawing()
    }
    return false
  }

  private _clearData (): void {
    this._dataLoadMore.backward = false
    this._dataLoadMore.forward = false
    this._loading = false
    this._dataList = []
    this._visibleRangeDataList = []
    this._visibleRangeHighLowPrice = [
      { x: 0, price: Number.MIN_SAFE_INTEGER },
      { x: 0, price: Number.MAX_SAFE_INTEGER }
    ]
    this._visibleRange = getDefaultVisibleRange()
    this._crosshair = {}
    this._crosshairAnchor = null
  }

  getChart (): Chart {
    return this._chart
  }

  destroy (): void {
    // Tell the data loader to unsubscribe from the active stream
    // BEFORE we clear our local state — otherwise the consumer's
    // datafeed (e.g. a poll loop in a backend-proxy adapter) keeps
    // ticking forever and the subscription leaks every time a chart
    // is disposed.
    this._processDataUnsubscribe()
    this._clearData()
    this._taskScheduler.clear()
    this._overlays.clear()
    this._indicators.clear()
    this._actions.clear()
    this._replayEngine?.destroy()
  }
}
