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
import EventHandlerImp, { type EventHandler, type MouseTouchEvent, TOUCH_MIN_RADIUS } from './common/EventHandler'
import type Coordinate from './common/Coordinate'
import { UpdateLevel } from './common/Updater'
import type Crosshair from './common/Crosshair'
import { requestAnimationFrame, cancelAnimationFrame } from './common/utils/compatible'
import { isFunction, isNumber, isString, isValid } from './common/utils/typeChecks'
import { yAxisWheelRangeFactor } from './common/utils/yAxisWheelZoom'

import { checkOverlayFigureEvent } from './component/Overlay'
import type { AxisRange } from './component/Axis'
import type YAxis from './component/YAxis'
import type XAxis from './component/XAxis'

import type Chart from './Chart'
import type Pane from './pane/Pane'
import type DrawPane from './pane/DrawPane'
import { PaneIdConstants } from './pane/types'
import type Widget from './widget/Widget'
import { WidgetNameConstants, REAL_SEPARATOR_HEIGHT, TOUCH_SEPARATOR_HEIGHT } from './widget/types'
import { touchDrawAnchor } from './common/touchDrawAnchor'

interface EventTriggerWidgetInfo {
  pane: Nullable<Pane>
  widget: Nullable<Widget>
}

export default class Event implements EventHandler {
  private readonly _container: HTMLElement
  private readonly _chart: Chart
  private readonly _event: EventHandlerImp

  // 惯性滚动开始时间
  private _flingStartTime = new Date().getTime()
  // 惯性滚动定时器
  private _flingScrollRequestId: Nullable<number> = null
  // 开始滚动时坐标点
  private _startScrollCoordinate: Nullable<Coordinate> = null
  // 开始触摸时坐标
  private _touchCoordinate: Nullable<Coordinate> = null
  // 是否是取消了十字光标
  private _touchCancelCrosshair = false
  // 是否缩放过
  private _touchZoomed = false
  // 用来记录捏合缩放的尺寸
  private _pinchScale = 1

  private _mouseDownWidget: Nullable<Widget> = null
  // The axis a touch started on: a touch axis drag stays with it after the
  // finger leaves the narrow strip, as `pressedMouseMoveEvent` does for mouse.
  private _touchAxisWidget: Nullable<Widget> = null
  // The pane separator a touch started on: the drag resizes the panes until
  // the finger lifts, wherever it has moved to.
  private _touchSeparatorWidget: Nullable<Widget> = null

  // Marquee drag (Cmd/Ctrl + drag on empty chart space) — where the press
  // landed, in pane-local pixels, plus which pane it belongs to. Non-null for
  // the life of the gesture; while set, the drag selects instead of scrolling.
  private _selectionStart: Nullable<{ paneId: string, x: number, y: number }> = null

  private _prevYAxisRange: Nullable<AxisRange> = null
  // The y-axis a drag has moved, reported once when the drag ends.
  private _yAxisRangeChanged: Nullable<YAxis> = null

  /** An axis drag's start: the time axis' local x and bar space, the price
   *  axis' local y. Null between drags. */
  private _xAxisStartScale: Nullable<{ x: number, barSpace: number }> = null

  private _yAxisStartScaleY: Nullable<number> = null

  private _mouseMoveTriggerWidgetInfo: EventTriggerWidgetInfo = { pane: null, widget: null }

  // Defer single-click action so a following double-click can cancel it.
  private _pendingClickTimer: ReturnType<typeof setTimeout> | null = null

  private _measureDismiss: Nullable<() => void> = null

  // Touch drawing, the TradingView mobile way: while a tool is drawing, a
  // crosshair stands in for the finger. A drag anywhere moves it by the
  // finger's delta, like a trackpad, so the finger never covers the point,
  // and a tap places the point at the crosshair, not under the finger.
  // `_touchDrawPoint` is that crosshair, main-widget-local and unsnapped (the
  // overlay applies magnet itself); it is kept after a drawing ends so the
  // next one starts where this one left off. `_touchDraw` is the drag in
  // progress: where the finger and the crosshair were when it began.
  private _touchDrawPoint: Nullable<{ paneId: string, x: number, y: number }> = null
  private _touchDraw: Nullable<{ fingerX: number, fingerY: number, fromX: number, fromY: number }> = null
  // The drawing being placed by touch, and whether the crosshair has moved since
  // the last tap: what the host's step guide reads ("Move…" / "Tap…"). Null when
  // there is none, or the mouse has taken over.
  private _touchDrawId: Nullable<string> = null
  private _touchDrawMoved = false
  // Whether the last press anywhere on the page was a finger — the drawing
  // tool is picked outside the chart, so the chart's own events can't say.
  private _lastInputTouch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  // Whether that press was a pen (S Pen, a laptop stylus). A pen reaches the
  // chart as touch events too, but places points where it lands (touchDrawAnchor).
  private _lastInputPen = false
  private readonly _onDocumentPointerDown = (e: PointerEvent): void => {
    this._lastInputTouch = e.pointerType === 'touch'
    this._lastInputPen = e.pointerType === 'pen'
    if (this._chart.getChartStore().setTouchInput(this._lastInputTouch || this._lastInputPen)) {
      this._chart.updatePane(UpdateLevel.Overlay)
    }
  }

  // Where the mouse last was, and whether a button was down, so a modifier
  // pressed or released with the mouse at rest can redo that move.
  private _lastMouse: Nullable<{ event: MouseTouchEvent, pressed: boolean }> = null
  /**
   * Shift (snap) and Cmd/Ctrl (magnet) are read off the mouse event, so
   * holding one changed nothing until the mouse moved, and it looked as if the
   * key did nothing. TradingView redraws on the key itself: here the last move
   * is replayed with the keys as they now are, while a drawing is being placed
   * or dragged.
   */
  private readonly _onModifierKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Meta') return
    const last = this._lastMouse
    if (last === null) return
    const store = this._chart.getChartStore()
    if (!store.isOverlayDrawing() && store.getPressedOverlayInfo().overlay === null) return
    const event = { ...last.event, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey }
    last.event = event
    if (last.pressed) this.pressedMouseMoveEvent(event)
    else this.mouseMoveEvent(event)
    this._chart.updatePane(UpdateLevel.Overlay)
  }

  constructor (container: HTMLElement, chart: Chart) {
    this._container = container
    this._chart = chart
    this._event = new EventHandlerImp(container, this, {
      treatVertDragAsPageScroll: () => false,
      treatHorzDragAsPageScroll: () => false,
      isOverlayDrawing: () => chart.getChartStore().isOverlayDrawing()
    })
    container.ownerDocument.addEventListener('pointerdown', this._onDocumentPointerDown, { capture: true, passive: true })
    container.ownerDocument.addEventListener('keydown', this._onModifierKey)
    container.ownerDocument.addEventListener('keyup', this._onModifierKey)
  }

  /** Called by the chart after `createOverlay`: a tool picked by touch shows its crosshair straight away. */
  overlayCreated (): void {
    if (!this._lastInputTouch || !this._isTouchDrawing()) {
      // It may have replaced the drawing that was being placed by touch.
      if (this._touchDrawId !== null && !this._isTouchDrawSession()) this._endTouchDrawSession()
      return
    }
    // TradingView starts from the crosshair already on the chart, if there is one.
    const crosshair = this._chart.getChartStore().getCrosshair()
    if (isString(crosshair.paneId) && isNumber(crosshair.x) && isNumber(crosshair.y)) {
      this._touchDrawPoint = { paneId: crosshair.paneId, x: crosshair.x, y: crosshair.y }
    }
    this._startTouchDrawSession()
    this._showTouchDrawPoint(this._ensureTouchDrawPoint())
    this._emitTouchDrawing()
    this._chart.updatePane(UpdateLevel.Overlay)
  }

  /**
   * Tells the host where a touch drawing stands, for a step guide:
   * `{ id, placed, total, moved }` (`total` null for an open-ended path), or null
   * when it is over. `moved` — the crosshair moved since the last tap, so the
   * next step is a tap.
   */
  private _emitTouchDrawing (): void {
    const chartStore = this._chart.getChartStore()
    const info = chartStore.getProgressOverlayInfo()
    if (info === null || !this._isTouchDrawSession()) {
      this._endTouchDrawSession()
      return
    }
    const { overlay } = info
    chartStore.executeAction('onTouchDrawingChange', {
      id: overlay.id,
      placed: overlay.currentStep - 1,
      total: overlay.totalStep === Number.MAX_SAFE_INTEGER ? null : overlay.totalStep - 1,
      moved: this._touchDrawMoved
    })
  }

  private _startTouchDrawSession (): void {
    this._touchDrawId = this._chart.getChartStore().getProgressOverlayInfo()?.overlay.id ?? null
    this._touchDrawMoved = false
  }

  /** Touch is no longer placing a drawing: the step guide goes. */
  private _endTouchDrawSession (): void {
    this._touchDrawId = null
    this._chart.getChartStore().executeAction('onTouchDrawingChange', null)
  }

  /** The drawing placed by touch is still the one in progress. */
  private _isTouchDrawSession (): boolean {
    return this._isTouchDrawing() && this._chart.getChartStore().getProgressOverlayInfo()?.overlay.id === this._touchDrawId
  }

  /** The drawing in progress was removed (cancelled): its touch crosshair and step guide go too. */
  progressOverlayRemoved (): void {
    if (this._touchDrawId === null) return
    this._touchCoordinate = null
    this._touchDraw = null
    this._chart.getChartStore().setCrosshair(undefined, { notInvalidate: true })
    this._emitTouchDrawing()
  }

  /** Point-by-point drawing in progress. A freehand (continuous) tool still draws under the finger. */
  private _isTouchDrawing (): boolean {
    const info = this._chart.getChartStore().getProgressOverlayInfo()
    return info !== null && info.overlay.isDrawing() && !info.overlay.isContinuousDrawing()
  }

  /** The touch crosshair, in the pane the drawing lives in — centred there when it has none yet. */
  private _ensureTouchDrawPoint (): { paneId: string, x: number, y: number } {
    const info = this._chart.getChartStore().getProgressOverlayInfo()
    // Before the first point the drawing can still go to any pane; after, it is fixed.
    const paneId = info !== null && !info.overlay.isStart()
      ? info.paneId
      : (this._touchDrawPoint?.paneId ?? info?.paneId ?? PaneIdConstants.CANDLE)
    const pane = this._chart.getDrawPaneById(paneId) ?? this._chart.getDrawPaneById(PaneIdConstants.CANDLE)
    const resolvedId = pane?.getId() ?? PaneIdConstants.CANDLE
    if (this._touchDrawPoint?.paneId !== resolvedId) {
      const bounding = pane?.getMainWidget().getBounding()
      this._touchDrawPoint = { paneId: resolvedId, x: (bounding?.width ?? 0) / 2, y: (bounding?.height ?? 0) / 2 }
    }
    return this._touchDrawPoint
  }

  private _touchDrawEvent (point: Coordinate, base?: MouseTouchEvent): MouseTouchEvent {
    return { pageX: base?.pageX ?? 0, pageY: base?.pageY ?? 0, ...(base ?? {}), x: point.x, y: point.y, isTouch: true }
  }

  /** Shows the crosshair at the touch point and previews the drawing there. */
  private _showTouchDrawPoint (point: { paneId: string, x: number, y: number }, base?: MouseTouchEvent): void {
    const chartStore = this._chart.getChartStore()
    // Marks touch-crosshair mode, so a later ordinary touch away from it clears it.
    this._touchCoordinate = { x: point.x, y: point.y }
    chartStore.setCrosshair({ x: point.x, y: point.y, paneId: point.paneId }, { notInvalidate: true })
    this._chart.getDrawPaneById(point.paneId)?.getMainWidget().dispatchEvent('mouseMoveEvent', this._touchDrawEvent(point, base))
  }

  /** A tap while drawing: commits the point at the crosshair (`mouseDoubleClickEvent` finishes a path). */
  private _placeTouchDrawPoint (name: 'mouseClickEvent' | 'mouseDoubleClickEvent', base: MouseTouchEvent): void {
    const point = this._ensureTouchDrawPoint()
    this._chart.getDrawPaneById(point.paneId)?.getMainWidget().dispatchEvent(name, this._touchDrawEvent(point, base))
    if (this._isTouchDrawing()) {
      // Next point, or a new drawing when the host keeps the tool armed.
      this._startTouchDrawSession()
      this._showTouchDrawPoint(this._ensureTouchDrawPoint(), base)
    } else {
      this._touchCoordinate = null
      this._chart.getChartStore().setCrosshair(undefined, { notInvalidate: true })
    }
    this._emitTouchDrawing()
    this._chart.updatePane(UpdateLevel.Overlay)
  }

  pinchStartEvent (): boolean {
    this._touchZoomed = true
    this._pinchScale = 1
    return true
  }

  pinchEvent (e: MouseTouchEvent, scale: number): boolean {
    const { pane, widget } = this._findWidgetByEvent(e)
    if (pane?.getId() !== PaneIdConstants.X_AXIS && widget?.getName() === WidgetNameConstants.MAIN) {
      const event = this._makeWidgetEvent(e, widget)
      const zoomScale = (scale - this._pinchScale) * 5
      this._pinchScale = scale
      // TradingView: a pinch zooms at the point between the fingers (fixed
      // when it starts), whatever anchor the wheel uses.
      this._chart.getChartStore().zoom(zoomScale, { x: event.x, y: event.y }, 'main', true)
      return true
    }
    return false
  }

  mouseWheelHortEvent (e: MouseTouchEvent, distance: number): boolean {
    // Sideways/Shift+wheel over the price axis must not scroll time; TradingView does nothing there.
    const hortName = this._findWidgetByEvent(e).widget?.getName()
    if (hortName === WidgetNameConstants.Y_AXIS || hortName === WidgetNameConstants.Y_AXIS_SECONDARY) {
      return true
    }
    const store = this._chart.getChartStore()
    store.startScroll()
    store.scroll(distance)
    return true
  }

  mouseWheelVertEvent (e: MouseTouchEvent, scale: number): boolean {
    const { widget } = this._findWidgetByEvent(e)
    const event = this._makeWidgetEvent(e, widget)
    const name = widget?.getName()
    if (name === WidgetNameConstants.MAIN) {
      // Cmd/Ctrl + wheel always zooms at the cursor, whatever anchor is configured.
      const atCursor = event.metaKey === true || event.ctrlKey === true
      this._chart.getChartStore().zoom(scale, { x: event.x, y: event.y }, 'main', atCursor)
      return true
    }
    if (name === WidgetNameConstants.X_AXIS) {
      // TradingView: the wheel over the time axis zooms, holding the right
      // edge (the last bar while it's on screen, per the xAxis anchor);
      // Cmd/Ctrl zooms at the cursor instead.
      const atCursor = event.metaKey === true || event.ctrlKey === true
      const x = atCursor ? event.x : widget!.getBounding().width
      this._chart.getChartStore().zoom(scale, { x }, 'xAxis', atCursor)
      return true
    }
    if (name === WidgetNameConstants.Y_AXIS_SECONDARY) {
      // The secondary axis auto-ranges only; swallow the wheel so the page doesn't scroll.
      return true
    }
    if (name === WidgetNameConstants.Y_AXIS) {
      const yAxis = (widget as Widget<DrawPane<YAxis>>).getPane().getAxisComponent()
      if (!yAxis.scrollZoomEnabled) {
        return true
      }
      // Same anchor as the axis drag: the range centre.
      this._applyYAxisRange(yAxis, { ...yAxis.getRange() }, yAxisWheelRangeFactor(scale))
      // A wheel step has no end event of its own: each one is reported.
      this._reportYAxisRangeChange()
      return true
    }
    return false
  }

  mouseDownEvent (e: MouseTouchEvent): boolean {
    const { pane, widget } = this._findWidgetByEvent(e)
    this._mouseDownWidget = widget
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.SEPARATOR: {
          return widget.dispatchEvent('mouseDownEvent', event)
        }
        case WidgetNameConstants.MAIN: {
          // The mouse takes over a drawing started by touch. A pen on a Windows
          // laptop is a mouse here, so a finger and a pen mix in one drawing.
          if (this._touchDrawId !== null) {
            this._touchCoordinate = null
            this._endTouchDrawSession()
          }
          // Shift+press starts the quick measure, before any overlay can take
          // the press: starting on a line at the current price used to grab
          // the line, and on empty space the press panned. Taking it on the
          // press gives both of TradingView's gestures: drag and release, or
          // click, move and click. A selected drawing keeps the press, so
          // Shift still axis-locks its drag and snaps its handles.
          if (this._shouldStartQuickMeasure(pane, event)) {
            this._startQuickMeasure(widget, event)
            return true
          }
          // Dispatch event first to allow overlays (e.g., continuous drawing) to consume it
          const consumed = widget.dispatchEvent('mouseDownEvent', event)
          // Cmd/Ctrl + press on empty chart space starts a marquee rather than
          // a pan. `consumed` is the test for "empty": a press that landed on
          // an overlay is consumed by it, and that gesture is the drag-to-
          // duplicate one instead.
          if (
            !consumed &&
            (event.metaKey === true || event.ctrlKey === true) &&
            !this._chart.getChartStore().isOverlayDrawing()
          ) {
            const paneId = pane?.getId() ?? ''
            this._selectionStart = { paneId, x: event.x, y: event.y }
            this._chart.getChartStore().setOverlaySelectionRect({
              paneId, x1: event.x, y1: event.y, x2: event.x, y2: event.y
            })
            return true
          }
          // Only start scrolling if the event was not consumed by an overlay
          if (!consumed) {
            const yAxis = (pane as DrawPane<YAxis>).getAxisComponent()
            if (!yAxis.getAutoCalcTickFlag()) {
              const range = yAxis.getRange()
              this._prevYAxisRange = { ...range }
            }
            this._startScrollCoordinate = { x: event.x, y: event.y }
            this._chart.getChartStore().startScroll()
          }
          return consumed
        }
        case WidgetNameConstants.X_AXIS: {
          return this._processXAxisScrollStartEvent(widget, event)
        }
        case WidgetNameConstants.Y_AXIS: {
          return this._processYAxisScaleStartEvent(widget as Widget<DrawPane<YAxis>>, event)
        }
      }
    }
    return false
  }

  mouseMoveEvent (e: MouseTouchEvent): boolean {
    this._lastMouse = e.isTouch === true ? null : { event: e, pressed: false }
    const { pane, widget } = this._findWidgetByEvent(e)
    const event = this._makeWidgetEvent(e, widget)
    if (
      this._mouseMoveTriggerWidgetInfo.pane?.getId() !== pane?.getId() ||
      this._mouseMoveTriggerWidgetInfo.widget?.getName() !== widget?.getName()
    ) {
      widget?.dispatchEvent('mouseEnterEvent', event)
      this._mouseMoveTriggerWidgetInfo.widget?.dispatchEvent('mouseLeaveEvent', event)
      this._mouseMoveTriggerWidgetInfo = { pane, widget }
    }
    if (widget !== null) {
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.MAIN: {
          const consumed = widget.dispatchEvent('mouseMoveEvent', event)
          let crosshair: Crosshair | undefined = { x: event.x, y: event.y, paneId: pane?.getId() }
          if (consumed) {
            if (widget.getForceCursor() !== 'pointer') {
              crosshair = undefined
            }
            widget.setCursor('pointer')
          } else {
            widget.setCursor('crosshair')
          }
          this._chart.getChartStore().setCrosshair(crosshair)
          return consumed
        }
        case WidgetNameConstants.SEPARATOR:
        case WidgetNameConstants.X_AXIS:
        case WidgetNameConstants.Y_AXIS:
        case WidgetNameConstants.Y_AXIS_SECONDARY: {
          const consumed = widget.dispatchEvent('mouseMoveEvent', event)
          this._chart.getChartStore().setCrosshair()
          return consumed
        }
      }
    }
    return false
  }

  pressedMouseMoveEvent (e: MouseTouchEvent): boolean {
    this._lastMouse = e.isTouch === true ? null : { event: e, pressed: true }
    const downWidget = this._mouseDownWidget
    if (downWidget !== null) {
      const downName = downWidget.getName()
      if (downName === WidgetNameConstants.SEPARATOR) {
        return downWidget.dispatchEvent('pressedMouseMoveEvent', e)
      }
      // X/Y axis scale-drags anchor to the widget the press started on, not
      // whatever's under the pointer now: the axis strip is narrow, so a
      // straight-line drag routinely carries the pointer off it — onto the
      // candle pane, or past the chart's edge — while the button is still
      // down. Re-resolving the widget from the current pointer position (as
      // below, for MAIN) would silently stop the drag the moment that
      // happens. `_makeWidgetEvent` still keys off the axis widget's own
      // bounding box, so `x`/`y` stay meaningful even once the pointer has
      // left it; `_process{X,Y}AxisScal(l)ingEvent` use `pageX`/`pageY` for
      // the actual scale delta, which are viewport-absolute regardless.
      if (downName === WidgetNameConstants.X_AXIS) {
        const event = this._makeWidgetEvent(e, downWidget)
        return this._processXAxisScrollingEvent(downWidget as Widget<DrawPane<XAxis>>, event)
      }
      if (downName === WidgetNameConstants.Y_AXIS) {
        const event = this._makeWidgetEvent(e, downWidget)
        return this._processYAxisScalingEvent(downWidget as Widget<DrawPane<YAxis>>, event)
      }
    }
    const { pane, widget } = this._findWidgetByEvent(e)
    if (
      widget !== null &&
      this._mouseDownWidget?.getPane().getId() === pane?.getId() &&
      this._mouseDownWidget?.getName() === widget.getName()
    ) {
      const event = this._makeWidgetEvent(e, widget)
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.MAIN: {
          // Marquee in flight: grow the rect and swallow the move, so the
          // chart neither scrolls nor shows a crosshair mid-selection.
          const selectionStart = this._selectionStart
          if (selectionStart !== null) {
            this._chart.getChartStore().setOverlaySelectionRect({
              paneId: selectionStart.paneId,
              x1: selectionStart.x,
              y1: selectionStart.y,
              x2: event.x,
              y2: event.y
            })
            return true
          }
          // eslint-disable-next-line @typescript-eslint/init-declarations -- ignore
          let crosshair: Crosshair | undefined
          widget.setPinnedCrosshair(null)
          const consumed = widget.dispatchEvent('pressedMouseMoveEvent', event)
          const pinned = widget.getPinnedCrosshair()
          if (!consumed) {
            this._processMainScrollingEvent(widget as Widget<DrawPane<YAxis>>, event)
          } else {
            // Explicitly update overlay when event was consumed (e.g., continuous drawing)
            this._chart.updatePane(UpdateLevel.Overlay)
          }
          if (consumed && pinned !== null) {
            // A drag that knows where its line landed (a snapped point, a
            // price-stepped order) keeps the crosshair on it, whatever its cursor.
            crosshair = { x: pinned.x ?? event.x, y: pinned.y ?? event.y, paneId: pane?.getId() }
          } else if (!consumed || widget.getForceCursor() === 'pointer') {
            crosshair = { x: event.x, y: event.y, paneId: pane?.getId() }
          }
          this._chart.getChartStore().setCrosshair(crosshair, { forceInvalidate: true })
          return consumed
        }
        // X_AXIS/Y_AXIS are handled above, off `downWidget` directly — this
        // branch only ever sees MAIN.
      }
    }
    return false
  }

  mouseUpEvent (e: MouseTouchEvent): boolean {
    if (this._lastMouse !== null) this._lastMouse.pressed = false
    // Close a marquee before anything else: commit whatever it swept up and
    // drop the rect. Adds to the existing selection, so several sweeps (and
    // Cmd-clicks) accumulate the way TradingView's do.
    if (this._selectionStart !== null) {
      const store = this._chart.getChartStore()
      const rect = store.getOverlaySelectionRect()
      if (rect !== null && (Math.abs(rect.x2 - rect.x1) > 1 || Math.abs(rect.y2 - rect.y1) > 1)) {
        const swept = store.selectOverlaysByRect(rect)
        store.setSelectedOverlayIds([...new Set([...store.getSelectedOverlayIds(), ...swept])])
      }
      store.setOverlaySelectionRect(null)
      this._selectionStart = null
      this._mouseDownWidget = null
      this._startScrollCoordinate = null
      return true
    }
    const { widget } = this._findWidgetByEvent(e)
    let consumed = false
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.MAIN:
        case WidgetNameConstants.SEPARATOR:
        case WidgetNameConstants.X_AXIS:
        case WidgetNameConstants.Y_AXIS: {
          consumed = widget.dispatchEvent('mouseUpEvent', event)
          break
        }
      }
      if (consumed) {
        this._chart.updatePane(UpdateLevel.Overlay)
      }
    }
    this._reportYAxisRangeChange()
    this._mouseDownWidget = null
    this._startScrollCoordinate = null
    this._prevYAxisRange = null
    this._xAxisStartScale = null
    this._yAxisStartScaleY = null
    return consumed
  }

  mouseClickEvent (e: MouseTouchEvent): boolean {
    const { pane, widget } = this._findWidgetByEvent(e)
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const consumed = widget.dispatchEvent('mouseClickEvent', event)
      // Fire onChartClick only when no overlay consumed the click
      const widgetName = widget.getName()
      if (!consumed && pane !== null && widgetName === WidgetNameConstants.MAIN) {
        const chartStore = this._chart.getChartStore()
        if (chartStore.hasAction('onChartClick')) {
          const crosshair = chartStore.getCrosshair()
          const payload = { x: event.x, y: event.y, pageX: event.pageX, pageY: event.pageY, ...crosshair }
          // Defer so a following double-click can cancel it
          if (this._pendingClickTimer !== null) clearTimeout(this._pendingClickTimer)
          this._pendingClickTimer = setTimeout(() => {
            this._pendingClickTimer = null
            chartStore.executeAction('onChartClick', payload)
          }, 250)
        }
      }
      return consumed
    }
    return false
  }

  mouseRightClickEvent (e: MouseTouchEvent): boolean {
    const { pane, widget } = this._findWidgetByEvent(e)
    let consumed = false
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.MAIN:
        case WidgetNameConstants.X_AXIS:
        case WidgetNameConstants.Y_AXIS: {
          consumed = widget.dispatchEvent('mouseRightClickEvent', event)
          break
        }
      }
      // Fire onChartRightClick only when no overlay consumed the right-click
      if (!consumed && pane !== null && name === WidgetNameConstants.MAIN) {
        const chartStore = this._chart.getChartStore()
        if (chartStore.hasAction('onChartRightClick')) {
          const crosshair = chartStore.getCrosshair()
          chartStore.executeAction('onChartRightClick', {
            x: event.x,
            y: event.y,
            pageX: event.pageX,
            pageY: event.pageY,
            ...crosshair
          })
        }
      }
      // Either scale: the pane's own, or the second one an indicator pinned
      // to a scale of its own gets on the other side.
      if (!consumed && pane !== null && (name === WidgetNameConstants.Y_AXIS || name === WidgetNameConstants.Y_AXIS_SECONDARY)) {
        this._fireYAxisRightClick(pane, event, name === WidgetNameConstants.Y_AXIS_SECONDARY)
      }
      if (consumed) {
        this._chart.updatePane(UpdateLevel.Overlay)
      }
    }
    return false
  }

  // The crosshair is cleared over the axis, so the payload names the pane itself.
  private _fireYAxisRightClick (pane: Pane, event: MouseTouchEvent, secondary: boolean): void {
    const chartStore = this._chart.getChartStore()
    if (chartStore.hasAction('onYAxisRightClick')) {
      chartStore.executeAction('onYAxisRightClick', {
        paneId: pane.getId(),
        x: event.x,
        y: event.y,
        pageX: event.pageX,
        pageY: event.pageY,
        ...(secondary ? { secondary: true } : {})
      })
    }
  }

  mouseMiddleClickEvent (e: MouseTouchEvent): boolean {
    const { widget } = this._findWidgetByEvent(e)
    if (widget?.getName() === WidgetNameConstants.MAIN) {
      const consumed = widget.dispatchEvent('mouseMiddleClickEvent', this._makeWidgetEvent(e, widget))
      if (consumed) {
        this._chart.updatePane(UpdateLevel.Overlay)
      }
      return consumed
    }
    return false
  }

  mouseDoubleClickEvent (e: MouseTouchEvent): boolean {
    const { pane, widget } = this._findWidgetByEvent(e)
    if (widget !== null) {
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.MAIN: {
          const event = this._makeWidgetEvent(e, widget)
          // Cancel any pending single-click dispatch — this is a double-click
          if (this._pendingClickTimer !== null) {
            clearTimeout(this._pendingClickTimer)
            this._pendingClickTimer = null
          }
          const consumed = widget.dispatchEvent('mouseDoubleClickEvent', event)
          // Fire onChartDoubleClick only when no overlay consumed the double-click
          if (!consumed && pane !== null) {
            const chartStore = this._chart.getChartStore()
            if (chartStore.hasAction('onChartDoubleClick')) {
              const crosshair = chartStore.getCrosshair()
              // Modifiers let the host tell maximize (plain) from collapse (Mod).
              chartStore.executeAction('onChartDoubleClick', {
                x: event.x,
                y: event.y,
                pageX: event.pageX,
                pageY: event.pageY,
                shiftKey: event.shiftKey,
                metaKey: event.metaKey,
                ctrlKey: event.ctrlKey,
                ...crosshair
              })
            }
          }
          return consumed
        }
        case WidgetNameConstants.Y_AXIS: {
          const axisPane = pane as DrawPane<YAxis>
          const yAxis = axisPane.getAxisComponent()
          if (!yAxis.getAutoCalcTickFlag()) {
            yAxis.setAutoCalcTickFlag(true)
            this._chart.layout({
              measureWidth: true,
              update: true,
              buildYAxisTick: true
            })
            const chartStore = this._chart.getChartStore()
            if (chartStore.hasAction('onYAxisAutoScaleRelease')) {
              chartStore.executeAction('onYAxisAutoScaleRelease', { paneId: axisPane.getId(), reason: 'doubleClick' })
            }
            return true
          }
          break
        }
      }
    }
    return false
  }

  mouseLeaveEvent (e: MouseTouchEvent): boolean {
    this._lastMouse = null
    const chartStore = this._chart.getChartStore()
    // Leaving the chart is leaving whatever was under the pointer. Without
    // this, a hovered drawing keeps its hover (and any tooltip it draws) until
    // the pointer comes back, and re-entering the same widget sends no enter.
    const { widget } = this._mouseMoveTriggerWidgetInfo
    widget?.dispatchEvent('mouseLeaveEvent', this._makeWidgetEvent(e, widget))
    this._mouseMoveTriggerWidgetInfo = { pane: null, widget: null }
    const hover = chartStore.getHoverOverlayInfo()
    if (hover.overlay !== null) {
      chartStore.setHoverOverlayInfo(
        { paneId: hover.paneId, overlay: null, figureType: 'none', figureIndex: -1, figure: null },
        () => false,
        (overlay, figure) => {
          if (isFunction(overlay.onMouseLeave) && checkOverlayFigureEvent('onMouseLeave', figure)) {
            overlay.onMouseLeave({ chart: this._chart, overlay, figure: figure ?? undefined, ...e })
            return true
          }
          return false
        }
      )
    }
    chartStore.setCrosshair()
    return true
  }

  touchStartEvent (e: MouseTouchEvent): boolean {
    const { pane, widget } = this._findWidgetByEvent(e)
    const startName = widget?.getName()
    this._touchAxisWidget = startName === WidgetNameConstants.X_AXIS || startName === WidgetNameConstants.Y_AXIS ? widget : null
    this._touchSeparatorWidget = startName === WidgetNameConstants.SEPARATOR ? widget : null
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      event.preventDefault?.()
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.SEPARATOR: {
          return widget.dispatchEvent('touchStartEvent', event)
        }
        case WidgetNameConstants.MAIN: {
          const chartStore = this._chart.getChartStore()
          if (this._isTouchDrawing()) {
            if (this._flingScrollRequestId !== null) {
              cancelAnimationFrame(this._flingScrollRequestId)
              this._flingScrollRequestId = null
            }
            const point = this._ensureTouchDrawPoint()
            if (this._lastInputPen && pane?.getId() === point.paneId) {
              const at = touchDrawAnchor(true, point, event, widget.getBounding())
              point.x = at.x
              point.y = at.y
            }
            this._touchDraw = { fingerX: e.x, fingerY: e.y, fromX: point.x, fromY: point.y }
            if (!this._isTouchDrawSession()) {
              this._startTouchDrawSession()
              this._emitTouchDrawing()
            }
            this._showTouchDrawPoint(point, event)
            this._chart.updatePane(UpdateLevel.Overlay)
            return true
          }
          if (widget.dispatchEvent('mouseDownEvent', event)) {
            this._touchCancelCrosshair = true
            this._touchCoordinate = null
            chartStore.setCrosshair(undefined, { notInvalidate: true })
            this._chart.updatePane(UpdateLevel.Overlay)
            return true
          }
          if (this._flingScrollRequestId !== null) {
            cancelAnimationFrame(this._flingScrollRequestId)
            this._flingScrollRequestId = null
          }
          this._flingStartTime = new Date().getTime()
          const axisPane = pane as DrawPane<YAxis>
          const yAxis = axisPane.getAxisComponent()
          if (!yAxis.getAutoCalcTickFlag()) {
            const range = yAxis.getRange()
            this._prevYAxisRange = { ...range }
          }
          this._startScrollCoordinate = { x: event.x, y: event.y }
          chartStore.startScroll()
          this._touchZoomed = false
          if (this._touchCoordinate !== null) {
            // Where the crosshair is now: a drag or a zoom since it was set moved it.
            const crosshair = chartStore.getCrosshair()
            const at = isNumber(crosshair.x) && isNumber(crosshair.y) ? { x: crosshair.x, y: crosshair.y } : this._touchCoordinate
            const xDif = event.x - at.x
            const yDif = event.y - at.y
            const radius = Math.sqrt(xDif * xDif + yDif * yDif)
            if (radius < TOUCH_MIN_RADIUS) {
              this._touchCoordinate = { x: event.x, y: event.y }
              chartStore.setAnchoredCrosshair({ x: event.x, y: event.y, paneId: pane?.getId() })
            } else {
              this._touchCoordinate = null
              this._touchCancelCrosshair = true
              chartStore.setCrosshair()
            }
          }
          return true
        }
        case WidgetNameConstants.X_AXIS: {
          return this._processXAxisScrollStartEvent(widget, event)
        }
        case WidgetNameConstants.Y_AXIS: {
          return this._processYAxisScaleStartEvent(widget as Widget<DrawPane<YAxis>>, event)
        }
      }
    }
    return false
  }

  touchMoveEvent (e: MouseTouchEvent): boolean {
    const touchDraw = this._touchDraw
    if (touchDraw !== null) {
      e.preventDefault?.()
      const point = this._ensureTouchDrawPoint()
      const bounding = this._chart.getDrawPaneById(point.paneId)?.getMainWidget().getBounding()
      const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max)
      point.x = clamp(touchDraw.fromX + e.x - touchDraw.fingerX, bounding?.width ?? 0)
      point.y = clamp(touchDraw.fromY + e.y - touchDraw.fingerY, bounding?.height ?? 0)
      this._showTouchDrawPoint(point, e)
      if (!this._touchDrawMoved) {
        this._touchDrawMoved = true
        this._emitTouchDrawing()
      }
      this._chart.updatePane(UpdateLevel.Overlay)
      return true
    }
    const separatorWidget = this._touchSeparatorWidget
    if (separatorWidget !== null) {
      e.preventDefault?.()
      return separatorWidget.dispatchEvent('touchMoveEvent', e)
    }
    const axisWidget = this._touchAxisWidget
    if (axisWidget !== null) {
      // Same as the mouse path: keyed off the axis widget's own box, with the
      // scale deltas read from page coordinates, so it holds off-strip.
      const event = this._makeWidgetEvent(e, axisWidget)
      if (axisWidget.getName() === WidgetNameConstants.X_AXIS) {
        event.preventDefault?.()
        return this._processXAxisScrollingEvent(axisWidget as Widget<DrawPane<XAxis>>, event)
      }
      return this._processYAxisScalingEvent(axisWidget as Widget<DrawPane<YAxis>>, event)
    }
    const { pane, widget } = this._findWidgetByEvent(e)
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const name = widget.getName()
      const chartStore = this._chart.getChartStore()
      switch (name) {
        case WidgetNameConstants.MAIN: {
          if (widget.dispatchEvent('pressedMouseMoveEvent', event)) {
            event.preventDefault?.()
            chartStore.setCrosshair(undefined, { notInvalidate: true })
            this._chart.updatePane(UpdateLevel.Overlay)
            return true
          }
          if (this._touchCoordinate !== null) {
            event.preventDefault?.()
            chartStore.setAnchoredCrosshair({ x: event.x, y: event.y, paneId: pane?.getId() })
          } else {
            this._processMainScrollingEvent(widget as Widget<DrawPane<YAxis>>, event)
          }
          return true
        }
        case WidgetNameConstants.X_AXIS: {
          event.preventDefault?.()
          return this._processXAxisScrollingEvent(widget as Widget<DrawPane<XAxis>>, event)
        }
        case WidgetNameConstants.Y_AXIS: {
          return this._processYAxisScalingEvent(widget as Widget<DrawPane<YAxis>>, event)
        }
      }
    }
    return false
  }

  touchEndEvent (e: MouseTouchEvent): boolean {
    if (this._touchDraw !== null) {
      // Lifting only ends the move; the tap that follows a still touch places the point.
      this._touchDraw = null
      return true
    }
    const separatorWidget = this._touchSeparatorWidget
    if (separatorWidget !== null) {
      this._touchSeparatorWidget = null
      return separatorWidget.dispatchEvent('touchEndEvent', e)
    }
    // An axis drag ends on its own axis, wherever the finger lifted.
    const widget = this._touchAxisWidget ?? this._findWidgetByEvent(e).widget
    this._touchAxisWidget = null
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const name = widget.getName()
      switch (name) {
        case WidgetNameConstants.MAIN: {
          widget.dispatchEvent('mouseUpEvent', event)
          if (this._startScrollCoordinate !== null) {
            const time = new Date().getTime() - this._flingStartTime
            const distance = event.x - this._startScrollCoordinate.x
            let v = distance / (time > 0 ? time : 1) * 20
            // Not after a pinch: lifting the fingers isn't a flick.
            if (!this._touchZoomed && time < 200 && Math.abs(v) > 0) {
              const store = this._chart.getChartStore()
              const flingScroll: (() => void) = () => {
                this._flingScrollRequestId = requestAnimationFrame(() => {
                  store.startScroll()
                  store.scroll(v)
                  v = v * (1 - 0.025)
                  if (Math.abs(v) < 1) {
                    if (this._flingScrollRequestId !== null) {
                      cancelAnimationFrame(this._flingScrollRequestId)
                      this._flingScrollRequestId = null
                    }
                  } else {
                    flingScroll()
                  }
                })
              }
              flingScroll()
            }
          }
          return true
        }
        case WidgetNameConstants.X_AXIS:
        case WidgetNameConstants.Y_AXIS: {
          const consumed = widget.dispatchEvent('mouseUpEvent', event)
          if (consumed) {
            this._chart.updatePane(UpdateLevel.Overlay)
          }
        }
      }
      this._reportYAxisRangeChange()
      this._startScrollCoordinate = null
      this._prevYAxisRange = null
      this._xAxisStartScale = null
      this._yAxisStartScaleY = null
    }
    return false
  }

  tapEvent (e: MouseTouchEvent): boolean {
    if (this._isTouchDrawing()) {
      this._placeTouchDrawPoint('mouseClickEvent', e)
      return true
    }
    const { pane, widget } = this._findWidgetByEvent(e)
    let consumed = false
    if (widget !== null) {
      const event = this._makeWidgetEvent(e, widget)
      const result = widget.dispatchEvent('mouseClickEvent', event)
      if (widget.getName() === WidgetNameConstants.MAIN) {
        const event = this._makeWidgetEvent(e, widget)
        const chartStore = this._chart.getChartStore()
        if (result) {
          this._touchCancelCrosshair = true
          this._touchCoordinate = null
          chartStore.setCrosshair(undefined, { notInvalidate: true })
          consumed = true
        } else {
          if (!this._touchCancelCrosshair && !this._touchZoomed) {
            this._touchCoordinate = { x: event.x, y: event.y }
            chartStore.setAnchoredCrosshair({ x: event.x, y: event.y, paneId: pane?.getId() }, { notInvalidate: true })
            consumed = true
          }
          this._touchCancelCrosshair = false

          // Fire onChartClick when no overlay consumed — matches mouseClickEvent
          // so Superchart's onSelect callback works on touch. Deferred 250ms
          // so a following double-tap can cancel it via mouseDoubleClickEvent.
          if (pane !== null && chartStore.hasAction('onChartClick')) {
            const crosshair = chartStore.getCrosshair()
            const payload = {
              x: event.x,
              y: event.y,
              pageX: event.pageX,
              pageY: event.pageY,
              ...crosshair
            }
            if (this._pendingClickTimer !== null) clearTimeout(this._pendingClickTimer)
            this._pendingClickTimer = setTimeout(() => {
              this._pendingClickTimer = null
              chartStore.executeAction('onChartClick', payload)
            }, 250)
          }
        }
      }
      if (consumed || result) {
        this._chart.updatePane(UpdateLevel.Overlay)
      }
    }
    return consumed
  }

  doubleTapEvent (e: MouseTouchEvent): boolean {
    if (this._isTouchDrawing()) {
      // Two quick taps are two points — except on an open-ended path, where
      // (as with a double-click) the second one finishes it.
      const overlay = this._chart.getChartStore().getProgressOverlayInfo()?.overlay
      this._placeTouchDrawPoint(overlay?.totalStep === Number.MAX_SAFE_INTEGER ? 'mouseDoubleClickEvent' : 'mouseClickEvent', e)
      return true
    }
    return this.mouseDoubleClickEvent(e)
  }

  longTapEvent (e: MouseTouchEvent): boolean {
    // Holding still before a careful drag must not open the context menu (and cancel the drawing).
    if (isValid(this._touchDraw)) return true
    const { pane, widget } = this._findWidgetByEvent(e)
    if (widget !== null && pane !== null && widget.getName() === WidgetNameConstants.Y_AXIS) {
      const event = this._makeWidgetEvent(e, widget)
      if (!widget.dispatchEvent('mouseRightClickEvent', event)) {
        this._fireYAxisRightClick(pane, event, false)
      }
      return true
    }
    if (widget !== null && pane !== null && widget.getName() === WidgetNameConstants.Y_AXIS_SECONDARY) {
      this._fireYAxisRightClick(pane, this._makeWidgetEvent(e, widget), true)
      return true
    }
    if (widget !== null && widget.getName() === WidgetNameConstants.MAIN) {
      const event = this._makeWidgetEvent(e, widget)
      this._touchCoordinate = { x: event.x, y: event.y }
      this._chart.getChartStore().setAnchoredCrosshair({ x: event.x, y: event.y, paneId: pane?.getId() })

      // Dispatch right-click semantics so overlays' onRightClick handlers fire
      // (e.g. show OverlayOptionsPopup) on mobile/touch long-press.
      const consumed = widget.dispatchEvent('mouseRightClickEvent', event)

      // Fire onChartRightClick only when no overlay consumed the long-press —
      // matches mouseRightClickEvent so Superchart's onRightSelect callback
      // and chart background context menu work on touch.
      if (!consumed && pane !== null) {
        const chartStore = this._chart.getChartStore()
        if (chartStore.hasAction('onChartRightClick')) {
          const crosshair = chartStore.getCrosshair()
          chartStore.executeAction('onChartRightClick', {
            x: event.x,
            y: event.y,
            pageX: event.pageX,
            pageY: event.pageY,
            ...crosshair
          })
        }
      }

      if (consumed) {
        this._chart.updatePane(UpdateLevel.Overlay)
      }
      return true
    }
    return false
  }

  private _shouldStartQuickMeasure (pane: Nullable<Pane>, event: MouseTouchEvent): boolean {
    if (event.shiftKey !== true || event.isTouch === true) return false
    if (pane?.getId() !== PaneIdConstants.CANDLE) return false
    const chartStore = this._chart.getChartStore()
    if (chartStore.isOverlayDrawing()) return false
    // The mouse move before the press hit-tested what is under the cursor.
    const hovered = chartStore.getHoverOverlayInfo().overlay
    return hovered === null || !chartStore.getSelectedOverlayIds().includes(hovered.id)
  }

  // TradingView's Shift measure: the press places the first point; letting go
  // after a drag finishes it, a still press leaves it following the mouse until
  // the next click. The press after that dismisses it. Engine-owned and never
  // persisted, so the host needs no wiring.
  private _startQuickMeasure (widget: Widget, event: MouseTouchEvent): void {
    this._measureDismiss?.()
    const id = this._chart.createOverlay({
      name: 'measure',
      paneId: PaneIdConstants.CANDLE,
      onDrawEnd: ({ overlay }) => {
        // Deferred so the click that finished the measure doesn't dismiss it.
        setTimeout(() => {
          const dismiss = (): void => {
            this._measureDismiss?.()
            this._chart.removeOverlay({ id: overlay.id })
          }
          this._measureDismiss = () => {
            this._container.removeEventListener('pointerdown', dismiss, true)
            this._measureDismiss = null
          }
          // Not `mousedown`: a tap never sends one (its mouse events are prevented).
          this._container.addEventListener('pointerdown', dismiss, true)
        }, 0)
      }
    })
    if (id === null) return
    // OverlayView takes the first point on the press and arms its
    // press-drag-release, exactly as for a drawing tool.
    widget.dispatchEvent('mouseDownEvent', event)
    this._chart.updatePane(UpdateLevel.Overlay)
  }

  private _processMainScrollingEvent (widget: Widget<DrawPane<YAxis>>, event: MouseTouchEvent): void {
    if (this._startScrollCoordinate !== null) {
      const yAxis = widget.getPane().getAxisComponent()
      if (this._prevYAxisRange !== null && !yAxis.getAutoCalcTickFlag() && yAxis.scrollZoomEnabled) {
        event.preventDefault?.()
        const { realFrom, realTo, realRange } = this._prevYAxisRange
        let distance = 0
        if (yAxis.reverse) {
          distance = this._startScrollCoordinate.y - event.y
        } else {
          distance = event.y - this._startScrollCoordinate.y
        }
        const bounding = widget.getBounding()
        const scale = distance / bounding.height
        // Pan in *real* space — the space the pixel mapping (convertToPixel) is
        // linear in — so a drag moves the view at a constant pixel speed on every
        // axis type. Panning in value/price space overshoots on a logarithmic
        // axis (increasingly so the wider the price range).
        const difRealRange = realRange * scale
        const newRealFrom = realFrom + difRealRange
        const newRealTo = realTo + difRealRange
        const newFrom = yAxis.realValueToValue(newRealFrom, { range: this._prevYAxisRange })
        const newTo = yAxis.realValueToValue(newRealTo, { range: this._prevYAxisRange })
        const newDisplayFrom = yAxis.realValueToDisplayValue(newRealFrom, { range: this._prevYAxisRange })
        const newDisplayTo = yAxis.realValueToDisplayValue(newRealTo, { range: this._prevYAxisRange })
        yAxis.setRange({
          from: newFrom,
          to: newTo,
          range: newTo - newFrom,
          realFrom: newRealFrom,
          realTo: newRealTo,
          realRange: newRealTo - newRealFrom,
          displayFrom: newDisplayFrom,
          displayTo: newDisplayTo,
          displayRange: newDisplayTo - newDisplayFrom
        })
        this._yAxisRangeChanged = yAxis
      }
      const distance = event.x - this._startScrollCoordinate.x
      this._chart.getChartStore().scroll(distance)
    }
  }

  private _processXAxisScrollStartEvent (widget: Widget, event: MouseTouchEvent): boolean {
    const consumed = widget.dispatchEvent('mouseDownEvent', event)
    if (consumed) {
      this._chart.updatePane(UpdateLevel.Overlay)
    }
    this._xAxisStartScale = { x: event.x, barSpace: this._chart.getChartStore().getBarSpace().bar }
    return consumed
  }

  private _processXAxisScrollingEvent (widget: Widget<DrawPane<XAxis>>, event: MouseTouchEvent): boolean {
    const consumed = widget.dispatchEvent('pressedMouseMoveEvent', event)
    if (!consumed) {
      const xAxis = widget.getPane().getAxisComponent()
      const store = this._chart.getChartStore()
      const start = this._xAxisStartScale
      if (xAxis.scrollZoomEnabled && store.isZoomEnabled() && start !== null) {
        // TradingView (lightweight-charts `TimeScale.scaleTo`): the bar space
        // follows the grabbed point's distance from the right edge, so that
        // point stays under the pointer and the same drag zooms the same on
        // any screen. The right offset (in bars) holds still.
        const width = store.getTotalBarSpace()
        const from = Math.min(Math.max(width - start.x, 0), width)
        const to = Math.min(Math.max(width - event.x, 0), width)
        if (from > 0 && to > 0) {
          const prev = store.getBarSpace().bar
          store.setBarSpace(start.barSpace * to / from)
          const realScale = store.getBarSpace().bar / prev
          if (realScale !== 1) store.executeAction('onZoom', { scale: realScale })
        }
      }
    } else {
      this._chart.updatePane(UpdateLevel.Overlay)
    }
    return consumed
  }

  private _processYAxisScaleStartEvent (widget: Widget<DrawPane<YAxis>>, event: MouseTouchEvent): boolean {
    const consumed = widget.dispatchEvent('mouseDownEvent', event)
    if (consumed) {
      this._chart.updatePane(UpdateLevel.Overlay)
    }
    const range = widget.getPane().getAxisComponent().getRange()
    this._prevYAxisRange = { ...range }
    this._yAxisStartScaleY = event.y
    return consumed
  }

  private _processYAxisScalingEvent (widget: Widget<DrawPane<YAxis>>, event: MouseTouchEvent): boolean {
    const consumed = widget.dispatchEvent('pressedMouseMoveEvent', event)
    if (!consumed) {
      const yAxis = widget.getPane().getAxisComponent()
      if (this._prevYAxisRange !== null && yAxis.scrollZoomEnabled && this._yAxisStartScaleY !== null) {
        event.preventDefault?.()
        // TradingView (lightweight-charts `PriceScale.scaleTo`): distances
        // from the pane's bottom, damped by a fifth of its height, so a drag
        // zooms the same wherever the pane sits; zooming in stops at 10×.
        const height = widget.getBounding().height
        const damping = 0.2 * (height - 1)
        const from = height - this._yAxisStartScaleY
        const to = Math.max(0, height - event.y)
        const factor = Math.max(0.1, (from + damping) / (to + damping))
        this._applyYAxisRange(yAxis, this._prevYAxisRange, factor)
      }
    } else {
      this._chart.updatePane(UpdateLevel.Overlay)
    }
    return consumed
  }

  private _applyYAxisRange (yAxis: YAxis, base: AxisRange, scale: number): void {
    const { realFrom, realTo, realRange } = base
    // Zoom in real space (the space pixel mapping is linear in); zooming in value
    // space overshoots on a logarithmic axis.
    const difRealRange = (realRange * scale - realRange) / 2
    const newRealFrom = realFrom - difRealRange
    const newRealTo = realTo + difRealRange
    const newFrom = yAxis.realValueToValue(newRealFrom, { range: base })
    const newTo = yAxis.realValueToValue(newRealTo, { range: base })
    const newDisplayFrom = yAxis.realValueToDisplayValue(newRealFrom, { range: base })
    const newDisplayTo = yAxis.realValueToDisplayValue(newRealTo, { range: base })
    yAxis.setRange({
      from: newFrom,
      to: newTo,
      range: newTo - newFrom,
      realFrom: newRealFrom,
      realTo: newRealTo,
      realRange: newRealTo - newRealFrom,
      displayFrom: newDisplayFrom,
      displayTo: newDisplayTo,
      displayRange: newDisplayTo - newDisplayFrom
    })
    this._yAxisRangeChanged = yAxis
    this._chart.layout({
      measureWidth: true,
      update: true,
      buildYAxisTick: true
    })
  }

  /**
   * Reports the range a drag or a wheel step left the y-axis at, once per
   * gesture, so a host can keep it (a manual range is otherwise lost on the
   * next remount). Nothing when no gesture moved an axis.
   */
  private _reportYAxisRangeChange (): void {
    const yAxis = this._yAxisRangeChanged
    this._yAxisRangeChanged = null
    if (yAxis === null) return
    const chartStore = this._chart.getChartStore()
    if (!chartStore.hasAction('onYAxisRangeChange')) return
    const { from, to } = yAxis.getRange()
    chartStore.executeAction('onYAxisRangeChange', {
      paneId: yAxis.getParent().getId(),
      range: { from, to },
      auto: yAxis.getAutoCalcTickFlag()
    })
  }

  private _findWidgetByEvent (event: MouseTouchEvent): EventTriggerWidgetInfo {
    const { x, y } = event
    const separatorPanes = this._chart.getSeparatorPanes()
    const separatorSize = this._chart.getStyles().separator.size
    const band = event.isTouch === true ? TOUCH_SEPARATOR_HEIGHT : REAL_SEPARATOR_HEIGHT
    for (const items of separatorPanes) {
      const pane = items[1]
      const bounding = pane.getBounding()
      const top = bounding.top - Math.round((band - separatorSize) / 2)
      if (
        x >= bounding.left && x <= bounding.left + bounding.width &&
        y >= top && y <= top + band
      ) {
        return { pane, widget: pane.getWidget() }
      }
    }

    const drawPanes = this._chart.getDrawPanes()

    let pane: Nullable<DrawPane> = null
    for (const p of drawPanes) {
      const bounding = p.getBounding()
      if (
        x >= bounding.left && x <= bounding.left + bounding.width &&
        y >= bounding.top && y <= bounding.top + bounding.height
      ) {
        pane = p
        break
      }
    }
    let widget: Nullable<Widget> = null
    if (pane !== null) {
      if (!isValid(widget)) {
        const mainWidget = pane.getMainWidget()
        const mainBounding = mainWidget.getBounding()
        if (
          x >= mainBounding.left && x <= mainBounding.left + mainBounding.width &&
          y >= mainBounding.top && y <= mainBounding.top + mainBounding.height
        ) {
          widget = mainWidget
        }
      }
      if (!isValid(widget)) {
        const yAxisWidget = pane.getYAxisWidget()
        if (yAxisWidget !== null) {
          const yAxisBounding = yAxisWidget.getBounding()
          if (
            x >= yAxisBounding.left && x <= yAxisBounding.left + yAxisBounding.width &&
            y >= yAxisBounding.top && y <= yAxisBounding.top + yAxisBounding.height
          ) {
            widget = yAxisWidget
          }
        }
      }
      if (!isValid(widget)) {
        const secondaryWidget = pane.getSecondaryYAxisWidget()
        if (secondaryWidget !== null) {
          const secondaryBounding = secondaryWidget.getBounding()
          if (
            x >= secondaryBounding.left && x <= secondaryBounding.left + secondaryBounding.width &&
            y >= secondaryBounding.top && y <= secondaryBounding.top + secondaryBounding.height
          ) {
            widget = secondaryWidget
          }
        }
      }
    }
    return { pane, widget }
  }

  private _makeWidgetEvent (event: MouseTouchEvent, widget: Nullable<Widget>): MouseTouchEvent {
    const bounding = widget?.getBounding() ?? null
    return {
      ...event,
      x: event.x - (bounding?.left ?? 0),
      y: event.y - (bounding?.top ?? 0)
    }
  }

  destroy (): void {
    this._container.ownerDocument.removeEventListener('pointerdown', this._onDocumentPointerDown, { capture: true })
    this._container.ownerDocument.removeEventListener('keydown', this._onModifierKey)
    this._container.ownerDocument.removeEventListener('keyup', this._onModifierKey)
    this._measureDismiss?.()
    this._event.destroy()
  }
}
