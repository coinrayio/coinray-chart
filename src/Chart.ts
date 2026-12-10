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
import type DeepPartial from './common/DeepPartial'
import type PickPartial from './common/PickPartial'
import type Bounding from './common/Bounding'
import { createDefaultBounding } from './common/Bounding'
import type { KLineData } from './common/Data'
import type { FootprintBarData } from './common/Footprint'
import type Coordinate from './common/Coordinate'
import type Point from './common/Point'
import { UpdateLevel } from './common/Updater'
import type Crosshair from './common/Crosshair'
import type { ActionType, ActionCallback } from './common/Action'
import type { DataLoader } from './common/DataLoader'
import type VisibleRange from './common/VisibleRange'
import type { Formatter, DecimalFold, LayoutChild, Options, ThousandsSeparator, BarSpaceLimit, ZoomAnchor } from './Options'
import Animation from './common/Animation'
import { createId } from './common/utils/id'
import { createDom } from './common/utils/dom'
import { drawCanvas, getPixelRatio } from './common/utils/canvas'
import { isString, isArray, isValid, merge, isNumber } from './common/utils/typeChecks'
import { logWarn } from './common/utils/logger'
import { binarySearchNearest } from './common/utils/number'
import { createSetVisibleRangeError } from './common/Errors'
import type { Styles } from './common/Styles'
import type BarSpace from './common/BarSpace'
import type PickRequired from './common/PickRequired'
import type { SymbolInfo } from './common/SymbolInfo'
import type { Period } from './common/Period'

import ChartStore, { SCALE_MULTIPLIER, type Store, type OverlayNudgeDirection } from './Store'
import type { ReplayEngine } from './replay/types'

import CandlePane from './pane/CandlePane'
import IndicatorPane from './pane/IndicatorPane'
import XAxisPane from './pane/XAxisPane'
import type DrawPane from './pane/DrawPane'
import SeparatorPane from './pane/SeparatorPane'

import { type PaneOptions, type YAxisColumns, PANE_DEFAULT_HEIGHT, PaneIdConstants, PANE_MIN_HEIGHT } from './pane/types'

import type AxisImp from './component/Axis'
import type { YAxis } from './component/YAxis'

import type { IndicatorFilter, Indicator, IndicatorCreate, IndicatorOverride } from './component/Indicator'
import type { OverlayFilter, Overlay, OverlayCreate, OverlayOverride } from './component/Overlay'

import { getIndicatorClass } from './extension/indicator/index'

import Event from './Event'

export type DomPosition = 'root' | 'main' | 'yAxis'

export interface ConvertFilter {
  paneId?: string
  absolute?: boolean
}

export interface DomFilter {
  paneId: string
  position?: DomPosition
}

export interface Chart extends Store {
  id: string
  getDom: (paneId?: string, position?: DomPosition) => Nullable<HTMLElement>
  getSize: (paneId?: string, position?: DomPosition) => Nullable<Bounding>
  createIndicator: (value: string | IndicatorCreate, isStack?: boolean, paneOptions?: PaneOptions) => Nullable<string>
  recalcIndicator: (filter?: IndicatorFilter) => void
  clearIndicatorResults: (filter?: IndicatorFilter) => void
  getIndicators: (filter?: IndicatorFilter) => Indicator[]
  createOverlay: (value: string | OverlayCreate | Array<string | OverlayCreate>) => Nullable<string> | Array<Nullable<string>>
  getOverlays: (filter?: OverlayFilter) => Overlay[]
  /** Ids of every selected overlay — one after a plain click, more after
   *  Cmd/Ctrl-clicks or a marquee drag. */
  getSelectedOverlayIds: () => string[]
  /** Replace the selection. `[]` clears it. */
  setSelectedOverlayIds: (ids: string[]) => void
  /** Deselect everything, the clicked overlay included — as a click on empty space does. */
  clearOverlaySelection: () => void
  /** The indicator selected on the chart (by name), whose plots carry handles. */
  getSelectedIndicator: () => Nullable<string>
  /** Select an indicator by name, or none with `null`. */
  setSelectedIndicator: (name: Nullable<string>) => void
  /** Move overlays one bar sideways or a few pixels vertically. False when none moved. */
  nudgeOverlays: (ids: string[], direction: OverlayNudgeDirection) => boolean
  setPaneOptions: (options: PaneOptions) => void
  getPaneOptions: (id?: string) => Nullable<PaneOptions> | PaneOptions[]
  scrollByDistance: (distance: number, animationDuration?: number) => void
  scrollToRealTime: (animationDuration?: number) => void
  scrollToDataIndex: (dataIndex: number, animationDuration?: number) => void
  scrollToTimestamp: (timestamp: number, animationDuration?: number) => void
  zoomAtCoordinate: (scale: number, coordinate?: Coordinate, animationDuration?: number) => void
  zoomAtDataIndex: (scale: number, dataIndex: number, animationDuration?: number) => void
  zoomAtTimestamp: (scale: number, timestamp: number, animationDuration?: number) => void
  setVisibleRange: (range: { from: number; to: number }) => Promise<void>
  resetView: () => Promise<void>
  getVisibleRangeTimestamps: () => Nullable<{ from: number; to: number }>
  convertToPixel: (points: Partial<Point> | Array<Partial<Point>>, filter?: ConvertFilter) => Partial<Coordinate> | Array<Partial<Coordinate>>
  convertFromPixel: (coordinates: Array<Partial<Coordinate>>, filter?: ConvertFilter) => Partial<Point> | Array<Partial<Point>>
  executeAction: (type: ActionType, data: Crosshair) => void
  subscribeAction: (type: ActionType, callback: ActionCallback) => void
  unsubscribeAction: (type: ActionType, callback?: ActionCallback) => void
  getConvertPictureUrl: (includeOverlay?: boolean, type?: 'png' | 'jpeg' | 'bmp', backgroundColor?: string) => string
  /** The same picture as `getConvertPictureUrl`, as a canvas at the device pixel ratio, for a caller that draws more onto it. */
  getConvertPictureCanvas: (includeOverlay?: boolean, backgroundColor?: string) => HTMLCanvasElement
  resize: () => void
  getReplayEngine: () => Nullable<ReplayEngine>
}

export default class ChartImp implements Chart {
  id: string

  private _container: HTMLElement
  private _chartContainer: HTMLElement
  private readonly _chartBounding = createDefaultBounding()
  private readonly _chartEvent: Event
  private readonly _chartStore: ChartStore
  private _drawPanes: DrawPane[] = []
  private _candlePane: CandlePane
  private _xAxisPane: XAxisPane
  private readonly _separatorPanes = new Map<DrawPane, SeparatorPane>()

  private _layoutOptions = {
    sort: true,
    measureHeight: true,
    measureWidth: true,
    update: true,
    buildYAxisTick: false,
    cacheYAxisWidth: false,
    forceBuildYAxisTick: false
  }

  private _layoutPending = false

  private readonly _cacheYAxisWidth = { left: 0, right: 0 }

  private _pendingInitAction: Nullable<{
    apply: () => Promise<void>
    resolve: () => void
    reject: (err: Error) => void
  }> = null

  private readonly _onInitLoadCompleteHandler: ActionCallback = () => {
    void this._drainPendingInitAction()
  }

  constructor (container: HTMLElement, options?: Options) {
    this._initContainer(container)
    this._chartEvent = new Event(this._chartContainer, this)
    this._chartStore = new ChartStore(this, options)
    this._initPanes(options)
    this._layout()
    this._chartStore.subscribeAction('onInitLoadComplete', this._onInitLoadCompleteHandler)
  }

  private _initContainer (container: HTMLElement): void {
    this._container = container
    this._chartContainer = createDom('div', {
      position: 'relative',
      width: '100%',
      height: '100%',
      outline: 'none',
      borderStyle: 'none',
      cursor: 'crosshair',
      boxSizing: 'border-box',
      userSelect: 'none',
      webkitUserSelect: 'none',
      overflow: 'hidden',
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
      // @ts-expect-error
      msUserSelect: 'none',
      MozUserSelect: 'none',
      webkitTapHighlightColor: 'transparent'
    })
    this._chartContainer.tabIndex = 1
    container.appendChild(this._chartContainer)
    this._cacheChartBounding()
  }

  private _cacheChartBounding (): void {
    this._chartBounding.width = Math.floor(this._chartContainer.clientWidth)
    this._chartBounding.height = Math.floor(this._chartContainer.clientHeight)
  }

  private _initPanes (options?: Options): void {
    const layout = options?.layout ?? [{ type: 'candle' }]

    const createCandlePane: ((child: LayoutChild) => void) = child => {
      if (!isValid(this._candlePane)) {
        const paneOptions = child.options ?? {}
        merge(paneOptions, { id: PaneIdConstants.CANDLE })
        this._candlePane = this._createPane<CandlePane>(CandlePane, PaneIdConstants.CANDLE, paneOptions)
        const content = child.content ?? []
        content.forEach(v => {
          this.createIndicator(v, true, paneOptions)
        })
      }
    }

    const createXAxisPane: ((ops?: PaneOptions) => void) = (ops?: PaneOptions) => {
      if (!isValid(this._xAxisPane)) {
        const pane = this._createPane<XAxisPane>(XAxisPane, PaneIdConstants.X_AXIS, ops ?? {})
        this._xAxisPane = pane
      }
    }

    layout.forEach(child => {
      switch (child.type) {
        case 'candle': {
          createCandlePane(child)
          break
        }
        case 'indicator': {
          const content = child.content ?? []
          if (content.length > 0) {
            let paneId: Nullable<string> = child.options?.id ?? null
            if (isValid(paneId)) {
              paneId = createId(PaneIdConstants.INDICATOR)
            }
            const paneOptions = { ...child.options, id: paneId! }
            content.forEach(v => {
              this.createIndicator(v, true, paneOptions)
            })
          }
          break
        }
        case 'xAxis': {
          createXAxisPane(child.options)
          break
        }
      }
    })
    createCandlePane({ type: 'candle' })
    createXAxisPane({ order: Number.MAX_SAFE_INTEGER })
  }

  private _createPane<P extends DrawPane> (
    DrawPaneClass: new (chart: Chart, id: string, options: Omit<PaneOptions, 'id' | 'height'>) => P,
    id: string,
    options?: PaneOptions
  ): P {
    const pane = new DrawPaneClass(this, id, options ?? {})
    this._drawPanes.push(pane)
    // A host keeping things for a pane that isn't there yet (drawings saved
    // in an indicator's pane, restored before the indicator) hears it arrive.
    this._chartStore.executeAction('onPaneChange', { paneId: id, change: 'add' })
    return pane
  }

  private _recalculatePaneHeight (currentPane: DrawPane, currentHeight: number, changeHeight: number): boolean {
    if (changeHeight === 0) {
      return false
    }
    const normalStatePanes = this._drawPanes.filter(pane => {
      const paneId = pane.getId()
      return (
        pane.getOptions().state === 'normal' &&
        paneId !== currentPane.getId() &&
        paneId !== PaneIdConstants.X_AXIS
      )
    })

    const count = normalStatePanes.length
    if (count === 0) {
      return false
    }
    if (
      currentPane.getId() !== PaneIdConstants.CANDLE &&
      isValid(this._candlePane) &&
      this._candlePane.getOptions().state === 'normal'
    ) {
      const height = this._candlePane.getBounding().height
      if (height > 0) {
        const minHeight = this._candlePane.getOptions().minHeight
        let newHeight = height + changeHeight
        if (newHeight < minHeight) {
          newHeight = minHeight
          currentHeight -= (height + changeHeight - newHeight)
        }
        this._candlePane.setBounding({ height: newHeight })
      }
    } else {
      let remainingHeight = changeHeight
      const normalStatePaneChangeHeight = Math.floor(changeHeight / count)
      normalStatePanes.forEach((pane, index) => {
        const height = pane.getBounding().height
        let newHeight = 0
        if (index === count - 1) {
          newHeight = height + remainingHeight
        } else {
          newHeight = height + normalStatePaneChangeHeight
        }
        if (newHeight < pane.getOptions().minHeight) {
          newHeight = pane.getOptions().minHeight
        }
        pane.setBounding({ height: newHeight })
        remainingHeight -= (newHeight - height)
      })
      if (Math.abs(remainingHeight) > 0) {
        currentHeight -= remainingHeight
      }
    }
    currentPane.setBounding({ height: currentHeight })
    return true
  }

  getDrawPaneById (paneId: string): Nullable<DrawPane> {
    if (paneId === PaneIdConstants.CANDLE) {
      return this._candlePane
    }
    if (paneId === PaneIdConstants.X_AXIS) {
      return this._xAxisPane
    }
    const pane = this._drawPanes.find(p => p.getId() === paneId)
    return pane ?? null
  }

  getContainer (): HTMLElement { return this._container }

  getChartStore (): ChartStore { return this._chartStore }

  getXAxisPane (): XAxisPane { return this._xAxisPane }

  getDrawPanes (): DrawPane[] { return this._drawPanes }

  getSeparatorPanes (): Map<DrawPane, SeparatorPane> { return this._separatorPanes }

  layout (options: {
    sort?: boolean
    measureHeight?: boolean
    measureWidth?: boolean
    update?: boolean
    buildYAxisTick?: boolean
    cacheYAxisWidth?: boolean
    forceBuildYAxisTick?: boolean
  }): void {
    if (options.sort ?? false) {
      this._layoutOptions.sort = options.sort!
    }
    if (options.measureHeight ?? false) {
      this._layoutOptions.measureHeight = options.measureHeight!
    }
    if (options.measureWidth ?? false) {
      this._layoutOptions.measureWidth = options.measureWidth!
    }
    if (options.update ?? false) {
      this._layoutOptions.update = options.update!
    }
    if (options.buildYAxisTick ?? false) {
      this._layoutOptions.buildYAxisTick = options.buildYAxisTick!
    }
    if (options.cacheYAxisWidth ?? false) {
      this._layoutOptions.cacheYAxisWidth = options.cacheYAxisWidth!
    }
    if (options.buildYAxisTick ?? false) {
      this._layoutOptions.forceBuildYAxisTick = options.forceBuildYAxisTick!
    }
    if (!this._layoutPending) {
      this._layoutPending = true
      Promise.resolve().then(_ => {
        // Cleared in `finally`: a pass that throws used to leave the flag set,
        // so every later request was skipped and the chart stopped painting
        // (the crosshair and legend kept moving over a frozen frame).
        try {
          this._layout()
        } finally {
          this._layoutPending = false
        }
      }).catch((err: unknown) => {
        // Reported, not swallowed: it was silent, which hid the freeze above.
        console.error('[klinecharts] layout failed:', err)
      })
    }
  }

  private _layout (): void {
    const { sort, measureHeight, measureWidth, update, buildYAxisTick, cacheYAxisWidth, forceBuildYAxisTick } = this._layoutOptions
    if (sort) {
      while (isValid(this._chartContainer.firstChild)) {
        this._chartContainer.removeChild(this._chartContainer.firstChild)
      }
      this._separatorPanes.clear()
      this._drawPanes.sort((a, b) => a.getOptions().order - b.getOptions().order)
      let prevPane: Nullable<DrawPane> = null
      this._drawPanes.forEach(pane => {
        if (pane.getId() !== PaneIdConstants.X_AXIS) {
          if (isValid(prevPane)) {
            const separatorPane = new SeparatorPane(this, '', prevPane, pane)
            this._chartContainer.appendChild(separatorPane.getContainer())
            this._separatorPanes.set(pane, separatorPane)
          }
          prevPane = pane
        }
        this._chartContainer.appendChild(pane.getContainer())
      })
    }
    // A chart in a hidden container (`display: none` on an inactive tab) is 0px
    // high. Fitting the panes to that overwrote every indicator pane's height
    // with 0, the only place it is kept, so they stayed gone once the chart was
    // shown again. Its resize on showing measures them.
    if (measureHeight && this._chartBounding.height > 0) {
      const totalHeight = this._chartBounding.height
      const separatorSize = this.getStyles().separator.size
      const xAxisHeight = this._xAxisPane.getAxisComponent().getAutoSize()
      let remainingHeight = totalHeight - xAxisHeight
      if (remainingHeight < 0) {
        remainingHeight = 0
      }
      this._drawPanes.forEach(pane => {
        const paneId = pane.getId()
        if (isValid(this._separatorPanes.get(pane))) {
          remainingHeight -= separatorSize
        }
        if (paneId !== PaneIdConstants.X_AXIS && paneId !== PaneIdConstants.CANDLE && pane.getVisible()) {
          let paneHeight = pane.getBounding().height
          if (paneHeight > remainingHeight) {
            paneHeight = remainingHeight
            remainingHeight = 0
          } else {
            remainingHeight -= paneHeight
          }
          pane.setBounding({ height: paneHeight })
        }
      })

      this._candlePane.setBounding({ height: Math.max(remainingHeight, 0) })
      this._xAxisPane.setBounding({ height: xAxisHeight })

      let top = 0
      this._drawPanes.forEach(pane => {
        const separatorPane = this._separatorPanes.get(pane)
        // Only advance the top cursor by separator height when
        // the separator is actually visible (ALTD-1904). Hidden
        // panes' separators are `display: none` so they take no
        // DOM space; if we still added `separatorSize` here the
        // engine-tracked `pane.bounding.top` would drift past
        // where the DOM places the visible pane, and mouse-to-
        // value math on the maximised pane would render the
        // crosshair one pixel per hidden separator above the
        // actual cursor.
        if (isValid(separatorPane) && separatorPane.getVisible()) {
          separatorPane.setBounding({ height: separatorSize, top })
          top += separatorSize
        }
        pane.setBounding({ top })
        top += pane.getBounding().height
      })
    }
    let forceMeasureWidth = measureWidth
    // A pane's secondary axis exists only while an indicator is bound to it;
    // settle that before any axis is built or measured.
    let secondaryChanged = false
    this._drawPanes.forEach(pane => {
      if (pane.syncSecondaryYAxis()) {
        secondaryChanged = true
        forceMeasureWidth = true
      }
    })
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
    if (buildYAxisTick || forceBuildYAxisTick || secondaryChanged) {
      const forceTicks = forceBuildYAxisTick || secondaryChanged
      this._drawPanes.forEach(pane => {
        const success = (pane.getAxisComponent() as AxisImp).buildTicks(forceTicks)
        forceMeasureWidth ||= success
        const secondary = pane.getSecondaryYAxis()
        if (secondary !== null) {
          forceMeasureWidth = (secondary as unknown as AxisImp).buildTicks(forceTicks) || forceMeasureWidth
        }
      })
    }
    if (forceMeasureWidth) {
      const totalWidth = this._chartBounding.width
      const styles = this.getStyles()

      let leftYAxisOutside = true
      let rightYAxisOutside = true
      // Each side has a column next to the plot and, for a second scale on
      // the same side as a pane's own, one outside it. A column is as wide as
      // its widest scale in any pane, so the scales of every pane line up.
      const columns: YAxisColumns = { left: { inner: 0, outer: 0 }, right: { inner: 0, outer: 0 } }

      this._drawPanes.forEach(pane => {
        if (pane.getId() !== PaneIdConstants.X_AXIS) {
          pane.getYAxisPlacements().forEach(({ axis, side, outer }) => {
            const column = columns[side]
            const width = axis.getAutoSize()
            if (outer) column.outer = Math.max(column.outer, width)
            else column.inner = Math.max(column.inner, width)
            if (axis.inside) {
              if (side === 'left') leftYAxisOutside = false
              else rightYAxisOutside = false
            }
          })
        }
      })

      if (cacheYAxisWidth) {
        // Only the inner column is held: the outer one goes with its scale.
        columns.left.inner = Math.max(this._cacheYAxisWidth.left - columns.left.outer, columns.left.inner)
        columns.right.inner = Math.max(this._cacheYAxisWidth.right - columns.right.outer, columns.right.inner)
      }
      const leftYAxisWidth = columns.left.inner + columns.left.outer
      const rightYAxisWidth = columns.right.inner + columns.right.outer

      this._cacheYAxisWidth.left = leftYAxisWidth
      this._cacheYAxisWidth.right = rightYAxisWidth

      let mainWidth = totalWidth
      let mainLeft = 0
      let mainRight = 0
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
      if (leftYAxisOutside) {
        mainWidth -= leftYAxisWidth
        mainLeft = leftYAxisWidth
      }

      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
      if (rightYAxisOutside) {
        mainWidth -= rightYAxisWidth
        mainRight = rightYAxisWidth
      }

      const prevVisible = this._chartStore.getVisibleRange()
      this._chartStore.setTotalBarSpace(mainWidth)
      const visible = this._chartStore.getVisibleRange()
      // The y axes were ranged over the bars visible before the width settled.
      // A new width can bring a bar in or out, and the percentage axis is based
      // on the first one (ALT-34): range them again, keeping the width as is.
      if (prevVisible.realFrom !== visible.realFrom || prevVisible.realTo !== visible.realTo) {
        this._drawPanes.forEach(pane => {
          (pane.getAxisComponent() as AxisImp).buildTicks(false)
          const secondary = pane.getSecondaryYAxis()
          if (secondary !== null) {
            (secondary as unknown as AxisImp).buildTicks(false)
          }
        })
      }

      const paneBounding = { width: totalWidth }
      const mainBounding = { width: mainWidth, left: mainLeft, right: mainRight }
      const leftYAxisBounding = { width: leftYAxisWidth }
      const rightYAxisBounding = { width: rightYAxisWidth }
      const separatorFill = styles.separator.fill
      let separatorBounding: Partial<Bounding> = {}
      if (!separatorFill) {
        separatorBounding = mainBounding
      } else {
        separatorBounding = paneBounding
      }
      this._drawPanes.forEach((pane) => {
        this._separatorPanes.get(pane)?.setBounding(separatorBounding)
        pane.setYAxisColumns(columns)
        pane.setBounding(paneBounding, mainBounding, leftYAxisBounding, rightYAxisBounding)
      })
    }
    // The axes have their new scale: a pinned crosshair goes back onto its
    // time and value. Repainted by the update below, or by itself without one.
    this._chartStore.reanchorCrosshair({ notInvalidate: update })
    if (update) {
      (this._xAxisPane.getAxisComponent() as unknown as AxisImp).buildTicks(true)
      this.updatePane(UpdateLevel.All)
    }
    this._layoutOptions = {
      sort: false,
      measureHeight: false,
      measureWidth: false,
      update: false,
      buildYAxisTick: false,
      cacheYAxisWidth: false,
      forceBuildYAxisTick: false
    }
  }

  updatePane (level: UpdateLevel, paneId?: string): void {
    if (isValid(paneId)) {
      const pane = this.getDrawPaneById(paneId)
      pane?.update(level)
    } else {
      this._drawPanes.forEach(pane => {
        pane.update(level)
        this._separatorPanes.get(pane)?.update(level)
      })
    }
  }

  getDom (paneId?: string, position?: DomPosition): Nullable<HTMLElement> {
    if (isValid(paneId)) {
      const pane = this.getDrawPaneById(paneId)
      if (isValid(pane)) {
        const pos = position ?? 'root'
        switch (pos) {
          case 'root': {
            return pane.getContainer()
          }
          case 'main': {
            return pane.getMainWidget().getContainer()
          }
          case 'yAxis': {
            return pane.getYAxisWidget()?.getContainer() ?? null
          }
        }
      }
    } else {
      return this._chartContainer
    }
    return null
  }

  getSize (paneId?: string, position?: DomPosition): Nullable<Bounding> {
    if (isValid(paneId)) {
      const pane = this.getDrawPaneById(paneId)
      if (isValid(pane)) {
        const pos = position ?? 'root'
        switch (pos) {
          case 'root': {
            return pane.getBounding()
          }
          case 'main': {
            return pane.getMainWidget().getBounding()
          }
          case 'yAxis': {
            return pane.getYAxisWidget()?.getBounding() ?? null
          }
        }
      }
    } else {
      return this._chartBounding
    }
    return null
  }

  // Panes that were off auto (a manual range or a price/bar lock) are reported
  // so a host that persists the lock can put it back once the new data is in.
  private _resetYAxisAutoCalcTickFlag (): void {
    const released: string[] = []
    this._drawPanes.forEach(pane => {
      const axis = pane.getAxisComponent() as AxisImp
      if (!axis.getAutoCalcTickFlag()) {
        released.push(pane.getId())
      }
      axis.setAutoCalcTickFlag(true)
    })
    if (this._chartStore.hasAction('onYAxisAutoScaleRelease')) {
      released.forEach(paneId => {
        this._chartStore.executeAction('onYAxisAutoScaleRelease', { paneId, reason: 'reset' })
      })
    }
  }

  setSymbol (symbol: PickPartial<SymbolInfo, 'pricePrecision' | 'volumePrecision'>): void {
    if (symbol !== this.getSymbol()) {
      this._resetYAxisAutoCalcTickFlag()
      this._chartStore.setSymbol(symbol)
    }
  }

  getSymbol (): Nullable<SymbolInfo> {
    return this._chartStore.getSymbol()
  }

  setPeriod (period: Period): void {
    if (period !== this.getPeriod()) {
      this._resetYAxisAutoCalcTickFlag()
      this._chartStore.setPeriod(period)
    }
  }

  getPeriod (): Nullable<Period> {
    return this._chartStore.getPeriod()
  }

  setStyles (value: string | DeepPartial<Styles>): void {
    this._setOptions(() => {
      this._chartStore.setStyles(value)
    })
  }

  getStyles (): Styles { return this._chartStore.getStyles() }

  setFormatter (formatter: Partial<Formatter>): void {
    this._setOptions(() => {
      this._chartStore.setFormatter(formatter)
    })
  }

  getFormatter (): Formatter { return this._chartStore.getFormatter() }

  setLocale (locale: string): void {
    this._setOptions(() => {
      this._chartStore.setLocale(locale)
    })
  }

  getLocale (): string { return this._chartStore.getLocale() }

  setTimezone (timezone: string): void {
    this._setOptions(() => {
      this._chartStore.setTimezone(timezone)
    })
  }

  getTimezone (): string { return this._chartStore.getTimezone() }

  setThousandsSeparator (thousandsSeparator: Partial<ThousandsSeparator>): void {
    this._setOptions(() => {
      this._chartStore.setThousandsSeparator(thousandsSeparator)
    })
  }

  getThousandsSeparator (): ThousandsSeparator { return this._chartStore.getThousandsSeparator() }

  setDecimalFold (decimalFold: Partial<DecimalFold>): void {
    this._setOptions(() => {
      this._chartStore.setDecimalFold(decimalFold)
    })
  }

  getDecimalFold (): DecimalFold { return this._chartStore.getDecimalFold() }

  /**
   * ALTD-1915.13 tail — crosshair magnet mode. `weak` snaps X
   * to the nearest bar centre; `strong` also snaps Y to the
   * nearest OHLC on the candle pane. `normal` disables snap.
   */
  setMagnetMode (mode: 'normal' | 'weak' | 'strong'): void {
    this._chartStore.setMagnetMode(mode)
  }

  getMagnetMode (): 'normal' | 'weak' | 'strong' {
    return this._chartStore.getMagnetMode()
  }

  /**
   * ALTD-1915.5 tail — extend x-axis tick labels with seconds on
   * minute / hour periods. `second` already includes seconds;
   * day+ periods have no time component to extend. Runs through
   * `_setOptions` so the tick cache is invalidated and rebuilt
   * with the new format on the next paint.
   */
  setShowSeconds (show: boolean): void {
    this._setOptions(() => {
      this._chartStore.setShowSeconds(show)
    })
  }

  getShowSeconds (): boolean {
    return this._chartStore.getShowSeconds()
  }

  private _setOptions (fuc: () => void): void {
    fuc()
    this.layout({
      measureHeight: true,
      measureWidth: true,
      update: true,
      buildYAxisTick: true,
      forceBuildYAxisTick: true
    })
  }

  setOffsetRightDistance (distance: number): void {
    this._chartStore.setOffsetRightDistance(distance, true)
  }

  getOffsetRightDistance (): number {
    return this._chartStore.getOffsetRightDistance()
  }

  setMaxOffsetLeftDistance (distance: number): void {
    if (distance < 0) {
      logWarn('setMaxOffsetLeftDistance', 'distance', 'distance must greater than zero!!!')
      return
    }
    this._chartStore.setMaxOffsetLeftDistance(distance)
  }

  setMaxOffsetRightDistance (distance: number): void {
    if (distance < 0) {
      logWarn('setMaxOffsetRightDistance', 'distance', 'distance must greater than zero!!!')
      return
    }
    this._chartStore.setMaxOffsetRightDistance(distance)
  }

  setLeftMinVisibleBarCount (barCount: number): void {
    if (barCount < 0) {
      logWarn('setLeftMinVisibleBarCount', 'barCount', 'barCount must greater than zero!!!')
      return
    }
    this._chartStore.setLeftMinVisibleBarCount(Math.ceil(barCount))
  }

  setRightMinVisibleBarCount (barCount: number): void {
    if (barCount < 0) {
      logWarn('setRightMinVisibleBarCount', 'barCount', 'barCount must greater than zero!!!')
      return
    }
    this._chartStore.setRightMinVisibleBarCount(Math.ceil(barCount))
  }

  setBarSpace (space: number): void {
    this._chartStore.setBarSpace(space)
  }

  getBarSpace (): BarSpace {
    return this._chartStore.getBarSpace()
  }

  setBarSpaceLimit (limit: Partial<BarSpaceLimit>): void {
    this._chartStore.setBarSpaceLimit(limit)
  }

  getBarSpaceLimit (): BarSpaceLimit {
    return this._chartStore.getBarSpaceLimit()
  }

  getVisibleRange (): VisibleRange {
    return this._chartStore.getVisibleRange()
  }

  getVisibleRangeTimestamps (): Nullable<{ from: number; to: number }> {
    const store = this._chartStore
    const dataList = store.getDataList()
    if (dataList.length === 0) return null

    const size = this.getSize('candle_pane', 'main')
    if (!isValid(size)) return null

    // Use coordinateToFloatIndex for sub-bar precision at both edges
    const leftFloat = store.coordinateToFloatIndex(0)
    const rightFloat = store.coordinateToFloatIndex(size.width)

    // Round left up to first bar whose center is in view,
    // right to nearest bar (crosshair snaps to nearest)
    const fromTs = store.floatIndexToTimestamp(Math.ceil(leftFloat))
    const toTs = store.floatIndexToTimestamp(Math.round(rightFloat))

    if (!isValid(fromTs) || !isValid(toTs)) return null
    return { from: fromTs, to: toTs }
  }

  resetData (): void {
    this._chartStore.resetData()
  }

  getReplayEngine (): Nullable<ReplayEngine> {
    return this._chartStore.getReplayEngine()
  }

  getDataList (mutateToCandleType = false): KLineData[] {
    return this._chartStore.getDataList(mutateToCandleType)
  }

  setDataLoader (dataLoader: DataLoader): void {
    this._resetYAxisAutoCalcTickFlag()
    this._chartStore.setDataLoader(dataLoader)
  }

  createIndicator (value: string | IndicatorCreate, isStack?: boolean, paneOptions?: PaneOptions): Nullable<string> {
    const indicator = isString(value) ? { name: value } : value
    if (getIndicatorClass(indicator.name) === null) {
      logWarn('createIndicator', 'value', 'indicator not supported, you may need to use registerIndicator to add one!!!')
      return null
    }

    const paneOpts = paneOptions ?? {}

    if (!isString(paneOpts.id)) {
      paneOpts.id = createId(PaneIdConstants.INDICATOR)
    }
    if (!isString(indicator.id)) {
      indicator.id = createId(indicator.name)
    }
    const result = this._chartStore.addIndicator(indicator as PickRequired<IndicatorCreate, 'id' | 'name'>, paneOpts.id, isStack ?? false)
    if (result) {
      let shouldSort = false
      if (!isValid(this.getDrawPaneById(paneOpts.id))) {
        // A new pane can't take any height while another pane is maximised:
        // there is no pane in the normal state to give it room, so it stayed
        // at 0px and the layout around it was stuck. Restore the layout
        // first, as TradingView does when an indicator is added.
        const maximized = this._drawPanes.find(pane => pane.getOptions().state === 'maximize')
        if (isValid(maximized)) {
          this.setPaneOptions({ id: maximized.getId(), state: 'normal' })
        }
        // A new pane starts on the side the candle pane's scale is on, so a
        // chart with the scale moved left does not grow right-hand panes.
        // A new pane goes below the others unless told otherwise. Every pane
        // used to start at order 0, so the order a host saved was 0 for all
        // and a restore fell back to creation order; with real orders saved, a
        // new pane at 0 would jump above them all.
        if (!isNumber(paneOpts.order)) {
          let last = 0
          this._drawPanes.forEach(pane => {
            if (pane.getId() !== PaneIdConstants.X_AXIS) last = Math.max(last, pane.getOptions().order)
          })
          paneOpts.order = last + 1
        }
        const candleAxis = this._candlePane.getAxisComponent() as unknown as YAxis
        const position = paneOpts.axis?.position ?? candleAxis.position
        // Measured before the pane exists, so it does not count itself.
        const height = this._newPaneHeight()
        this._createPane(IndicatorPane, paneOpts.id, { ...paneOpts, axis: { ...paneOpts.axis, position } })
        paneOpts.height ??= height
        shouldSort = true
      }
      this.setPaneOptions(paneOpts)
      this.layout({
        sort: shouldSort,
        measureHeight: true,
        measureWidth: true,
        update: true,
        buildYAxisTick: true,
        forceBuildYAxisTick: true
      })
      return indicator.id
    }
    return null
  }

  /**
   * A new indicator pane's height, as tradingview.com sizes one: a share of
   * the panes' total, the price pane counting as two shares and every other
   * pane as one (the first oscillator gets a third of the chart, the second a
   * quarter). Never below the old fixed default, which is also what a chart
   * that has not been laid out yet gets.
   */
  private _newPaneHeight (): number {
    let total = 0
    let panes = 0
    this._drawPanes.forEach(pane => {
      const id = pane.getId()
      if (id === PaneIdConstants.X_AXIS) return
      total += pane.getBounding().height
      if (id !== PaneIdConstants.CANDLE) panes++
    })
    if (total <= 0) return PANE_DEFAULT_HEIGHT
    return Math.max(PANE_DEFAULT_HEIGHT, Math.round(total / (panes + 3)))
  }

  overrideIndicator (override: IndicatorOverride): boolean {
    return this._chartStore.overrideIndicator(override)
  }

  /**
   * Force recalculation of indicators matching the filter.
   * Use this when external indicator data has changed but indicator properties haven't.
   */
  recalcIndicator (filter?: IndicatorFilter): void {
    this._chartStore.recalcIndicator(filter ?? {})
  }

  /**
   * Clear indicator results without recalculating.
   * Use this to immediately hide stale data before new data arrives.
   */
  clearIndicatorResults (filter?: IndicatorFilter): void {
    this._chartStore.clearIndicatorResults(filter ?? {})
  }

  getIndicators (filter?: IndicatorFilter): Indicator[] {
    return this._chartStore.getIndicatorsByFilter(filter ?? {})
  }

  removeIndicator (filter?: IndicatorFilter): boolean {
    const removed = this._chartStore.removeIndicator(filter ?? {})
    if (removed) {
      let shouldMeasureHeight = false
      const paneIds: string[] = []
      this._drawPanes.forEach(pane => {
        const paneId = pane.getId()
        if (paneId !== PaneIdConstants.CANDLE && paneId !== PaneIdConstants.X_AXIS) {
          paneIds.push(paneId)
        }
      })

      paneIds.forEach(paneId => {
        if (!this._chartStore.hasIndicators(paneId)) {
          const index = this._drawPanes.findIndex(pane => pane.getId() === paneId)
          const pane = this._drawPanes[index]
          if (isValid(pane)) {
            shouldMeasureHeight = true
            this._recalculatePaneHeight(pane, 0, pane.getBounding().height)
            this._drawPanes.splice(index, 1)
            pane.destroy()
            this._chartStore.executeAction('onPaneChange', { paneId, change: 'remove' })
          }
        }
      })
      if (this._drawPanes.length === 2) {
        // The candle pane alone can't stay maximised or minimised: with no
        // sibling the state means nothing, and it would outlive the pane it
        // was set against (and be saved with the layout).
        this._candlePane.setOptions({ state: 'normal' })
        this._candlePane.setVisible(true)
        this._candlePane.setBounding({ height: this._chartBounding.height - this._xAxisPane.getBounding().height })
      }
      this.layout({
        sort: shouldMeasureHeight,
        measureHeight: shouldMeasureHeight,
        measureWidth: true,
        update: true,
        buildYAxisTick: true,
        forceBuildYAxisTick: true
      })
    }
    return removed
  }

  createOverlay (value: string | OverlayCreate | Array<string | OverlayCreate>): Nullable<string> | Array<Nullable<string>> {
    const overlays: OverlayCreate[] = []
    const appointPaneFlags: boolean[] = []

    const build: ((overlay: OverlayCreate) => void) = overlay => {
      if (!isValid(overlay.paneId) || this.getDrawPaneById(overlay.paneId) === null) {
        overlay.paneId = PaneIdConstants.CANDLE
        appointPaneFlags.push(false)
      } else {
        appointPaneFlags.push(true)
      }
      overlays.push(overlay)
    }

    if (isString(value)) {
      build({ name: value })
    } else if (isArray<Array<string | OverlayCreate>>(value)) {
      (value as Array<string | OverlayCreate>).forEach(v => {
        let overlay: Nullable<OverlayCreate> = null
        if (isString(v)) {
          overlay = { name: v }
        } else {
          overlay = v
        }
        build(overlay)
      })
    } else {
      build(value as OverlayCreate)
    }
    const ids = this._chartStore.addOverlays(overlays, appointPaneFlags)
    this._chartEvent.overlayCreated()
    if (isArray(value)) {
      return ids
    }
    return ids[0]
  }

  /** Internal: the store removed the drawing in progress. */
  progressOverlayRemoved (): void {
    this._chartEvent.progressOverlayRemoved()
  }

  getOverlays (filter?: OverlayFilter): Overlay[] {
    return this._chartStore.getOverlaysByFilter(filter ?? {})
  }

  getSelectedOverlayIds (): string[] {
    return this._chartStore.getSelectedOverlayIds()
  }

  setSelectedOverlayIds (ids: string[]): void {
    this._chartStore.setSelectedOverlayIds(ids)
  }

  getSelectedIndicator (): Nullable<string> {
    return this._chartStore.getSelectedIndicator()
  }

  setSelectedIndicator (name: Nullable<string>): void {
    this._chartStore.setSelectedIndicator(name)
  }

  /**
   * Deselect everything, as a click on empty space does: the clicked overlay
   * (whose handles are drawn, and whose `onDeselected` fires) as well as the
   * selection set. `setSelectedOverlayIds([])` alone leaves the clicked one.
   */
  clearOverlaySelection (): void {
    const { paneId } = this._chartStore.getClickOverlayInfo()
    this._chartStore.setClickOverlayInfo(
      { paneId, overlay: null, figureType: 'none', figureIndex: -1, figure: null },
      () => false,
      (overlay) => {
        // No pointer event behind a programmatic deselect: handlers get the chart and the overlay.
        overlay.onDeselected?.({ chart: this, overlay } as unknown as Parameters<NonNullable<typeof overlay.onDeselected>>[0])
        return true
      }
    )
    this._chartStore.setSelectedOverlayIds([])
  }

  nudgeOverlays (ids: string[], direction: OverlayNudgeDirection): boolean {
    return this._chartStore.nudgeOverlays(ids, direction)
  }

  overrideOverlay (override: OverlayOverride): boolean {
    return this._chartStore.overrideOverlay(override)
  }

  removeOverlay (filter?: OverlayFilter): boolean {
    return this._chartStore.removeOverlay(filter ?? {})
  }

  setPaneOptions (options: PaneOptions): void {
    let shouldMeasureHeight = false
    let shouldLayout = false
    let shouldSort = false
    const validId = isValid(options.id)
    for (const currentPane of this._drawPanes) {
      const currentPaneId = currentPane.getId()
      if ((validId && options.id === currentPaneId) || !validId) {
        if (currentPaneId !== PaneIdConstants.X_AXIS) {
          if (isNumber(options.height) && options.height > 0) {
            const minHeight = Math.max(options.minHeight ?? currentPane.getOptions().minHeight, 0)
            const height = Math.max(minHeight, options.height)
            shouldLayout = true
            shouldMeasureHeight = true
            currentPane.setOriginalBounding({ height })
            // What the pane gives up (or takes): its height now less the new
            // one, as every other caller passes it. Upstream passed `-height`,
            // taking the pane's whole height from the price pane on every
            // call, even one that changed nothing. Once that drove the price
            // pane to its minimum the shortfall was ADDED to this pane, so
            // re-applying a saved layout (once per script as each starts)
            // grew panes it should have left alone.
            this._recalculatePaneHeight(currentPane, height, currentPane.getBounding().height - height)
          }
          if (
            isValid(options.state) &&
            currentPane.getOptions().state !== options.state
          ) {
            shouldMeasureHeight = true
            shouldLayout = true
            const state = options.state
            switch (state) {
              case 'maximize': {
                const maximizePane = this._drawPanes.find(pane => {
                  const paneId = pane.getId()
                  return pane.getOptions().state === 'maximize' && paneId !== PaneIdConstants.X_AXIS
                })
                if (!isValid(maximizePane)) {
                  if (currentPane.getOptions().state === 'normal') {
                    currentPane.setOriginalBounding({ height: currentPane.getBounding().height })
                  }
                  currentPane.setOptions({ state })
                  const totalHeight = this._chartBounding.height
                  currentPane.setBounding({ height: totalHeight - this._xAxisPane.getBounding().height })
                  this._drawPanes.forEach(pane => {
                    if (pane.getId() !== PaneIdConstants.X_AXIS && pane.getId() !== currentPaneId) {
                      // ALTD-1904 — snapshot each sibling's live
                      // bounding into its originalBounding before
                      // hiding, so restore knows where to put it
                      // back. Panes never resized via setPaneOptions
                      // start with originalBounding.height = 0
                      // (default), and separator-drag doesn't
                      // update it either — the previous code read
                      // the stale 0 here and restore then padded
                      // the sibling out from 0, redistributing
                      // freed space instead of preserving the
                      // user's layout.
                      //
                      // Zero the sibling's live bounding AFTER
                      // the snapshot so the layout's top-loop
                      // (which advances `top` by pane.height
                      // regardless of visibility) doesn't push
                      // the maximised pane's `bounding.top` past
                      // where the DOM actually places it. Hidden
                      // panes are `display: none` so they take 0
                      // DOM space — the engine-tracked top must
                      // agree, otherwise the mouse-to-value math
                      // is off by the total height of the hidden
                      // in-between panes and the crosshair floats
                      // above the cursor.
                      pane.setOriginalBounding({ height: pane.getBounding().height })
                      pane.setBounding({ height: 0 })
                      pane.setVisible(false)
                      this._separatorPanes.get(pane)?.setVisible(false)
                    }
                  })
                }
                break
              }
              case 'minimize': {
                const height = currentPane.getBounding().height
                const currentState = currentPane.getOptions().state
                let changeHeight = height - PANE_MIN_HEIGHT
                if (currentState === 'maximize') {
                  changeHeight = currentPane.getOriginalBounding().height - PANE_MIN_HEIGHT
                }
                if (
                  this._recalculatePaneHeight(
                    currentPane,
                    PANE_MIN_HEIGHT,
                    changeHeight
                  )
                ) {
                  if (currentState === 'normal') {
                    currentPane.setOriginalBounding({ height })
                  }
                  currentPane.setOptions({ state })
                }
                this._drawPanes.forEach(pane => {
                  if (pane.getId() !== PaneIdConstants.X_AXIS) {
                    pane.setVisible(true)
                    this._separatorPanes.get(pane)?.setVisible(true)
                  }
                })
                break
              }
              default: {
                const height = currentPane.getOriginalBounding().height
                if (currentPaneId === PaneIdConstants.CANDLE) {
                  // ALTD-1904 — candle is the leftover pane in
                  // the layout's measureHeight phase, so
                  // restoring it just needs a clean state flip.
                  // `_recalculatePaneHeight`'s else branch would
                  // add candle's shrinkage-back-to-normal (the
                  // ~800→670 delta) to the sibling indicators,
                  // bloating them; layout would then hand candle
                  // an even smaller leftover — the pane visibly
                  // shrank every restore cycle. Restoring each
                  // sibling's bounding to its snapshotted
                  // originalBounding below lets layout give
                  // candle exactly what it had.
                  currentPane.setBounding({ height })
                  currentPane.setOptions({ state })
                } else if (
                  this._recalculatePaneHeight(
                    currentPane,
                    height,
                    currentPane.getBounding().height - height
                  )
                ) {
                  currentPane.setOptions({ state })
                }
                this._drawPanes.forEach(pane => {
                  if (pane.getId() !== PaneIdConstants.X_AXIS) {
                    if (pane.getId() !== currentPaneId) {
                      // Restore each sibling to the height it had
                      // right before the maximize (snapshotted
                      // into its originalBounding at maximize
                      // time). Without this the sibling keeps
                      // whatever height maximize left it at
                      // (the snapshot value in bounding, which
                      // was correct — but `_recalculatePaneHeight`
                      // above may have mutated it for the
                      // indicator-currentPane branch, and re-
                      // asserting the snapshot is the
                      // idempotent restore.)
                      pane.setBounding({ height: pane.getOriginalBounding().height })
                    }
                    pane.setVisible(true)
                    this._separatorPanes.get(pane)?.setVisible(true)
                  }
                })
                break
              }
            }
          }
        }
        if (isValid(options.axis) || isValid(options.secondaryAxis)) {
          shouldLayout = true
        }
        // Moving a pane: without the sort the new order was stored and never
        // shown, so a host restoring a saved pane order got creation order.
        if (
          currentPaneId !== PaneIdConstants.X_AXIS &&
          isNumber(options.order) &&
          currentPane.getOptions().order !== options.order
        ) {
          shouldSort = true
          shouldLayout = true
          shouldMeasureHeight = true
        }
        const ops = { ...options }
        if (currentPaneId === PaneIdConstants.X_AXIS) delete ops.order
        delete ops.state
        currentPane.setOptions(ops)
        if (currentPaneId === options.id) {
          break
        }
      }
    }
    if (shouldLayout) {
      this.layout({
        sort: shouldSort,
        measureHeight: shouldMeasureHeight,
        measureWidth: true,
        update: true,
        buildYAxisTick: true,
        forceBuildYAxisTick: true
      })
    }
  }

  getPaneOptions (id?: string): Nullable<PaneOptions> | PaneOptions[] {
    // `options.height` only ever holds what was last passed to
    // `setPaneOptions`, so it goes stale the moment a separator is dragged.
    // Report the live height instead — and while a pane is maximised, the
    // height worth reporting is the one snapshotted before it took over the
    // widget, since that is what restoring it puts back. This is what makes
    // the layout round-trip through a host's storage.
    const withLiveHeight = (pane: DrawPane): PaneOptions => {
      const options = pane.getOptions()
      // A maximised pane's live bounding is the whole widget, and its hidden
      // siblings' are zero — in both cases the height worth reporting is the
      // one snapshotted before the maximise, which is what a restore puts back.
      const useOriginal = options.state === 'maximize' || !pane.getVisible()
      const height = useOriginal
        ? pane.getOriginalBounding().height
        : pane.getBounding().height
      return { ...options, height }
    }
    if (isValid(id)) {
      const pane = this.getDrawPaneById(id)
      return isValid(pane) ? withLiveHeight(pane) : null
    }
    return this._drawPanes.map(withLiveHeight)
  }

  setZoomEnabled (enabled: boolean): void {
    this._chartStore.setZoomEnabled(enabled)
  }

  isZoomEnabled (): boolean {
    return this._chartStore.isZoomEnabled()
  }

  setOverlayInteractionEnabled (enabled: boolean): void {
    this._chartStore.setOverlayInteractionEnabled(enabled)
  }

  isOverlayInteractionEnabled (): boolean {
    return this._chartStore.isOverlayInteractionEnabled()
  }

  setZoomAnchor (anchor: ZoomAnchor): void {
    this._chartStore.setZoomAnchor(anchor)
  }

  getZoomAnchor (): ZoomAnchor {
    return this._chartStore.getZoomAnchor()
  }

  setScrollEnabled (enabled: boolean): void {
    this._chartStore.setScrollEnabled(enabled)
  }

  setBarColorResolver (resolver: Nullable<(data: KLineData) => Nullable<string>>): void {
    this._chartStore.setBarColorResolver(resolver)
  }

  setOverlayVisibilityResolver (resolver: Nullable<(overlay: Overlay) => boolean>): void {
    this._chartStore.setOverlayVisibilityResolver(resolver)
  }

  setFootprintResolver (resolver: Nullable<(data: KLineData) => Nullable<FootprintBarData>>): void {
    this._chartStore.setFootprintResolver(resolver)
  }

  isScrollEnabled (): boolean {
    return this._chartStore.isScrollEnabled()
  }

  scrollByDistance (distance: number, animationDuration?: number): void {
    const duration = isNumber(animationDuration) && animationDuration > 0 ? animationDuration : 0
    this._chartStore.startScroll()
    if (duration > 0) {
      const animation = new Animation({ duration })
      animation.doFrame(frameTime => {
        const progressDistance = distance * (frameTime / duration)
        this._chartStore.scroll(progressDistance)
      })
      animation.start()
    } else {
      this._chartStore.scroll(distance)
    }
  }

  scrollToRealTime (animationDuration?: number): void {
    const { bar: barSpace } = this._chartStore.getBarSpace()
    const difBarCount = this._chartStore.getLastBarRightSideDiffBarCount() - this._chartStore.getInitialOffsetRightDistance() / barSpace
    const distance = difBarCount * barSpace
    this.scrollByDistance(distance, animationDuration)
  }

  scrollToDataIndex (dataIndex: number, animationDuration?: number): void {
    const distance = (
      this._chartStore.getLastBarRightSideDiffBarCount() + (this.getDataList().length - 1 - dataIndex)
    ) * this._chartStore.getBarSpace().bar
    this.scrollByDistance(distance, animationDuration)
  }

  scrollToTimestamp (timestamp: number, animationDuration?: number): void {
    const dataIndex = binarySearchNearest(this.getDataList(), 'timestamp', timestamp)
    this.scrollToDataIndex(dataIndex, animationDuration)
  }

  zoomAtCoordinate (scale: number, coordinate?: Coordinate, animationDuration?: number): void {
    const duration = isNumber(animationDuration) && animationDuration > 0 ? animationDuration : 0
    const { bar: barSpace } = this._chartStore.getBarSpace()
    const scaleBarSpace = barSpace * scale
    const difSpace = scaleBarSpace - barSpace
    if (duration > 0) {
      let prevProgressBarSpace = 0
      const animation = new Animation({ duration })
      animation.doFrame(frameTime => {
        const progressBarSpace = difSpace * (frameTime / duration)
        const scale = (progressBarSpace - prevProgressBarSpace) / this._chartStore.getBarSpace().bar * SCALE_MULTIPLIER
        this._chartStore.zoom(scale, coordinate ?? null, 'main')
        prevProgressBarSpace = progressBarSpace
      })
      animation.start()
    } else {
      this._chartStore.zoom(difSpace / barSpace * SCALE_MULTIPLIER, coordinate ?? null, 'main')
    }
  }

  zoomAtDataIndex (scale: number, dataIndex: number, animationDuration?: number): void {
    const x = this._chartStore.dataIndexToCoordinate(dataIndex)
    this.zoomAtCoordinate(scale, { x, y: 0 }, animationDuration)
  }

  zoomAtTimestamp (scale: number, timestamp: number, animationDuration?: number): void {
    const dataIndex = binarySearchNearest(this.getDataList(), 'timestamp', timestamp)
    this.zoomAtDataIndex(scale, dataIndex, animationDuration)
  }

  async setVisibleRange (range: { from: number; to: number }): Promise<void> {
    if (this._chartStore.isInitLoadInFlight()) {
      await this._queueInitAction(async () => { await this.setVisibleRange(range) })
      return
    }
    const dataList = this.getDataList()
    if (dataList.length === 0) return
    const firstTimestamp = dataList[0].timestamp
    if (range.from >= firstTimestamp) {
      this._applyVisibleRange(range)
      return
    }
    const firstCandleTime = await this._chartStore.fetchFirstCandleTime()
    if (firstCandleTime !== null && range.from < firstCandleTime) {
      throw createSetVisibleRangeError('no_data_at_time', {
        timestamp: range.from,
        firstCandleTime,
        period: this._chartStore.getPeriod()
      })
    }
    await new Promise<void>(resolve => {
      this._chartStore.loadRangeBackward(range.from, firstTimestamp, () => {
        this._applyVisibleRange(range)
        resolve()
      })
    })
  }

  async resetView (): Promise<void> {
    if (this._chartStore.isInitLoadInFlight()) {
      await this._queueInitAction(async () => { await this.resetView() })
      return
    }
    this._chartStore.setBarSpace(this._chartStore.getDefaultBarSpace())
    this._chartStore.setOffsetRightDistance(this._chartStore.getDefaultOffsetRightDistance(), true)
  }

  // Single-slot queue shared by setVisibleRange and resetView. Latest call
  // wins: enqueueing supersedes any pending action, resolving its promise
  // cleanly without applying. Drained on `onInitLoadComplete`.
  private async _queueInitAction (apply: () => Promise<void>): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this._pendingInitAction?.resolve()
      this._pendingInitAction = { apply, resolve, reject }
    })
  }

  private async _drainPendingInitAction (): Promise<void> {
    const pending = this._pendingInitAction
    if (pending === null) return
    this._pendingInitAction = null
    try {
      await pending.apply()
      pending.resolve()
    } catch (err) {
      pending.reject(err instanceof Error ? err : new Error(String(err)))
    }
  }

  private _applyVisibleRange (range: { from: number; to: number }): void {
    const dataList = this.getDataList()
    if (dataList.length === 0) return
    const fromIndex = binarySearchNearest(dataList, 'timestamp', range.from)
    const toIndex = binarySearchNearest(dataList, 'timestamp', range.to)
    const barCount = Math.max(toIndex - fromIndex + 1, 1)
    const totalBarSpace = this._chartStore.getTotalBarSpace()
    const newBarSpace = totalBarSpace / barCount
    this._chartStore.setBarSpace(newBarSpace)
    this.scrollToDataIndex(toIndex)
  }

  convertToPixel (points: Partial<Point> | Array<Partial<Point>>, filter?: ConvertFilter): Partial<Coordinate> | Array<Partial<Coordinate>> {
    const { paneId = PaneIdConstants.CANDLE, absolute = false } = filter ?? {}
    let coordinates: Array<Partial<Coordinate>> = []
    if (paneId !== PaneIdConstants.X_AXIS) {
      const pane = this.getDrawPaneById(paneId)
      if (pane !== null) {
        const bounding = pane.getBounding()
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
        // @ts-expect-error
        const ps: Array<Partial<Point>> = [].concat(points)
        const xAxis = this._xAxisPane.getAxisComponent()
        const yAxis = pane.getAxisComponent()
        coordinates = ps.map(point => {
          const coordinate: Partial<Coordinate> = {}
          let dataIndex = point.dataIndex
          if (isNumber(point.timestamp)) {
            dataIndex = this._chartStore.timestampToDataIndex(point.timestamp)
          }
          if (isNumber(dataIndex)) {
            coordinate.x = xAxis.convertToPixel(dataIndex)
          }
          if (isNumber(point.value)) {
            const y = yAxis.convertToPixel(point.value)
            coordinate.y = absolute ? bounding.top + y : y
          }
          return coordinate
        })
      }
    }
    return isArray(points) ? coordinates : (coordinates[0] ?? {})
  }

  convertFromPixel (coordinates: Array<Partial<Coordinate>>, filter?: ConvertFilter): Partial<Point> | Array<Partial<Point>> {
    const { paneId = PaneIdConstants.CANDLE, absolute = false } = filter ?? {}
    let points: Array<Partial<Point>> = []
    if (paneId !== PaneIdConstants.X_AXIS) {
      const pane = this.getDrawPaneById(paneId)
      if (pane !== null) {
        const bounding = pane.getBounding()
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
        // @ts-expect-error
        const cs: Array<Partial<Coordinate>> = [].concat(coordinates)
        const xAxis = this._xAxisPane.getAxisComponent()
        const yAxis = pane.getAxisComponent()
        points = cs.map(coordinate => {
          const point: Partial<Point> = {}
          if (isNumber(coordinate.x)) {
            const dataIndex = xAxis.convertFromPixel(coordinate.x)
            point.dataIndex = dataIndex
            point.timestamp = this._chartStore.dataIndexToTimestamp(dataIndex) ?? undefined
          }
          if (isNumber(coordinate.y)) {
            const y = absolute ? coordinate.y - bounding.top : coordinate.y
            point.value = yAxis.convertFromPixel(y)
          }
          return point
        })
      }
    }
    return isArray(coordinates) ? points : (points[0] ?? {})
  }

  executeAction (type: ActionType, data: Nullable<Crosshair>): void {
    switch (type) {
      case 'onCrosshairChange': {
        let crosshair: Nullable<Crosshair> = null
        if (isValid(data)) {
          crosshair = { ...data }
          crosshair.paneId ??= PaneIdConstants.CANDLE
        }
        this._chartStore.setCrosshair(crosshair, { notExecuteAction: true })
        break
      }
      default: { break }
    }
  }

  subscribeAction (type: ActionType, callback: ActionCallback): void {
    this._chartStore.subscribeAction(type, callback)
  }

  unsubscribeAction (type: ActionType, callback?: ActionCallback): void {
    this._chartStore.unsubscribeAction(type, callback)
  }

  getConvertPictureUrl (includeOverlay?: boolean, type?: 'png' | 'jpeg' | 'bmp', backgroundColor?: string): string {
    return this.getConvertPictureCanvas(includeOverlay, backgroundColor).toDataURL(`image/${type ?? 'jpeg'}`)
  }

  getConvertPictureCanvas (includeOverlay?: boolean, backgroundColor?: string): HTMLCanvasElement {
    const { width, height } = this._chartBounding
    const canvas = createDom('canvas', {
      width: `${width}px`,
      height: `${height}px`,
      boxSizing: 'border-box'
    })
    const ctx = canvas.getContext('2d')!
    const pixelRatio = getPixelRatio(canvas)
    canvas.width = width * pixelRatio
    canvas.height = height * pixelRatio
    ctx.scale(pixelRatio, pixelRatio)

    ctx.fillStyle = backgroundColor ?? '#FFFFFF'
    ctx.fillRect(0, 0, width, height)
    const overlayFlag = includeOverlay ?? false
    this._drawPanes.forEach(pane => {
      const separatorPane = this._separatorPanes.get(pane)
      if (isValid(separatorPane)) {
        const separatorBounding = separatorPane.getBounding()
        drawCanvas(
          ctx, separatorPane.getImage(overlayFlag),
          separatorBounding.left, separatorBounding.top, separatorBounding.width, separatorBounding.height
        )
      }

      const bounding = pane.getBounding()
      drawCanvas(
        ctx, pane.getImage(overlayFlag),
        0, bounding.top, width, bounding.height
      )
    })
    return canvas
  }

  resize (): void {
    this._cacheChartBounding()
    this.layout({
      measureHeight: true,
      measureWidth: true,
      update: true,
      buildYAxisTick: true,
      forceBuildYAxisTick: true

    })
  }

  destroy (): void {
    if (this._pendingInitAction !== null) {
      this._pendingInitAction.reject(createSetVisibleRangeError('aborted', { reason: 'chart_destroyed' }))
      this._pendingInitAction = null
    }
    this._chartStore.unsubscribeAction('onInitLoadComplete', this._onInitLoadCompleteHandler)
    this._chartEvent.destroy()
    this._drawPanes.forEach(pane => {
      pane.destroy()
    })
    this._drawPanes = []
    this._separatorPanes.clear()
    this._chartStore.destroy()
    this._container.removeChild(this._chartContainer)
  }
}
