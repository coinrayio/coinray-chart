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

import type Nullable from '../common/Nullable'
import type Coordinate from '../common/Coordinate'
import type Point from '../common/Point'
import type { EventHandler, EventName, MouseTouchEvent, MouseTouchEventCallback } from '../common/EventHandler'
import { isFunction, isNumber, isValid } from '../common/utils/typeChecks'
import type { TextStyle } from '../common/Styles'
import { createFont } from '../common/utils/canvas'
import { UpdateLevel } from '../common/Updater'

import type { Axis } from '../component/Axis'
import type { YAxis } from '../component/YAxis'
import type { OverlayFigure, Overlay, OverlayExtraHandle } from '../component/Overlay'
import type OverlayImp from '../component/Overlay'
import { checkOverlayFigureEvent, OVERLAY_FIGURE_KEY_PREFIX } from '../component/Overlay'
import { setDrawingOverlay } from '../component/Figure'
import type Figure from '../component/Figure'
import type { FigureCreate } from '../component/Figure'
import type Eventful from '../common/Eventful'

import type { EventOverlayInfoFigureType } from '../Store'

import { PaneIdConstants } from '../pane/types'

import type DrawWidget from '../widget/DrawWidget'
import type DrawPane from '../pane/DrawPane'

import type { TextAttrs } from '../extension/figure/text'
import { getTextRect } from '../extension/figure/text'
import { scaleDialogDashes } from '../extension/overlay/tvLine'

import View from './View'
import { snapAngle, snapSquare, snapWidth } from '../common/utils/shiftSnap'

// Below this, a snapped coordinate counts as level with its anchor: the 45°
// steps carry float noise (cos 90° is 6e-17, not 0).
const SNAP_EPSILON = 1e-6

// The third point of these channels only sets the width: snapping it to an
// angle around point 1 changes the width to whatever that angle lands on.
const CHANNEL_WIDTH_POINT_TOOLS = new Set(['parallelChannel', 'parallelStraightLine', 'priceChannelLine', 'fibonacciLine', 'flatBottom', 'disjointAngle'])

/**
 * Whether Shift on handle `index` locks its drag to one axis rather than
 * snapping it to an angle: every handle of the position tools (each moves the
 * entry, a level or the right edge on its own) and the width point of a channel.
 */
export function shiftLocksAxis (o: Pick<Overlay, 'name'>, index: number): boolean {
  if (o.name === 'longPosition' || o.name === 'shortPosition') return true
  return index === 2 && CHANNEL_WIDTH_POINT_TOOLS.has(o.name)
}

/** Marquee paint. Neutral blue, readable over both chart themes. */
/** How far a press must travel before its release places the next drawing point. */
const DRAG_DRAW_MIN_PX = 4
/**
 * How far a press on an existing drawing must travel before the drawing
 * moves, so the wobble of a click (or of a finger) can't nudge it.
 * TradingView ignores a ~3px drag and moves on a ~6px one; once past the
 * threshold the drawing jumps to the full offset from the press.
 */
const DRAG_MOVE_MIN_PX = 4
/** A finger wobbles more than a mouse. */
const TOUCH_DRAG_MOVE_MIN_PX = 8
/**
 * How far from a selected drawing's handle a finger still grabs it. The
 * handle paints 12px across and a fingertip covers 40px or more, so at the
 * painted size a touch mostly missed and moved the whole drawing or panned
 * the chart. TradingView grabs a handle by touch within 26px (its touch
 * anchor radius 13 plus touch tolerance 13); when two handles are that
 * close, the nearer one wins. Once the finger moves, the handle goes to it,
 * as on TradingView.
 */
const TOUCH_HANDLE_HIT_RADIUS_PX = 26
/**
 * After a touch, handles are drawn this much larger: TradingView's anchor is
 * 6px with a mouse and 13px by touch, and ours is 6px (5, ×1.2 in stroke
 * mode) with a mouse.
 */
const TOUCH_HANDLE_SCALE = 13 / 6
const SELECTION_RECT_FILL = 'rgba(41, 98, 255, 0.12)'
const TEXT_EDITOR_CLASS = 'klc-overlay-text-editor'

// ::placeholder can't be set inline; a shared rule reads the colour from a custom property.
function ensureTextEditorStyle (): void {
  const id = 'klc-overlay-text-editor-style'
  if (document.getElementById(id) !== null) return
  const style = document.createElement('style')
  style.id = id
  style.textContent = `.${TEXT_EDITOR_CLASS}::placeholder{color:var(--klc-placeholder-color,currentColor);opacity:.5}`
  document.head.appendChild(style)
}
const SELECTION_RECT_STROKE = 'rgba(41, 98, 255, 0.9)'

/** Overlays at this `zLevel` or higher paint above the crosshair line
 *  (e.g. the trade handles, which are controls rather than drawings). */
export const OVERLAY_Z_LEVEL_ABOVE_CROSSHAIR = 1000

function figureCenter (type: string, attrs: unknown): Nullable<Coordinate> {
  const a = attrs as { x?: unknown, y?: unknown, r?: unknown, width?: unknown, height?: unknown }
  if (!isNumber(a.x) || !isNumber(a.y)) return null
  if (type === 'rect' && isNumber(a.width) && isNumber(a.height)) return { x: a.x + a.width / 2, y: a.y + a.height / 2 }
  return { x: a.x, y: a.y }
}

export default class OverlayView<C extends Axis = YAxis> extends View<C> {
  // Where the current drag started, pane-local, for Shift axis-locking.
  private _pressStart: Nullable<Coordinate> = null
  // Whether the current press has travelled past the drag threshold.
  private _pressMoved = false
  // The handle a touch event is nearest to, worked out once per event.
  private readonly _touchHandleByEvent = new WeakMap<MouseTouchEvent, Nullable<Eventful>>()

  /**
   * Which overlay each hit-testable figure belongs to, and whether it is one
   * of the overlay's point handles. Filled while drawing; read by the hit
   * priority pass and the click-to-cycle selection.
   */
  private readonly _figureOwners = new WeakMap<Eventful, { overlay: OverlayImp, handle: boolean }>()
  private _drawingOwner: Nullable<{ overlay: OverlayImp, handle: boolean }> = null
  /**
   * A mouse press that placed a point of the drawing in progress. Dragging
   * from it moves the next point instead of panning, and releasing past
   * `DRAG_DRAW_MIN_PX` places that point: TradingView's press-drag-release,
   * alongside click-click.
   */
  private _dragDraw: Nullable<{ overlay: OverlayImp, x: number, y: number, moved: boolean }> = null
  /** The click that ends a press `_dragDraw` already handled. */
  private _swallowClick = false
  // The extra handle a drag has moved, so one that hides while dragged stays hidden until release.
  private _draggedHandle: Nullable<{ overlayId: string, index: number }> = null

  private _activeTextEditor: Nullable<{
    input: HTMLInputElement | HTMLTextAreaElement
    overlay: OverlayImp
    figure: OverlayFigure
    cleanup: () => void
  }> = null

  /**
   * Other selected drawings riding along a whole-body drag of one of their
   * selection-mates. Populated on mousedown (a body drag of an overlay that
   * is part of a >1 multi-selection), translated in lockstep every
   * `pressedMouseMoveEvent`, and drained on mouseup — each gets its own
   * `onPressedMoveEnd` so the app layer persists it exactly like the drawing
   * that was actually grabbed. Locked overlays and `tradeHandles` (chart UI,
   * never a user selection) are excluded when this is populated.
   */
  private _coDraggedOverlays: OverlayImp[] = []

  constructor (widget: DrawWidget<DrawPane<C>>) {
    super(widget)
    this._initEvent()
  }

  private _initEvent (): void {
    const widget = this.getWidget()
    const pane = widget.getPane()
    const paneId = pane.getId()
    const chart = pane.getChart()
    const chartStore = chart.getChartStore()
    /** File a drawing whose last point is placed, unless its `completeDrawing` sent it back to its first point. */
    const finishDrawing = (overlay: OverlayImp, event: MouseTouchEvent): boolean => {
      if (overlay.isDrawing()) return false
      overlay.completeDrawing?.({ chart, overlay })
      if (overlay.isDrawing()) return false
      chartStore.progressOverlayComplete()
      overlay.onDrawEnd?.({ chart, overlay, ...event })
      return true
    }
    /** Put the drawing's current point at `event` and step to the next; finish it if that was the last. */
    const placePoint = (overlay: OverlayImp, event: MouseTouchEvent): void => {
      overlay.eventMoveForDrawing(this._coordinateToPoint(overlay, event))
      overlay.onDrawing?.({ chart, overlay, ...event })
      overlay.nextStep()
      if (finishDrawing(overlay, event)) {
        // TradingView-style auto-edit: if the freshly-drawn overlay
        // includes an editableText figure with empty text (i.e. a
        // text annotation), mount the inline editor automatically so
        // the user can start typing without first hovering the
        // 50%-opacity "+ Add text" placeholder.
        this._maybeAutoStartEditingAfterDraw(overlay)
      }
    }
    /**
     * Select a drawing the mouse just finished, as the click path does for
     * touch. Its click is swallowed (the press placed the point), so without
     * this a new drawing took no arrow keys and showed no axis values until it
     * was clicked again. Not the measure, which must leave the selection alone,
     * nor a drawing the host removed in its `onDrawEnd`.
     */
    const selectDrawn = (overlay: OverlayImp, event: MouseTouchEvent): void => {
      if (overlay.isDrawing() || overlay.name === 'measure') return
      if (chartStore.getOverlaysByFilter({ id: overlay.id }).length === 0) return
      chartStore.setSelectedOverlayIds([overlay.id])
      chartStore.setClickOverlayInfo(
        { paneId, overlay, figureType: 'point', figureIndex: overlay.points.length - 1, figure: null },
        (o, f) => this._processOverlaySelectedEvent(o, f, event),
        (o, f) => this._processOverlayDeselectedEvent(o, f, event)
      )
    }
    this.registerEvent('mouseMoveEvent', event => {
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        let progressOverlayPaneId = progressOverlayInfo.paneId
        if (overlay.isStart()) {
          chartStore.updateProgressOverlayInfo(paneId)
          progressOverlayPaneId = paneId
        }
        const index = overlay.points.length - 1
        if (overlay.isDrawing() && progressOverlayPaneId === paneId) {
          overlay.eventMoveForDrawing(this._coordinateToPoint(overlay, event))
          overlay.onDrawing?.({ chart, overlay, ...event })
        }
        return this._figureMouseMoveEvent(
          overlay,
          'point',
          index,
          { key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`, type: 'circle', attrs: {} }
        )(event)
      }
      chartStore.setHoverOverlayInfo(
        {
          paneId,
          overlay: null,
          figureType: 'none',
          figureIndex: -1,
          figure: null
        },
        (o, f) => this._processOverlayMouseEnterEvent(o, f, event),
        (o, f) => this._processOverlayMouseLeaveEvent(o, f, event)
      )
      widget.setForceCursor(null)
      return false
    }).registerEvent('mouseClickEvent', event => {
      // The press already placed this point (see `mouseDownEvent`).
      if (this._swallowClick) {
        this._swallowClick = false
        return true
      }
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        let progressOverlayPaneId = progressOverlayInfo.paneId
        if (overlay.isStart()) {
          chartStore.updateProgressOverlayInfo(paneId, true)
          progressOverlayPaneId = paneId
        }
        const index = overlay.points.length - 1
        if (overlay.isDrawing() && progressOverlayPaneId === paneId) {
          placePoint(overlay, event)
        }
        return this._figureMouseClickEvent(
          overlay,
          'point',
          index,
          {
            key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`,
            type: 'circle',
            attrs: {}
          },
          event.shiftKey === true
        )(event)
      }
      // A Shift+click on empty space is the quick measure (Event takes the
      // press), which must not cost the user their selection.
      if (event.shiftKey === true) return false
      chartStore.setClickOverlayInfo(
        {
          paneId,
          overlay: null,
          figureType: 'none',
          figureIndex: -1,
          figure: null
        },
        (o, f) => this._processOverlaySelectedEvent(o, f, event),
        (o, f) => this._processOverlayDeselectedEvent(o, f, event)
      )
      // A click on empty space drops the whole selection — but not when it
      // ends a Cmd/Ctrl-drag, which is the marquee that just built one.
      if (event.metaKey !== true && event.ctrlKey !== true) {
        chartStore.setSelectedOverlayIds([])
      }
      return false
    }).registerEvent('mouseDoubleClickEvent', event => {
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        const progressOverlayPaneId = progressOverlayInfo.paneId
        if (overlay.isDrawing() && progressOverlayPaneId === paneId) {
          overlay.forceComplete()
          finishDrawing(overlay, event)
        }
        const index = overlay.points.length - 1
        return this._figureMouseClickEvent(
          overlay,
          'point',
          index,
          {
            key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`,
            type: 'circle',
            attrs: {}
          }
        )(event)
      }
      return false
    }).registerEvent('mouseRightClickEvent', event => {
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        if (overlay.isDrawing()) {
          const index = overlay.points.length - 1
          return this._figureMouseRightClickEvent(
            overlay,
            'point',
            index,
            {
              key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`,
              type: 'circle',
              attrs: {}
            }
          )(event)
        }
      }
      return false
    }).registerEvent('mouseDownEvent', event => {
      this._swallowClick = false
      this._dragDraw = null
      // Handle continuous drawing mode - start drawing on mouse down
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        if (overlay.isContinuousDrawing() && overlay.isStart()) {
          chartStore.updateProgressOverlayInfo(paneId, true)
          const point = this._coordinateToPoint(overlay, event)
          overlay.startContinuousDrawing(point)
          overlay.onDrawStart?.({ chart, overlay, ...event })
          return true
        }
        // A point-by-point drawing takes its point on the press, so a drag
        // from here draws instead of panning. Mouse only: touch places
        // points with its own crosshair-and-tap flow.
        if (event.isTouch !== true && !overlay.isContinuousDrawing() && overlay.isDrawing()) {
          if (overlay.isStart()) chartStore.updateProgressOverlayInfo(paneId, true)
          if (chartStore.getProgressOverlayInfo()?.paneId !== paneId) return false
          placePoint(overlay, event)
          selectDrawn(overlay, event)
          // Not when `completeDrawing` sent it back to its first point: that one takes a press of its own.
          if (overlay.isDrawing() && !overlay.isStart()) this._dragDraw = { overlay, x: event.x, y: event.y, moved: false }
          this._swallowClick = true
          return true
        }
      }
      return false
    }).registerEvent('mouseUpEvent', event => {
      const dragDraw = this._dragDraw
      if (dragDraw !== null) {
        this._dragDraw = null
        // A drag places the next point where it was let go; a still press
        // leaves it to follow the mouse, as a click does.
        if (dragDraw.moved && dragDraw.overlay.isDrawing()) {
          placePoint(dragDraw.overlay, event)
          selectDrawn(dragDraw.overlay, event)
        }
        return true
      }
      // Handle continuous drawing mode - complete on mouse up
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        if (overlay.isContinuousDrawing() && overlay.isDrawing() && !overlay.isStart()) {
          overlay.completeContinuousDrawing()
          chartStore.progressOverlayComplete()
          overlay.onDrawEnd?.({ chart, overlay, ...event })
          return true
        }
      }
      const { overlay, figure } = chartStore.getPressedOverlayInfo()
      if (overlay !== null) {
        if (checkOverlayFigureEvent('onPressedMoveEnd', figure)) {
          overlay.onPressedMoveEnd?.({ chart, overlay, figure: figure ?? undefined, ...event })
        }
      }
      // Each co-dragged selection-mate gets its own `onPressedMoveEnd` (no
      // figure — it was never itself pressed), so the app layer's per-overlay
      // persistence hook fires for all of them, not just the one grabbed.
      if (this._coDraggedOverlays.length > 0) {
        for (const other of this._coDraggedOverlays) {
          other.onPressedMoveEnd?.({ chart, overlay: other, figure: undefined, ...event })
        }
        this._coDraggedOverlays = []
      }
      this._pressStart = null
      if (this._draggedHandle !== null) {
        this._draggedHandle = null
        chart.updatePane(UpdateLevel.Overlay)
      }
      chartStore.setPressedOverlayInfo({
        paneId,
        overlay: null,
        figureType: 'none',
        figureIndex: -1,
        figure: null
      })
      return false
    }).registerEvent('pressedMouseMoveEvent', event => {
      const dragDraw = this._dragDraw
      if (dragDraw !== null) {
        const { overlay } = dragDraw
        if (!overlay.isDrawing()) { this._dragDraw = null; return true }
        if (Math.hypot(event.x - dragDraw.x, event.y - dragDraw.y) >= DRAG_DRAW_MIN_PX) dragDraw.moved = true
        overlay.eventMoveForDrawing(this._coordinateToPoint(overlay, event))
        overlay.onDrawing?.({ chart, overlay, ...event })
        return true
      }
      // Handle continuous drawing mode - accumulate points while mouse is pressed
      const progressOverlayInfo = chartStore.getProgressOverlayInfo()
      if (progressOverlayInfo !== null) {
        const overlay = progressOverlayInfo.overlay
        if (overlay.isContinuousDrawing() && overlay.isDrawing() && !overlay.isStart()) {
          const point = this._coordinateToPoint(overlay, event)
          overlay.addPointForContinuousDrawing(point)
          overlay.onDrawing?.({ chart, overlay, ...event })
          return true
        }
      }
      const { overlay, figureType, figureIndex, figure } = chartStore.getPressedOverlayInfo()
      if (overlay !== null) {
        if (checkOverlayFigureEvent('onPressedMoving', figure)) {
          if (!overlay.lock) {
            // Nothing moves until the press has travelled past the threshold;
            // the press stays the drawing's, so the chart doesn't pan either.
            if (!this._pressMoved && !overlay.isDrawing()) {
              const start = this._pressStart
              const min = event.isTouch === true ? TOUCH_DRAG_MOVE_MIN_PX : DRAG_MOVE_MIN_PX
              if (start !== null && Math.hypot(event.x - start.x, event.y - start.y) < min) return true
              this._pressMoved = true
            }
            const shift = event.shiftKey === true
            const isExtra = figureType === 'point' && figureIndex >= overlay.points.length
            // A handle that moves the whole drawing (a circle's centre) drags
            // exactly like its body.
            const bodyLike = figureType !== 'point' || (isExtra && this._extraHandleAt(overlay, figureIndex)?.movesDrawing === true)
            const extraHandle = isExtra && !bodyLike
            // Shift on a body drag, or on a handle with no angle to snap, locks
            // the drag to one axis; on any other point handle it snaps that
            // point exactly as it would while drawing. Extra handles get Shift
            // passed on and snap themselves.
            const keep = shift && !extraHandle && (bodyLike || shiftLocksAxis(overlay, figureIndex))
              ? this._dragKeeps(event)
              : null
            const snapHandle = shift && !bodyLike && !extraHandle && keep === null
            const moveEvent = keep !== null
              ? this._constrainToDragAxis(event, keep)
              : (snapHandle ? { ...event, ...this._shiftSnapPoint(overlay, event, figureIndex) } : event)
            // A Shift body drag goes free of the magnet, like every other Shift
            // edit, so the rail's magnet reads off for all of them.
            const lockedBody = keep !== null && bodyLike
            const point = lockedBody ? this._freeDragPoint(overlay, moveEvent) : this._coordinateToPoint(overlay, moveEvent, snapHandle || keep !== null)
            if (snapHandle) this._alignToAnchor(overlay, figureIndex, moveEvent, point)
            // When the pressed figure declares `noTranslate`, the
            // engine skips the default point-translation step
            // entirely — the overlay's `onPressedMoving` handler
            // below owns the drag (typically updating extendData
            // for in-shape resize handles like Table's borders).
            const noTranslate = (figure as { noTranslate?: boolean } | null)?.noTranslate === true
            if (extraHandle) {
              const coordinates = overlay.points.map(p => this._pointToCoordinate(p))
              if (coordinates.every(c => c !== null)) {
                overlay.moveExtraHandle?.({
                  overlay,
                  pressCoordinate: this._pressStart ?? undefined,
                  index: figureIndex - overlay.points.length,
                  coordinate: { x: event.x, y: event.y },
                  coordinates,
                  shiftKey: shift,
                  // A Shift-snapped handle drops the magnet, as a point handle does.
                  toPoint: (c, free = false) => this._coordinateToPoint(overlay, { ...event, ...c, ...(free ? { shiftKey: true } : {}) }, shift || free),
                  toCoordinate: (p) => this._pointToCoordinate(p),
                  pressCoordinates: (() => {
                    const pressed = overlay.getPressedPoints().map(p => this._pointToCoordinate(p))
                    return pressed.length === coordinates.length && pressed.every(c => c !== null) ? pressed : coordinates
                  })()
                })
                this._draggedHandle = { overlayId: overlay.id, index: figureIndex }
              }
            } else if (!noTranslate) {
              if (!bodyLike) {
                overlay.eventPressedPointMove(point, figureIndex, keep ?? undefined)
              } else {
                overlay.eventPressedOtherMove(point, this.getWidget().getPane().getChart().getChartStore(), keep ?? undefined)
                // Multi-selection: translate every other armed drawing by
                // its own delta from the same cursor position, so the whole
                // selection moves together in time/price space.
                if (this._coDraggedOverlays.length > 0) {
                  const store = this.getWidget().getPane().getChart().getChartStore()
                  for (const other of this._coDraggedOverlays) {
                    other.eventPressedOtherMove(lockedBody ? this._freeDragPoint(other, moveEvent) : this._coordinateToPoint(other, moveEvent), store, keep ?? undefined)
                  }
                }
              }
            }
            // A handle drag puts the crosshair on the handle where it landed:
            // candle, magnet and Shift snapping all move it off the pointer.
            if (figureType === 'point') {
              const at = isExtra ? this._extraHandleAt(overlay, figureIndex) : this._pointToCoordinate(overlay.points[figureIndex])
              // A hidden handle is not where the eye is: the crosshair stays on the pointer.
              if (at !== null && !('hideWhileDragged' in at && at.hideWhileDragged === true)) this.getWidget().setPinnedCrosshair({ x: at.x, y: at.y })
            }
            let prevented = false
            overlay.onPressedMoving?.({
              chart,
              overlay,
              figure: figure ?? undefined,
              ...event,
              preventDefault: () => { prevented = true },
              pinCrosshair: (c) => { this.getWidget().setPinnedCrosshair(c) }
            })
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
            if (prevented) {
              this.getWidget().setForceCursor(null)
            } else {
              // A handle keeps its own cursor (a resize arrow) through the drag.
              // One whose arrow follows the drawing (an icon being turned) is asked again.
              const at = extraHandle ? overlay.points.map(p => this._pointToCoordinate(p)) : []
              const live = at.length > 0 && at.every(c => c !== null) ? overlay.handleCursor?.({ overlay, coordinates: at, index: figureIndex }) : undefined
              this.getWidget().setForceCursor(live ?? figure?.cursor ?? 'pointer')
            }
          }
          return true
        }
      }
      this.getWidget().setForceCursor(null)
      return false
    })
  }

  /**
   * Snap the active text editor to match the figure's current rect.
   * Called from drawFigures every render — handles both zoom / pan
   * during editing (figure's x / y change with the chart coordinate
   * system) and live grow-around-text (figure's width / height
   * change as the overlay rebuilds its figures off updated text).
   *
   * Sizes from the figure's attrs verbatim — including any explicit
   * width / height the overlay pinned to match its visual shape
   * (Callout's bubble does this). Both canvas and textarea route
   * through the same getTextRect call, so they stay in lockstep.
   */
  private _repositionTextEditor (figureAttrs: TextAttrs, styles: Partial<TextStyle>): void {
    if (this._activeTextEditor === null) return
    const { input } = this._activeTextEditor
    const rect = getTextRect(figureAttrs, styles)
    // Engine-wide minimum width for the input — useful for plain
    // Text overlays where the figure's natural rect can be a few
    // pixels wide (just the inline cursor). When the floor kicks in
    // we also recompute the left edge so the textarea stays centred
    // / aligned on attrs.x instead of left-anchored at the unfloored
    // rect.x (which was computed from the smaller natural width).
    const effectiveWidth = Math.max(rect.width, 120)
    let effectiveLeft = rect.x
    if (effectiveWidth !== rect.width) {
      const align = figureAttrs.align ?? 'left'
      if (align === 'center') {
        effectiveLeft = figureAttrs.x - effectiveWidth / 2
      } else if (align === 'right' || align === 'end') {
        effectiveLeft = figureAttrs.x - effectiveWidth
      }
    }
    input.style.left = `${effectiveLeft}px`
    input.style.top = `${rect.y}px`
    input.style.width = `${effectiveWidth}px`
    input.style.height = `${rect.height}px`
    // Re-apply vertical padding each render so figures whose padding
    // is content-derived (e.g. Table cells, which centre their text
    // vertically by computing padding from the row's effective
    // height) keep the textarea's internal cursor / text block
    // vertically aligned with the canvas as the user types and the
    // row grows.
    const pt = styles.paddingTop ?? 0
    const pb = styles.paddingBottom ?? 0
    const pl = styles.paddingLeft ?? 0
    const pr = styles.paddingRight ?? 0
    input.style.padding = `${pt}px ${pr}px ${pb}px ${pl}px`
    // Re-apply text-align too — when the figure's align changes
    // mid-edit (Table's per-table alignment dropdown updates
    // extendData and re-renders), the textarea's CSS text-align
    // would otherwise stay stuck at whatever was set in
    // `_startTextEdit` (frozen at the time of click).
    const figureAlign = figureAttrs.align
    if (figureAlign !== undefined) {
      input.style.textAlign = figureAlign === 'start' ? 'left' : figureAlign === 'end' ? 'right' : figureAlign
    }
    // Line-height tracks the figure styles each frame for the
    // same reason as padding / text-align — content-driven changes
    // (Table cell adding a line) shouldn't drift the textarea
    // off the canvas grid.
    input.style.lineHeight = String(styles.lineHeight ?? 1)
    // Re-apply rotation each render so the textarea tracks the
    // figure's current angle (Price Note's leader text computes a
    // fresh angle every redraw as the user drags the endpoints).
    const angle = (figureAttrs as { angle?: number }).angle
    input.style.transform = angle !== undefined && angle !== 0
      ? `rotate(${angle}rad)`
      : 'none'
    // Rotate about the label's anchor, as the canvas does. For centred text
    // that is the box centre; for left/right-aligned text along a sloped line
    // it is the box's end, and rotating about the centre put the editor off
    // to one side.
    input.style.transformOrigin = `${figureAttrs.x - effectiveLeft}px ${figureAttrs.y - rect.y}px`
  }

  private _stopTextEdit (commit: boolean): void {
    if (this._activeTextEditor === null) return
    const { input, overlay, figure, cleanup } = this._activeTextEditor
    const chart = this.getWidget().getPane().getChart()
    if (commit && isFunction(overlay.onTextChange)) {
      const text = input.value
      const figureKey = figure.key
      overlay.onTextChange({ chart, overlay, figure, figureKey, text, committed: true })
    }
    cleanup()
    this._activeTextEditor = null
    // Re-render overlay so the canvas text figure reappears
    chart.updatePane(UpdateLevel.Overlay)
  }

  private _startTextEdit (overlay: OverlayImp, figure: OverlayFigure, styles: Partial<TextStyle>): void {
    // Close any edit already in flight, committing it. Clicking straight from
    // one text figure to another runs this before the outgoing editor's
    // deferred blur, so dropping the commit here would lose that edit — the
    // typed text is already on the overlay, only the host's persist hook
    // would never fire.
    this._stopTextEdit(true)

    const attrs = figure.attrs as TextAttrs & { placeholder?: string | null }
    // Use placeholder text for sizing when actual text is empty so
    // the input properly covers the placeholder area on the canvas.
    // Figures that opt out (`placeholder === null`) — e.g. Table
    // cells — keep their own empty `text` for sizing; they already
    // declare explicit width/height on the figure.
    const placeholderText = attrs.placeholder === null
      ? ''
      : (attrs.placeholder ?? '+ Add text')
    const sizingAttrs = attrs.text.length === 0 && placeholderText.length > 0
      ? { ...attrs, text: placeholderText }
      : attrs
    const rect = getTextRect(sizingAttrs, styles)

    const container = this.getWidget().getContainer()

    // Textarea (not <input type="text">) so Enter inserts a newline
    // natively — matching TV's Callout / Note behaviour. Single-line
    // overlays still work fine: the textarea reads as one line when
    // no newlines are typed, and the commit path collapses to the
    // same `input.value` either way.
    const input = document.createElement('textarea')
    input.value = attrs.text
    input.placeholder = placeholderText
    // Disable browser features that interfere with looking-like-the-
    // overlay: resize handle, scrollbars (we autosize the rect to
    // fit the typed content), spellcheck red-underline.
    input.spellcheck = false
    input.style.resize = 'none'
    input.style.overflow = 'hidden'

    const {
      size = 12,
      weight = 'normal',
      family,
      fontStyle,
      color = '#000000',
      paddingLeft = 0,
      paddingTop = 0,
      paddingRight = 0,
      paddingBottom = 0
    } = styles

    // Border / background / borderRadius for the editor element come
    // from the FIGURE's own styles or an explicit overlay-level
    // override — NOT the engine's default `overlay.text` style. That
    // default carries a blue placeholder border + background which
    // would otherwise leak into the textarea for every overlay (it's
    // invisible on canvas because editableText forces a transparent
    // draw, but the DOM input has no such mask). The result: by
    // default the editor is borderless and transparent. An overlay
    // opts into a border by setting `borderColor` + `borderSize` on
    // its editableText figure's styles; into a fill by setting
    // `backgroundColor`; into rounded corners by setting
    // `borderRadius`.
    const figureOwn = (figure.styles ?? {}) as Record<string, unknown>
    const overlayOwn = (overlay.styles?.text ?? {}) as Record<string, unknown>
    const backgroundColor = (figureOwn.backgroundColor ?? overlayOwn.backgroundColor) as string | undefined
    const borderColor = (figureOwn.borderColor ?? overlayOwn.borderColor) as string | undefined
    const borderSize = (figureOwn.borderSize ?? overlayOwn.borderSize) as number | undefined
    // borderRadius accepts a number (uniform corners in px) or a
    // string (raw CSS shorthand) so per-corner radii like Comment's
    // `'21px 21px 21px 0'` — three rounded corners + one sharp — can
    // be expressed without forcing a number-only API.
    const borderRadius = (figureOwn.borderRadius ?? overlayOwn.borderRadius) as number | string | undefined

    const font = createFont(size, weight, family, fontStyle)

    // Text alignment from the figure attrs — when omitted the input
    // mirrors the canvas drawText default of left-aligned.
    const textAlign = attrs.align ?? 'left'

    // Border: only apply when an opaque border is configured. Default
    // ('none') matches the prior behaviour for plain Text overlays.
    // With no border configured the open editor still gets a dashed outline
    // in the text colour so the input box is visible.
    const borderStyle = borderColor !== undefined && borderColor !== 'transparent' && (borderSize ?? 0) > 0
      ? `${borderSize ?? 1}px solid ${borderColor}`
      : `1px dashed ${color}`
    ensureTextEditorStyle()
    input.classList.add(TEXT_EDITOR_CLASS)
    input.style.setProperty('--klc-placeholder-color', color)

    // Rotation: if the editableText figure carries `angle`, rotate
    // the textarea around its centre so it visually parallels the
    // canvas-rendered text. transform-origin is the textarea's
    // centre, which coincides with `attrs.x` / `attrs.y` for an
    // align='center', baseline='middle' figure — the only orientation
    // the rotated-text path is currently used for.
    const angle = (attrs as { angle?: number }).angle
    const transform = angle !== undefined && angle !== 0
      ? `rotate(${angle}rad)`
      : 'none'

    Object.assign(input.style, {
      position: 'absolute',
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${Math.max(rect.width, 120)}px`,
      height: `${rect.height}px`,
      padding: `${paddingTop}px ${paddingRight}px ${paddingBottom}px ${paddingLeft}px`,
      margin: '0',
      border: borderStyle,
      borderRadius: borderRadius !== undefined
        ? (typeof borderRadius === 'number' ? `${borderRadius}px` : borderRadius)
        : '0',
      outline: 'none',
      font,
      color,
      backgroundColor: backgroundColor ?? 'transparent',
      textAlign,
      // Unitless line-height multiplier — matches the canvas-side
      // step of `size * lineHeight` so wrapped / multi-line edits
      // sit on the same baselines after commit. Default 1 keeps
      // every existing overlay's behaviour unchanged.
      lineHeight: String(styles.lineHeight ?? 1),
      boxSizing: 'border-box',
      transform,
      transformOrigin: 'center center',
      zIndex: '1000',
      caretColor: color
    })

    const onKeyDown = (e: KeyboardEvent): void => {
      e.stopPropagation()
      // Enter inserts a newline (native textarea behaviour) so the
      // user can write multi-line annotations — it is not a commit
      // trigger. Commit happens on blur or Escape.
      // Escape ends the edit and keeps what was typed. Every keystroke has
      // already been written to the overlay by the live path below, so a
      // "cancel" that skipped the commit wouldn't undo anything — it would
      // just leave the text on screen and out of storage.
      if (e.key === 'Escape') {
        e.preventDefault()
        this._stopTextEdit(true)
      }
    }

    const onBlur = (): void => {
      // setTimeout deferral lets the user click-out-to-commit flow
      // resolve cleanly without racing the editor teardown.
      setTimeout(() => {
        if (this._activeTextEditor?.input === input) {
          this._stopTextEdit(true)
        }
      }, 0)
    }

    // Live commit: each keystroke fires onTextChange so the overlay
    // recomputes its figures (bubble width, polygon outline, etc.)
    // off the typed text, and updatePane triggers a redraw whose
    // drawFigures pass invokes the reposition hook below. The hook
    // reads the FRESH figureAttrs from the just-rebuilt figure (same
    // width / height the canvas just rendered), so the textarea is
    // sized to the bubble's exact current dimensions — no drift
    // between canvas-measured and browser-measured widths.
    //
    // The same redraw → reposition path covers zoom / pan during
    // editing: any chart-coord change triggers the normal canvas
    // redraw, the hook runs, the textarea snaps to follow.
    const chart = this.getWidget().getPane().getChart()
    const figureKeyForInput = figure.key
    const onInput = (): void => {
      const currentText = input.value
      if (isFunction(overlay.onTextChange)) {
        overlay.onTextChange({ chart, overlay, figure, figureKey: figureKeyForInput, text: currentText, committed: false })
      }
      chart.updatePane(UpdateLevel.Overlay)
    }

    input.addEventListener('keydown', onKeyDown)
    input.addEventListener('blur', onBlur)
    input.addEventListener('input', onInput)

    // Prevent chart from handling mouse events on the input
    const stopPropagation = (e: Event): void => { e.stopPropagation() }
    input.addEventListener('mousedown', stopPropagation)
    input.addEventListener('mouseup', stopPropagation)
    input.addEventListener('click', stopPropagation)

    const cleanup = (): void => {
      input.removeEventListener('keydown', onKeyDown)
      input.removeEventListener('blur', onBlur)
      input.removeEventListener('input', onInput)
      input.removeEventListener('mousedown', stopPropagation)
      input.removeEventListener('mouseup', stopPropagation)
      input.removeEventListener('click', stopPropagation)
      if (input.parentElement != null) {
        input.parentElement.removeChild(input)
      }
    }

    this._activeTextEditor = { input, overlay, figure, cleanup }
    // Place it the way every later redraw does. The initial styles above take
    // the raw text rect, which is off by half the 120px width floor for
    // centred text, so the editor sat beside its label until the mouse moved.
    this._repositionTextEditor(sizingAttrs, styles)

    container.appendChild(input)
    input.focus()
    input.select()
  }

  /**
   * Called by the click-driven drawing flow right after the engine has
   * fired `onDrawEnd` for a freshly-completed overlay. If the overlay
   * exposes an `editableText` figure with empty text, we open the
   * inline editor immediately so the user can start typing — matching
   * TradingView's behaviour for Text/Note/Callout tools.
   *
   * Walks the same coordinate computation as `_drawOverlay` so the
   * editor mounts at the figure's actual screen position.
   */
  private _maybeAutoStartEditingAfterDraw (overlay: OverlayImp): void {
    if (!overlay.editTextOnCreate || overlay.createPointFigures == null) return

    const { points } = overlay
    if (points.length === 0) return

    const pane = this.getWidget().getPane()
    const chart = pane.getChart()
    const chartStore = chart.getChartStore()
    const yAxis = pane.getAxisComponent() as unknown as Nullable<YAxis>
    const xAxis = chart.getXAxisPane().getAxisComponent()
    const bounding = this.getWidget().getBounding()

    const coordinates = points.map(point => {
      // Exact (fractional) index for every overlay, not the nearest bar: a
      // point drawn at 14:00 on 1h must stay at 14:00 on 4h — halfway into
      // the 12:00 bar — or the drawing's geometry changes with the timeframe
      // (a trendline's ends snapped up to 8px and its angle swung).
      let dataIndex: Nullable<number> = null
      if (isNumber(point.timestamp)) {
        dataIndex = chartStore.timestampToFloatIndex(point.timestamp)
      } else if (isNumber(point.dataIndex)) {
        dataIndex = point.dataIndex
      }
      const coordinate = { x: 0, y: 0 }
      if (isNumber(dataIndex)) {
        coordinate.x = chartStore.dataIndexToCoordinate(dataIndex)
      }
      if (isNumber(point.value)) {
        coordinate.y = yAxis?.convertToPixel(point.value) ?? 0
      }
      return coordinate
    })

    const figuresRaw = overlay.createPointFigures({ chart, overlay, coordinates, bounding, xAxis, yAxis })
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
    // @ts-expect-error
    const figures: OverlayFigure[] = [].concat(figuresRaw)

    const defaultTextStyles = chart.getStyles().overlay.text

    for (const figure of figures) {
      if (figure.type !== 'editableText') continue
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
      // @ts-expect-error
      const attrsArray: TextAttrs[] = [].concat(figure.attrs)
      const firstEmpty = attrsArray.find(a => a.text.length === 0)
      if (firstEmpty == null) continue

      // Resolve merged styles the same way drawFigures + the placeholder
      // path do — defaults → overlay.styles.text → per-figure styles.
      const mergedStyles: Partial<TextStyle> = {
        ...defaultTextStyles,
        ...(overlay.styles?.text ?? {}),
        ...(figure.styles as Partial<TextStyle> | undefined)
      }

      // Build a thin figure wrapper carrying just the empty attrs, so
      // `_startTextEdit` mounts the input at the right spot.
      const editFigure: OverlayFigure = { ...figure, attrs: firstEmpty }
      this._startTextEdit(overlay, editFigure, mergedStyles)
      return
    }
  }

  private _createFigureEvents (
    overlay: OverlayImp,
    figureType: EventOverlayInfoFigureType,
    figureIndex: number,
    figure: OverlayFigure
  ): Nullable<EventHandler> {
    if (overlay.isDrawing()) {
      return null
    }
    return {
      mouseMoveEvent: this._figureMouseMoveEvent(overlay, figureType, figureIndex, figure),
      mouseDownEvent: this._figureMouseDownEvent(overlay, figureType, figureIndex, figure),
      mouseClickEvent: this._figureMouseClickEvent(overlay, figureType, figureIndex, figure),
      mouseRightClickEvent: this._figureMouseRightClickEvent(overlay, figureType, figureIndex, figure),
      mouseMiddleClickEvent: this._figureMouseMiddleClickEvent(overlay, figure),
      mouseDoubleClickEvent: this._figureMouseDoubleClickEvent(overlay, figureType, figureIndex, figure)
    }
  }

  private _processOverlayMouseEnterEvent (overlay: OverlayImp, figure: Nullable<OverlayFigure>, event: MouseTouchEvent): boolean {
    if (isFunction(overlay.onMouseEnter) && checkOverlayFigureEvent('onMouseEnter', figure)) {
      overlay.onMouseEnter({ chart: this.getWidget().getPane().getChart(), overlay, figure: figure ?? undefined, ...event })
      return true
    }
    return false
  }

  private _processOverlayMouseLeaveEvent (overlay: OverlayImp, figure: Nullable<OverlayFigure>, event: MouseTouchEvent): boolean {
    if (isFunction(overlay.onMouseLeave) && checkOverlayFigureEvent('onMouseLeave', figure)) {
      overlay.onMouseLeave({ chart: this.getWidget().getPane().getChart(), overlay, figure: figure ?? undefined, ...event })
      return true
    }
    return false
  }

  private _processOverlaySelectedEvent (overlay: OverlayImp, figure: Nullable<OverlayFigure>, event: MouseTouchEvent): boolean {
    if (checkOverlayFigureEvent('onSelected', figure)) {
      overlay.onSelected?.({ chart: this.getWidget().getPane().getChart(), overlay, figure: figure ?? undefined, ...event })
      return true
    }
    return false
  }

  private _processOverlayDeselectedEvent (overlay: OverlayImp, figure: Nullable<OverlayFigure>, event: MouseTouchEvent): boolean {
    if (checkOverlayFigureEvent('onDeselected', figure)) {
      overlay.onDeselected?.({ chart: this.getWidget().getPane().getChart(), overlay, figure: figure ?? undefined, ...event })
      return true
    }
    return false
  }

  private _figureMouseMoveEvent (overlay: OverlayImp, figureType: EventOverlayInfoFigureType, figureIndex: number, figure: OverlayFigure): MouseTouchEventCallback {
    return (event: MouseTouchEvent) => {
      const pane = this.getWidget().getPane()
      const check = !overlay.isDrawing() && checkOverlayFigureEvent('onMouseMove', figure)
      if (check) {
        let prevented = false
        overlay.onMouseMove?.({ chart: pane.getChart(), overlay, figure, ...event, preventDefault: () => { prevented = true } })
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
        if (prevented) {
          this.getWidget().setForceCursor(null)
        } else {
          // Per-figure cursor override — when a figure declares its
          // own `cursor` (e.g. Table column borders set 'col-resize',
          // row borders set 'row-resize'), use it instead of the
          // default pointer. Communicates resize-affordance without
          // each overlay having to wire its own onMouseMove.
          const figureCursor = (figure as { cursor?: string }).cursor
          this.getWidget().setForceCursor(figureCursor ?? 'pointer')
        }
      }

      pane.getChart().getChartStore().setHoverOverlayInfo(
        { paneId: pane.getId(), overlay, figureType, figure, figureIndex },
        (o, f) => this._processOverlayMouseEnterEvent(o, f, event),
        (o, f) => this._processOverlayMouseLeaveEvent(o, f, event)
      )
      return check
    }
  }

  private _figureMouseDownEvent (overlay: OverlayImp, figureType: EventOverlayInfoFigureType, figureIndex: number, figure: OverlayFigure): MouseTouchEventCallback {
    return (event: MouseTouchEvent) => {
      const pane = this.getWidget().getPane()
      const paneId = pane.getId()
      const chartStore = pane.getChart().getChartStore()
      // A locked drawing can't be moved, so the press is the chart's: it pans,
      // as it would over empty space. Taking it did nothing and the chart
      // couldn't be dragged while the cursor was over a locked long position.
      // Clicks (select, the right-click menu) still reach the drawing.
      if (overlay.lock && !overlay.isDrawing()) return false
      // A finger on an unselected drawing pans the chart, as on TradingView's
      // apps: a drawing under a swipe moved instead, and a tap selects it so
      // the next touch moves it. Chart controls opt out (dragUnselectedOnTouch).
      if (event.isTouch === true && !overlay.isDrawing() && !overlay.dragUnselectedOnTouch) {
        const selected = chartStore.getClickOverlayInfo().overlay?.id === overlay.id ||
          chartStore.getSelectedOverlayIds().includes(overlay.id)
        if (!selected) return false
      }
      this._pressStart = { x: event.x, y: event.y }
      this._pressMoved = false
      overlay.startPressedMove(this._coordinateToPoint(overlay, event), chartStore)

      // Multi-selection drag: grabbing the *body* (not a single point handle)
      // of a drawing that is part of a >1 multi-selection arms every other
      // selected drawing in the same pane to translate alongside it — locked
      // overlays and the chart-UI `tradeHandles` overlay never join. Each
      // gets its own `startPressedMove` snapshot so `eventPressedOtherMove`
      // can translate it from its own start point, same as a single drag.
      this._coDraggedOverlays = []
      if (figureType === 'other' && !overlay.lock && overlay.name !== 'tradeHandles') {
        const selectedIds = chartStore.getSelectedOverlayIds()
        if (selectedIds.includes(overlay.id) && selectedIds.length > 1) {
          for (const id of selectedIds) {
            if (id === overlay.id) continue
            const other = chartStore.getOverlaysByFilter({ id, paneId }).at(0)
            if (other === undefined || other.lock || other.name === 'tradeHandles') continue
            other.startPressedMove(this._coordinateToPoint(other, event), chartStore)
            this._coDraggedOverlays.push(other)
          }
        }
      }

      if (checkOverlayFigureEvent('onPressedMoveStart', figure)) {
        overlay.onPressedMoveStart?.({ chart: pane.getChart(), overlay, figure, ...event })
        chartStore.setPressedOverlayInfo({ paneId, overlay, figureType, figureIndex, figure })
        return !overlay.isDrawing()
      }
      return false
    }
  }

  private _figureMouseClickEvent (overlay: OverlayImp, figureType: EventOverlayInfoFigureType, figureIndex: number, figure: OverlayFigure, keepSelection = false): MouseTouchEventCallback {
    return (event: MouseTouchEvent) => {
      const pane = this.getWidget().getPane()
      const paneId = pane.getId()
      const chart = pane.getChart()
      const chartStore = chart.getChartStore()
      const check = !overlay.isDrawing() && checkOverlayFigureEvent('onClick', figure)

      // If overlay is already selected and user clicks on editableText, start inline editing
      const wasSelected = chartStore.getClickOverlayInfo().overlay?.id === overlay.id
      if (wasSelected && figure.type === 'editableText' && isFunction(overlay.onTextChange)) {
        const defaultStyles = chart.getStyles().overlay
        const figureKey = figure.key ?? ((figure.attrs as TextAttrs).key)
        let keyedStyles = figureKey != null && figureKey !== '' ? overlay.figureStyles[figureKey] as Record<string, unknown> | undefined : undefined
        if (keyedStyles == null && figureKey != null && figureKey !== '') {
          for (const fKey of Object.keys(overlay.figureStyles)) {
            if (figureKey.startsWith(fKey + '_')) {
              keyedStyles = overlay.figureStyles[fKey] as Record<string, unknown> | undefined
              break
            }
          }
        }
        const styles: Partial<TextStyle> = {
          ...(defaultStyles.text as Partial<TextStyle>),
          ...(overlay.styles?.text as Partial<TextStyle>),
          ...(figure.styles as Partial<TextStyle>),
          ...keyedStyles
        }
        this._startTextEdit(overlay, figure, styles)
        return true
      }

      if (check) {
        overlay.onClick?.({ chart, overlay, figure, ...event })
      }

      // Cmd/Ctrl-click extends the selection instead of replacing it, and
      // leaves `clickOverlayInfo` alone so the additions don't each become
      // "the" selected overlay. A plain click collapses the selection to
      // just this one.
      if (event.metaKey === true || event.ctrlKey === true) {
        chartStore.toggleSelectedOverlayId(overlay.id)
        return check
      }
      if (!keepSelection) {
        chartStore.setSelectedOverlayIds([overlay.id])
      }

      chartStore.setClickOverlayInfo(
        { paneId, overlay, figureType, figureIndex, figure },
        (o, f) => this._processOverlaySelectedEvent(o, f, event),
        (o, f) => this._processOverlayDeselectedEvent(o, f, event)
      )
      return check
    }
  }

  private _figureMouseDoubleClickEvent (overlay: OverlayImp, _figureType: EventOverlayInfoFigureType, _figureIndex: number, figure: OverlayFigure): MouseTouchEventCallback {
    return (event: MouseTouchEvent) => {
      if (checkOverlayFigureEvent('onDoubleClick', figure)) {
        overlay.onDoubleClick?.({ ...event, chart: this.getWidget().getPane().getChart(), figure, overlay })
        return !overlay.isDrawing()
      }
      return false
    }
  }

  private _figureMouseRightClickEvent (overlay: OverlayImp, _figureType: EventOverlayInfoFigureType, _figureIndex: number, figure: OverlayFigure): MouseTouchEventCallback {
    return (event: MouseTouchEvent) => {
      if (checkOverlayFigureEvent('onRightClick', figure)) {
        let prevented = false
        overlay.onRightClick?.({ chart: this.getWidget().getPane().getChart(), overlay, figure, ...event, preventDefault: () => { prevented = true } })
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ignore
        if (!prevented) {
          this.getWidget().getPane().getChart().getChartStore().removeOverlay(overlay)
        }
        return !overlay.isDrawing()
      }
      return false
    }
  }

  // No default removal, unlike right-click: the host owns persistence and undo,
  // so a bare engine delete would leave its records behind.
  private _figureMouseMiddleClickEvent (overlay: OverlayImp, figure: OverlayFigure): MouseTouchEventCallback {
    return (event: MouseTouchEvent) => {
      if (isFunction(overlay.onMiddleClick) && checkOverlayFigureEvent('onMiddleClick', figure)) {
        overlay.onMiddleClick({ chart: this.getWidget().getPane().getChart(), overlay, figure, ...event })
        return !overlay.isDrawing()
      }
      return false
    }
  }

  /**
   * Shift snap for point `index` — the in-progress point while drawing, or a
   * dragged handle while editing — in SCREEN space: the shapes the user
   * sees, not value-space ones, which would depend on the current scale. Held
   * Shift only. Per tool: a square for rect/box, a circle for the ellipse and a
   * square for the rotated rectangle (their third point sets the width), nothing
   * for circle (already round), and 45° steps from the last anchor otherwise.
   * Points that only move along one axis or set a channel's width have no
   * angle to snap (`shiftLocksAxis`): a drag locks them to an axis instead.
   *
   * The anchor is the point before `index`, or the next one for the first
   * point, so dragging either end of a line snaps around the other end.
   *
   * Returns the coordinate unchanged when there is nothing to anchor to (the
   * first click of a drawing, or an anchor with no resolvable position).
   */
  private _shiftSnapPoint (o: Overlay, coordinate: Coordinate, index: number): Coordinate {
    // A circle has no angle to snap; the measure (started with Shift held)
    // follows the cursor, as on tradingview.com.
    if (o.name === 'circle' || o.name === 'measure' || shiftLocksAxis(o, index)) return coordinate
    const anchor = this._pointToCoordinate(o.points[index === 0 ? 1 : index - 1])
    if (anchor === null) return coordinate

    if (o.name === 'rect' || o.name === 'box') return snapSquare(anchor, coordinate)

    const widthTool = o.name === 'ellipse' || o.name === 'rotatedRectangle'
    if (widthTool && index === 2) {
      const axisStart = this._pointToCoordinate(o.points[0])
      return axisStart === null ? coordinate : snapWidth(axisStart, anchor, coordinate)
    }

    return snapAngle(anchor, coordinate)
  }

  /**
   * The axis puts a price on a whole pixel, so a Shift snap that lands level
   * with its anchor (or straight above it) can still miss the anchor's price
   * (or time) by a fraction of a pixel, and a flat line shows two prices. It
   * takes the anchor's own value instead. Same anchor as `_shiftSnapPoint`.
   */
  private _alignToAnchor (o: Overlay, index: number, coordinate: Coordinate, point: Partial<Point>): void {
    const source = o.points[index === 0 ? 1 : index - 1] as Partial<Point> | undefined
    const anchor = this._pointToCoordinate(source)
    if (source === undefined || anchor === null) return
    if (Math.abs(coordinate.y - anchor.y) < SNAP_EPSILON && isNumber(source.value)) point.value = source.value
    if (Math.abs(coordinate.x - anchor.x) < SNAP_EPSILON && isNumber(source.dataIndex)) {
      point.dataIndex = source.dataIndex
      point.timestamp = source.timestamp
    }
  }

  private _pointToCoordinate (point: Partial<Point> | undefined): Nullable<Coordinate> {
    if (point === undefined) return null
    const pane = this.getWidget().getPane()
    const chart = pane.getChart()
    const dataIndex = isNumber(point.dataIndex)
      ? point.dataIndex
      : (isNumber(point.timestamp) ? chart.getChartStore().timestampToFloatIndex(point.timestamp) : null)
    if (dataIndex === null || !isNumber(point.value)) return null
    return {
      x: chart.getXAxisPane().getAxisComponent().convertToPixel(dataIndex),
      y: pane.getAxisComponent().convertToPixel(point.value)
    }
  }

  // Whichever axis the cursor has travelled further along wins, measured from
  // where the press landed: travelling sideways keeps the price, up or down
  // keeps the time. Null with no press to measure from.
  private _dragKeeps (event: MouseTouchEvent): Nullable<'price' | 'time'> {
    const start = this._pressStart
    if (start === null) return null
    return Math.abs(event.x - start.x) >= Math.abs(event.y - start.y) ? 'price' : 'time'
  }

  // Back on the press's line. The screen lock alone is not exact: the magnet
  // re-snaps the price at every candle, so the drawing also takes the kept
  // axis from the press (`keep` in `eventPressedPointMove` / `eventPressedOtherMove`).
  /** Extra handle `figureIndex` (numbered after the points) where the drawing is now. */
  private _extraHandleAt (overlay: OverlayImp, figureIndex: number): Nullable<OverlayExtraHandle> {
    const coordinates = overlay.points.map(p => this._pointToCoordinate(p))
    if (!coordinates.every(c => c !== null)) return null
    const isTouch = this.getWidget().getPane().getChart().getChartStore().isTouchInput()
    return overlay.createExtraHandles?.({ overlay, coordinates, isTouch })[figureIndex - overlay.points.length] ?? null
  }

  /**
   * The cursor's point without the magnet, for a body drag that has gone free
   * of it mid-drag. The grab was magnetised when pressed, so the press's own
   * magnet offset rides along: the drawing then follows the pointer exactly
   * from where it was, without a jump.
   */
  private _freeDragPoint (o: Overlay, event: MouseTouchEvent): Partial<Point> {
    const point = this._coordinateToPoint(o, event, true)
    const start = this._pressStart
    if (start === null || point.value === undefined) return point
    const at = { ...event, x: start.x, y: start.y }
    const grabbed = this._coordinateToPoint(o, { ...at, shiftKey: false }).value
    const free = this._coordinateToPoint(o, at, true).value
    if (grabbed !== undefined && free !== undefined) point.value += grabbed - free
    return point
  }

  private _constrainToDragAxis (event: MouseTouchEvent, keep: 'price' | 'time'): MouseTouchEvent {
    const start = this._pressStart
    if (start === null) return event
    return keep === 'price' ? { ...event, y: start.y } : { ...event, x: start.x }
  }

  private _coordinateToPoint (o: Overlay, event: MouseTouchEvent, shiftSnapped = false): Partial<Point> {
    const point: Partial<Point> = {}
    const pane = this.getWidget().getPane()
    const chart = pane.getChart()
    const paneId = pane.getId()
    const chartStore = chart.getChartStore()
    const drawing = (o as OverlayImp).isDrawing()
    const shift = event.shiftKey === true
    // `currentStep - 1` is the point tracking the cursor; the first click has
    // nothing committed to snap around.
    const coordinate = shift && drawing && o.currentStep > 1 ? this._shiftSnapPoint(o, event, o.currentStep - 1) : event
    // Meta (Cmd) / Ctrl inverts magnet for as long as it is held: a tool drawn
    // with magnet on goes free, and one drawn with magnet off snaps at the
    // strength the user last picked. Shift while drawing or editing switches
    // it off, as a magnet pull would fight the snapped geometry (a body drag
    // does so through `_freeDragPoint`, which keeps the grab's offset).
    const magnetInverted = event.metaKey === true || event.ctrlKey === true
    let mode = magnetInverted
      ? (o.mode === 'normal' ? chartStore.getPreferredMagnetMode() : 'normal')
      : o.mode
    if (shift && (drawing || shiftSnapped)) {
      mode = 'normal'
    }
    if (this.coordinateToPointTimestampDataIndexFlag()) {
      const overlayImp = o as OverlayImp
      if (overlayImp.isContinuousDrawing() && !overlayImp.isStart()) {
        // For continuous drawing, store precise timestamp for sub-bar positioning
        const floatIndex = chartStore.coordinateToFloatIndex(coordinate.x)
        point.dataIndex = floatIndex
        point.timestamp = chartStore.floatIndexToTimestamp(floatIndex) ?? undefined
      } else {
        // For step-based drawing, snap to candle boundaries
        const xAxis = chart.getXAxisPane().getAxisComponent()
        const dataIndex = xAxis.convertFromPixel(coordinate.x)
        point.dataIndex = dataIndex
        point.timestamp = chartStore.dataIndexToTimestamp(dataIndex) ?? undefined
      }
    }
    if (this.coordinateToPointValueFlag()) {
      const yAxis = pane.getAxisComponent()
      let value = yAxis.convertFromPixel(coordinate.y)
      if (mode !== 'normal' && paneId === PaneIdConstants.CANDLE && isNumber(point.dataIndex)) {
        const kLineData = chartStore.getDataByDataIndex(point.dataIndex)
        if (kLineData !== null) {
          // ALTD-1898 — both magnet modes now share one code
          // path: find the closest of {open, high, low, close}
          // by pixel distance from the cursor. Strong mode
          // always snaps to that point; weak mode only snaps
          // when the pixel distance is within `modeSensitivity`
          // px, otherwise the raw cursor value passes through.
          //
          // The old asymmetric implementation was strong-inside
          // / weak-outside: cursor between low and high always
          // snapped hard regardless of mode, and the weak halo
          // only existed above/below the wick. That mismatch is
          // why weak "barely snapped" — most cursor positions
          // that felt near an OHLC were inside the range where
          // the mode gate did nothing.
          const cursorY = coordinate.y
          const candidates: Array<{ value: number, pixel: number }> = [
            { value: kLineData.open, pixel: yAxis.convertToPixel(kLineData.open) },
            { value: kLineData.high, pixel: yAxis.convertToPixel(kLineData.high) },
            { value: kLineData.low, pixel: yAxis.convertToPixel(kLineData.low) },
            { value: kLineData.close, pixel: yAxis.convertToPixel(kLineData.close) }
          ]
          let nearest = candidates[0]
          let nearestDist = Math.abs(cursorY - nearest.pixel)
          for (let i = 1; i < candidates.length; i++) {
            const dist = Math.abs(cursorY - candidates[i].pixel)
            if (dist < nearestDist) {
              nearest = candidates[i]
              nearestDist = dist
            }
          }
          if (mode === 'strong_magnet' || nearestDist <= o.modeSensitivity) {
            value = nearest.value
          }
        }
      }
      point.value = value
      // An overlay only running through this pane (`spansPanes`) keeps its own
      // value: this pane's scale is another quantity altogether, so a drag
      // here moves it in time only.
      const own = (o as OverlayImp).points[0]?.value
      if (this.isForeign(o) && !(o as OverlayImp).isDrawing() && isNumber(own)) point.value = own
    }
    if (coordinate !== event) this._alignToAnchor(o, o.currentStep - 1, coordinate, point)
    return point
  }

  protected coordinateToPointValueFlag (): boolean {
    return true
  }

  protected coordinateToPointTimestampDataIndexFlag (): boolean {
    return true
  }

  override dispatchEvent (name: EventName, event: MouseTouchEvent): boolean {
    const store = this.getWidget().getPane().getChart().getChartStore()
    // A host is picking a point off the chart: the event belongs to the chart
    if (!store.isOverlayInteractionEnabled()) return false
    const isDrawing = store.isOverlayDrawing()
    if (isDrawing) {
      return this.onEvent(name, event)
    }
    if (name === 'mouseClickEvent' && this._cycleSelection(event)) {
      return true
    }
    return super.dispatchEvent(name, event)
  }

  protected override createFigure (create: FigureCreate, eventHandler?: EventHandler): Nullable<Figure> {
    const figure = super.createFigure(create, eventHandler)
    if (figure !== null && isValid(eventHandler) && this._drawingOwner !== null) {
      const eventful = figure as unknown as Eventful
      this._figureOwners.set(eventful, this._drawingOwner)
      if (this._drawingOwner.handle) {
        const painted = Object.getPrototypeOf(eventful) as { checkEventOn: (this: Eventful, event: MouseTouchEvent) => boolean }
        const exact = (event: MouseTouchEvent): boolean => painted.checkEventOn.call(eventful, event) === true
        eventful.checkEventOn = (event: MouseTouchEvent): boolean => {
          if (event.isTouch !== true) return exact(event)
          const nearest = this._touchHandleAt(event)
          return nearest === null ? exact(event) : nearest === eventful
        }
      }
    }
    return figure
  }

  /**
   * The handle a finger is on: the nearest within `TOUCH_HANDLE_HIT_RADIUS_PX`
   * among the handles of drawings a finger may drag (selected, or a chart
   * control that opts in). Null leaves every handle to its painted shape.
   */
  private _touchHandleAt (event: MouseTouchEvent): Nullable<Eventful> {
    const cached = this._touchHandleByEvent.get(event)
    if (cached !== undefined) return cached
    const chartStore = this.getWidget().getPane().getChart().getChartStore()
    const selectedId = chartStore.getClickOverlayInfo().overlay?.id
    let best: Nullable<Eventful> = null
    let bestDistance = TOUCH_HANDLE_HIT_RADIUS_PX
    const children = this.getChildren()
    // Dispatch order, so on a tie the handle hit-tested first (a selected
    // drawing's, see `_drawPass`) keeps it.
    for (let i = children.length - 1; i > -1; i--) {
      const child = children[i]
      const owner = this._figureOwners.get(child)
      if (owner?.handle !== true || owner.overlay.lock) continue
      const { overlay } = owner
      if (overlay.id !== selectedId && !chartStore.isOverlaySelected(overlay.id) && !overlay.dragUnselectedOnTouch) continue
      const { attrs } = child as unknown as Figure
      const center = figureCenter(isValid((attrs as { r?: unknown }).r) ? 'circle' : 'rect', attrs)
      if (center === null) continue
      const distance = Math.hypot(event.x - center.x, event.y - center.y)
      if (distance <= bestDistance) {
        if (distance < bestDistance || best === null) best = child
        bestDistance = distance
      }
    }
    this._touchHandleByEvent.set(event, best)
    return best
  }

  /**
   * Overlapping drawings: a plain click where the selected drawing and others
   * are hit selects the next one below the selected one in paint order
   * (wrapping to the top), so repeated clicks walk the stack. Without it a
   * drawing under another can never be selected, since the topmost always
   * takes the click. A click that misses the selected drawing, lands on a
   * handle, or adds to the selection is left to the normal path.
   *
   * So is one whose topmost hit is a chart control: an overlay painted above
   * the crosshair (`OVERLAY_Z_LEVEL_ABOVE_CROSSHAIR`, a host's trade handles)
   * is not a drawing in the stack. Counted as one, a click on a control that
   * was itself the selected overlay (it had just been clicked) walked on to
   * the drawing under it: the control got the press, the drawing the click.
   */
  private _cycleSelection (event: MouseTouchEvent): boolean {
    if (event.metaKey === true || event.ctrlKey === true || event.shiftKey === true) return false
    const chartStore = this.getWidget().getPane().getChart().getChartStore()
    const selected = chartStore.getClickOverlayInfo().overlay
    if (!isValid(selected)) return false
    const hits = new Map<string, { overlay: OverlayImp, figure: Eventful }>()
    const children = this.getChildren()
    let first = true
    for (let i = children.length - 1; i > -1; i--) {
      const child = children[i]
      const owner = this._figureOwners.get(child)
      if (owner === undefined || !child.checkEventOn(event)) continue
      const control = owner.overlay.zLevel >= OVERLAY_Z_LEVEL_ABOVE_CROSSHAIR
      if (first && (owner.handle || control)) return false
      first = false
      if (owner.handle || control || hits.has(owner.overlay.id)) continue
      hits.set(owner.overlay.id, { overlay: owner.overlay, figure: child })
    }
    if (hits.size < 2 || !hits.has(selected.id)) return false
    // Topmost first, by paint order: handles are raised (see `_drawPass`),
    // so dispatch order doesn't say which drawing is on top.
    const order = this.getCompleteOverlays()
    const stack = [...hits.values()].sort((a, b) => order.indexOf(b.overlay) - order.indexOf(a.overlay))
    const at = stack.findIndex(h => h.overlay.id === selected.id)
    const next = stack[(at + 1) % stack.length]
    next.figure.dispatchEvent('mouseClickEvent', event)
    return true
  }

  override drawImp (ctx: CanvasRenderingContext2D): void {
    this._drawPass(ctx, false)
    this._drawSelectionRect(ctx)
  }

  /**
   * Second pass, run by the widget after the crosshair: the overlays at
   * `OVERLAY_Z_LEVEL_ABOVE_CROSSHAIR` or higher, so the crosshair line runs
   * behind them. Doesn't `clear()`, so the first pass's hit regions stay.
   */
  drawAboveCrosshair (ctx: CanvasRenderingContext2D): void {
    this._drawPass(ctx, true)
  }

  private _drawPass (ctx: CanvasRenderingContext2D, aboveCrosshair: boolean): void {
    // Scopes the hit-area debug halo to overlays — see `setDrawingOverlay`.
    setDrawingOverlay(true)
    try {
      const chartStore = this.getWidget().getPane().getChart().getChartStore()
      const overlays = this.getCompleteOverlays()
      // Hit priority, without changing what paints on top: the handles of the
      // selected drawings, then of the hovered one, are hit-tested before
      // everything else in this pass. Otherwise a drawing painted above the
      // selected one takes the press on the selected one's handle, and
      // dragging the handle moves the wrong drawing. Handles only: raising a
      // whole selected overlay let one with a large hit area (a host's chart
      // UI) cover every drawing, so none could be clicked.
      const selectedId = chartStore.getClickOverlayInfo().overlay?.id
      const hoveredId = chartStore.getHoverOverlayInfo().overlay?.id
      const raisedSelected = new Set<Eventful>()
      const raisedHovered = new Set<Eventful>()
      overlays.forEach(overlay => {
        if (chartStore.isOverlayShown(overlay) && (overlay.zLevel >= OVERLAY_Z_LEVEL_ABOVE_CROSSHAIR) === aboveCrosshair) {
          const start = this.getChildren().length
          this._drawOverlay(ctx, overlay)
          const selected = overlay.id === selectedId || chartStore.isOverlaySelected(overlay.id)
          if (!selected && overlay.id !== hoveredId) return
          const handles = this.getChildren().slice(start).filter(c => this._figureOwners.get(c)?.handle === true)
          handles.forEach(c => (selected ? raisedSelected : raisedHovered).add(c))
        }
      })
      this.raiseChildren(raisedSelected)
      this.raiseChildren(raisedHovered)
      const progressOverlay = this.getProgressOverlay()
      if (!aboveCrosshair && isValid(progressOverlay) && chartStore.isOverlayShown(progressOverlay)) {
        this._drawOverlay(ctx, progressOverlay)
      }
    } finally {
      setDrawingOverlay(false)
    }
  }

  /**
   * The marquee itself — a translucent rectangle following a Cmd/Ctrl-drag.
   * Drawn last so it sits over the overlays it is picking up, and only in the
   * pane the drag started in (the rect's coordinates are pane-local).
   */
  private _drawSelectionRect (ctx: CanvasRenderingContext2D): void {
    const pane = this.getWidget().getPane()
    const rect = pane.getChart().getChartStore().getOverlaySelectionRect()
    if (rect?.paneId !== pane.getId()) return
    const x = Math.min(rect.x1, rect.x2)
    const y = Math.min(rect.y1, rect.y2)
    const width = Math.abs(rect.x2 - rect.x1)
    const height = Math.abs(rect.y2 - rect.y1)
    if (width < 1 && height < 1) return
    ctx.save()
    ctx.fillStyle = SELECTION_RECT_FILL
    ctx.strokeStyle = SELECTION_RECT_STROKE
    ctx.lineWidth = 1
    ctx.fillRect(x, y, width, height)
    // Half-pixel offset keeps the 1px border crisp rather than straddling
    // two device pixels.
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1)
    ctx.restore()
  }

  private _drawOverlay (
    ctx: CanvasRenderingContext2D,
    overlay: OverlayImp
  ): void {
    const { points } = overlay
    const pane = this.getWidget().getPane()
    const chart = pane.getChart()
    const chartStore = chart.getChartStore()
    const yAxis = pane.getAxisComponent() as unknown as Nullable<YAxis>
    const coordinates = points.map(point => {
      let dataIndex: Nullable<number> = null
      if (isNumber(point.timestamp)) {
        // Exact index, as in the figure pass above — never the nearest bar.
        dataIndex = chartStore.timestampToFloatIndex(point.timestamp)
      } else if (isNumber(point.dataIndex)) {
        // Fallback to dataIndex if no timestamp
        dataIndex = point.dataIndex
      }
      const coordinate = { x: 0, y: 0 }
      if (isNumber(dataIndex)) {
        coordinate.x = chartStore.dataIndexToCoordinate(dataIndex)
      }
      if (isNumber(point.value)) {
        coordinate.y = yAxis?.convertToPixel(point.value) ?? 0
      }
      return coordinate
    })
    if (coordinates.length > 0) {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
      // @ts-expect-error
      const figures = [].concat(this.getFigures(overlay, coordinates))
      this._drawingOwner = { overlay, handle: false }
      try {
        this.drawFigures(
          ctx,
          overlay,
          figures
        )
        this._drawEditableTextPlaceholders(ctx, overlay, figures)
      } finally {
        this._drawingOwner = null
      }
    }
    this._drawingOwner = { overlay, handle: true }
    try {
      this.drawDefaultFigures(
        ctx,
        overlay,
        coordinates
      )
    } finally {
      this._drawingOwner = null
    }
  }

  /**
   * Draw "+ Add text" placeholder for editableText figures that have empty text,
   * when the overlay is selected (clicked) or hovered.
   * This mirrors TradingView's UX: an affordance appears only when the user
   * is actively interacting with the overlay.
   */
  private _drawEditableTextPlaceholders (
    ctx: CanvasRenderingContext2D,
    overlay: OverlayImp,
    figures: OverlayFigure[]
  ): void {
    const chartStore = this.getWidget().getPane().getChart().getChartStore()
    const hoverOverlayInfo = chartStore.getHoverOverlayInfo()
    const clickOverlayInfo = chartStore.getClickOverlayInfo()

    const isSelected = clickOverlayInfo.overlay?.id === overlay.id
    const isHovered = hoverOverlayInfo.overlay?.id === overlay.id

    if (!isSelected && !isHovered) {
      return
    }

    // The open editor shows its own native placeholder.
    if (this._activeTextEditor !== null && this._activeTextEditor.overlay.id === overlay.id) {
      return
    }

    const defaultStyles = this.getWidget().getPane().getChart().getStyles().overlay

    figures.forEach(figure => {
      if (figure.type !== 'editableText') {
        return
      }

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
      // @ts-expect-error
      const attrsArray: TextAttrs[] = [].concat(figure.attrs)
      attrsArray.forEach(attrs => {
        if (attrs.text.length > 0) {
          return
        }
        // Honour explicit opt-out: figures (e.g. Table cells) can
        // suppress the canvas placeholder by setting attrs.placeholder
        // to null. They still get a usable click target through the
        // figure's explicit width/height.
        if ((attrs as { placeholder?: string | null }).placeholder === null) {
          return
        }

        // Build merged styles the same way drawFigures does
        const figureKey = figure.key
        const attrKey = (attrs as { key?: string }).key
        const effectiveKey = attrKey ?? figureKey
        let keyedStyles = effectiveKey != null && effectiveKey !== ''
          ? overlay.figureStyles[effectiveKey] as Record<string, unknown> | undefined
          : undefined
        if (keyedStyles == null && effectiveKey != null && effectiveKey !== '') {
          for (const fKey of Object.keys(overlay.figureStyles)) {
            if (effectiveKey.startsWith(fKey + '_')) {
              keyedStyles = overlay.figureStyles[fKey] as Record<string, unknown> | undefined
              break
            }
          }
        }

        // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
        // @ts-expect-error
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- ignore
        const baseStyles = { ...defaultStyles.text, ...overlay.styles?.text, ...figure.styles, ...keyedStyles }
        const mergedStyles = baseStyles as Partial<TextStyle>

        // Derive a dimmed placeholder color: 50% opacity of the text color
        const baseColor: string = mergedStyles.color ?? '#FFFFFF'
        const placeholderColor = this._dimColor(baseColor, 0.5)

        const placeholderAttrs: TextAttrs = {
          x: attrs.x,
          y: attrs.y,
          text: '+ Add text',
          align: attrs.align,
          baseline: attrs.baseline
        }

        const placeholderStyles: Partial<TextStyle> = {
          ...mergedStyles,
          color: placeholderColor,
          backgroundColor: 'transparent',
          borderColor: 'transparent',
          borderSize: 0
        }

        // Follow the label's rotation (e.g. a trend line's text runs along
        // the line) — the same pivot the `editableText` figure and the
        // inline editor use, so the placeholder sits where the text will.
        const angle = (attrs as { angle?: number }).angle ?? 0
        if (angle !== 0) {
          ctx.save()
          ctx.translate(attrs.x, attrs.y)
          ctx.rotate(angle)
          placeholderAttrs.x = 0
          placeholderAttrs.y = 0
        }
        this.createFigure({
          name: 'text',
          attrs: placeholderAttrs,
          styles: placeholderStyles
        })?.draw(ctx)
        if (angle !== 0) ctx.restore()
      })
    })
  }

  /**
   * Return a CSS color string at reduced opacity.
   * Handles hex (#RGB, #RRGGBB) and rgb/rgba strings.
   * Falls back to 'rgba(255,255,255,0.5)' for unrecognised formats.
   */
  private _dimColor (color: string, opacity: number): string {
    const trimmed = color.trim()

    // hex shorthand #RGB
    const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed)
    if (hex3 !== null) {
      const r = parseInt(hex3[1] + hex3[1], 16)
      const g = parseInt(hex3[2] + hex3[2], 16)
      const b = parseInt(hex3[3] + hex3[3], 16)
      return `rgba(${r},${g},${b},${opacity})`
    }

    // hex full #RRGGBB
    const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(trimmed)
    if (hex6 !== null) {
      const r = parseInt(hex6[1], 16)
      const g = parseInt(hex6[2], 16)
      const b = parseInt(hex6[3], 16)
      return `rgba(${r},${g},${b},${opacity})`
    }

    // rgb(r, g, b)
    const rgbMatch = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(trimmed)
    if (rgbMatch !== null) {
      return `rgba(${rgbMatch[1]},${rgbMatch[2]},${rgbMatch[3]},${opacity})`
    }

    // rgba(r, g, b, a) — replace existing alpha
    const rgbaMatch = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,[\d.]+\)$/.exec(trimmed)
    if (rgbaMatch !== null) {
      return `rgba(${rgbaMatch[1]},${rgbaMatch[2]},${rgbaMatch[3]},${opacity})`
    }

    return `rgba(255,255,255,${opacity})`
  }

  protected drawFigures (ctx: CanvasRenderingContext2D, overlay: OverlayImp, figures: OverlayFigure[]): void {
    const defaultStyles = this.getWidget().getPane().getChart().getStyles().overlay
    figures.forEach((figure, figureIndex) => {
      const { type, key: figureKey, styles, attrs } = figure
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
      // @ts-expect-error
      const attrsArray = [].concat(attrs)
      attrsArray.forEach((ats) => {
        // Per-figure point ownership: when a figure declares `pointIndex`,
        // dragging it moves only that point (e.g. Callout's bubble rect
        // owns point 1 — its centre — so dragging the bubble doesn't
        // also drag the anchor). Default is 'other' = translate all
        // points by cursor delta, preserving the engine's prior
        // behaviour for every overlay that doesn't opt in.
        const ownPointIndex = (figure as { pointIndex?: number }).pointIndex
        const events = typeof ownPointIndex === 'number'
          ? this._createFigureEvents(overlay, 'point', ownPointIndex, figure)
          : this._createFigureEvents(overlay, 'other', figureIndex, figure)
        // Support per-attr key for granular styling (e.g., each Fibonacci level)
        // Attr key takes precedence over figure key
        const attrKey = (ats as { key?: string }).key
        const effectiveKey = attrKey ?? figureKey
        let keyedStyles = effectiveKey != null && effectiveKey !== '' ? overlay.figureStyles[effectiveKey] as Record<string, unknown> | undefined : undefined
        // Prefix-match fallback: for composite keys like 'fan_0.5_grid_x', check 'fan_0.5'
        if (keyedStyles == null && effectiveKey != null && effectiveKey !== '') {
          for (const fKey of Object.keys(overlay.figureStyles)) {
            if (effectiveKey.startsWith(fKey + '_')) {
              keyedStyles = overlay.figureStyles[fKey] as Record<string, unknown> | undefined
              break
            }
          }
        }
        // Style merge order: defaults < instance styles < figure styles < keyed figureStyles
        // figureStyles override inline styles so per-figure customization always wins
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ignore
        // @ts-expect-error
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- ignore
        const ss = scaleDialogDashes({ ...defaultStyles[type], ...overlay.styles?.[type], ...styles, ...keyedStyles })
        // Skip drawing editableText figures while the overlay is
        // being edited. The live-resize path replaces figure objects
        // each render, so a `figure === figure` identity check would
        // let the stale-then-new editableText draw behind the
        // textarea on every keystroke; an overlay-id match is the
        // right granularity.
        //
        // We ALSO use this render pass to snap the textarea to the
        // figure's current screen coordinates — that's what makes
        // zoom / pan during editing keep the textarea aligned with
        // the bubble (every chart-coord change triggers a redraw,
        // drawFigures walks here with the figure's updated attrs,
        // and the reposition reads off them before bailing out of
        // the draw).
        if (type === 'editableText' && this._activeTextEditor !== null && this._activeTextEditor.overlay.id === overlay.id) {
          // When the overlay carries multiple editableText figures
          // (e.g. Table cells), an overlay-id match alone would
          // suppress every cell while one is edited AND repos the
          // textarea onto whichever cell drew last. Disambiguate by
          // figure key: only the ACTIVE cell skips draw + repos the
          // textarea; every other cell draws normally so existing
          // content stays visible during the edit.
          const activeKey = this._activeTextEditor.figure.key ?? (this._activeTextEditor.figure.attrs as { key?: string }).key
          const currentKey = figureKey ?? (ats as { key?: string }).key
          if (activeKey === undefined || activeKey === currentKey) {
            this._repositionTextEditor(ats as TextAttrs, ss as Partial<TextStyle>)
            return
          }
        }
        this.createFigure({
          name: type, attrs: ats, styles: ss
        }, events ?? undefined)?.draw(ctx)
      })
    })
  }

  /**
   * What this pane paints and hit-tests: its own overlays, after the ones from
   * other panes that run through it (`spansPanes`, a vertical line drawn on
   * the price pane), so its own stay on top.
   */
  protected getCompleteOverlays (): OverlayImp[] {
    const pane = this.getWidget().getPane()
    const store = pane.getChart().getChartStore()
    const own = store.getOverlaysByPaneId(pane.getId())
    const foreign = store.getSpanningOverlays(pane.getId())
    return foreign.length === 0 ? own : [...foreign, ...own]
  }

  /** `overlay` belongs to another pane and only runs through this one. */
  protected isForeign (overlay: Overlay): boolean {
    return overlay.paneId !== this.getWidget().getPane().getId()
  }

  protected getProgressOverlay (): Nullable<OverlayImp> {
    const pane = this.getWidget().getPane()
    const info = pane.getChart().getChartStore().getProgressOverlayInfo()
    if (isValid(info) && info.paneId === pane.getId()) {
      return info.overlay
    }
    return null
  }

  protected getFigures (
    o: Overlay,
    coordinates: Coordinate[]
  ): OverlayFigure | OverlayFigure[] {
    const widget = this.getWidget()
    const pane = widget.getPane()
    const chart = pane.getChart()
    const yAxis = pane.getAxisComponent() as unknown as Nullable<YAxis>
    const xAxis = chart.getXAxisPane().getAxisComponent()
    const bounding = widget.getBounding()
    return o.createPointFigures?.({ chart, overlay: o, coordinates, bounding, xAxis, yAxis, paneId: pane.getId() }) ?? []
  }

  protected drawDefaultFigures (
    ctx: CanvasRenderingContext2D,
    overlay: OverlayImp,
    coordinates: Coordinate[]
  ): void {
    // A handle sits at the point's price, which this pane's scale can't place.
    const need = this.isForeign(overlay) ? false : overlay.needDefaultPointFigure
    // Whitelist when supplied (number[]): only render default handles
    // for the listed point indices. Otherwise truthy renders all,
    // falsy renders none — preserving prior boolean behaviour.
    const allowedIndices: Set<number> | null = Array.isArray(need)
      ? new Set(need)
      : null
    if (need) {
      const chartStore = this.getWidget().getPane().getChart().getChartStore()
      const hoverOverlayInfo = chartStore.getHoverOverlayInfo()
      const clickOverlayInfo = chartStore.getClickOverlayInfo()
      if (
        (hoverOverlayInfo.overlay?.id === overlay.id && hoverOverlayInfo.figureType !== 'none') ||
        (clickOverlayInfo.overlay?.id === overlay.id && clickOverlayInfo.figureType !== 'none') ||
        // Part of a multi-selection (Cmd/Ctrl-click or marquee): show the same
        // handles a single click gives, so what will be deleted is visible.
        chartStore.isOverlaySelected(overlay.id)
      ) {
        const defaultStyles = chartStore.getStyles().overlay
        // One handle colour for every drawing (the theme's), never the
        // drawing's own: a line at 0% opacity would take its handles with it.
        const pointStyles = { ...defaultStyles.point, ...overlay.styles?.point }
        const isTvMode = pointStyles.mode === 'stroke'
        const touchInput = chartStore.isTouchInput()
        // Get chart container background color for stroke-mode fill
        let bgColor = '#000000'
        if (isTvMode) {
          const container = this.getWidget().getPane().getChart().getContainer()
          const computed = window.getComputedStyle(container).backgroundColor
          if (computed !== '' && computed !== 'transparent' && computed !== 'rgba(0, 0, 0, 0)') {
            bgColor = computed
          }
        }
        // Extra handles follow the points, numbered on from them, so hover and
        // drag treat them exactly like point handles.
        const extra = overlay.createExtraHandles?.({ overlay, coordinates, isTouch: touchInput }) ?? []
        const handles = [
          ...coordinates.map(({ x, y }) => ({ x, y, square: false, hideWhileDragged: false, zoneRadius: undefined })),
          ...extra.map(({ x, y, square, hideWhileDragged, zoneRadius }) => ({ x, y, square: square === true, hideWhileDragged, zoneRadius }))
        ]
        const dragged = this._draggedHandle?.overlayId === overlay.id ? this._draggedHandle.index : -1
        handles.forEach(({ x, y, square, hideWhileDragged, zoneRadius }, index) => {
          if (index === dragged && hideWhileDragged === true) return
          // Skip points not in the allow-list (when `needDefaultPointFigure`
          // is a number[] whitelist).
          if (index < coordinates.length && allowedIndices !== null && !allowedIndices.has(index)) return
          let radius = pointStyles.radius
          let color = pointStyles.color
          let borderColor = pointStyles.borderColor
          let borderSize = pointStyles.borderSize
          if (
            hoverOverlayInfo.overlay?.id === overlay.id &&
            hoverOverlayInfo.figureType === 'point' &&
            hoverOverlayInfo.figure?.key === `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`
          ) {
            radius = pointStyles.activeRadius
            color = pointStyles.activeColor
            borderColor = pointStyles.activeBorderColor
            borderSize = pointStyles.activeBorderSize
          }
          if (touchInput) radius = Math.round(radius * TOUCH_HANDLE_SCALE)

          const cursor = overlay.handleCursor?.({ overlay, coordinates, index })

          if (zoneRadius !== undefined) {
            const attrs = { x, y, r: zoneRadius }
            const styles = { color: 'transparent' }
            this.createFigure(
              { name: 'circle', attrs, styles },
              this._createFigureEvents(
                overlay,
                'point',
                index,
                { key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`, type: 'circle', attrs, styles, cursor }
              ) ?? undefined
            )?.draw(ctx)
            return
          }

          if (isTvMode && square) {
            // TV's edge handle: a rounded square the size of the ring.
            const half = Math.round(radius * 1.2)
            const attrs = { x: x - half, y: y - half, width: half * 2, height: half * 2 }
            this.createFigure({ name: 'rect', attrs, styles: { style: 'fill', color: bgColor, borderRadius: 2 } })?.draw(ctx)
            this.createFigure(
              {
                name: 'rect',
                attrs,
                styles: { style: 'stroke', color: 'transparent', borderColor, borderSize, borderRadius: 2, borderStyle: 'solid' }
              },
              this._createFigureEvents(
                overlay,
                'point',
                index,
                { key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`, type: 'rect', attrs, styles: { borderColor }, cursor }
              ) ?? undefined
            )?.draw(ctx)
          } else if (isTvMode) {
            // TV-style: stroke circle with chart bg fill, 40% wider diameter (20% larger radius)
            const tvRadius = Math.round(radius * 1.2)
            // Draw filled background circle first, then stroke on top
            this.createFigure({
              name: 'circle',
              attrs: { x, y, r: tvRadius },
              styles: { color: bgColor }
            })?.draw(ctx)
            this.createFigure(
              {
                name: 'circle',
                attrs: { x, y, r: tvRadius },
                styles: {
                  style: 'stroke',
                  color: 'transparent',
                  borderColor,
                  borderSize,
                  borderStyle: 'solid'
                }
              },
              this._createFigureEvents(
                overlay,
                'point',
                index,
                {
                  key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`,
                  cursor,
                  type: 'circle',
                  attrs: { x, y, r: tvRadius },
                  styles: { borderColor }
                }
              ) ?? undefined
            )?.draw(ctx)
          } else {
            // Solid mode: two concentric filled circles (border + fill)
            this.createFigure(
              {
                name: 'circle',
                attrs: { x, y, r: radius + borderSize },
                styles: { color: borderColor }
              },
              this._createFigureEvents(
                overlay,
                'point',
                index,
                {
                  key: `${OVERLAY_FIGURE_KEY_PREFIX}point_${index}`,
                  cursor,
                  type: 'circle',
                  attrs: { x, y, r: radius + borderSize },
                  styles: { color: borderColor }
                }
              ) ?? undefined
            )?.draw(ctx)
            this.createFigure({
              name: 'circle',
              attrs: { x, y, r: radius },
              styles: { color }
            })?.draw(ctx)
          }
        })
      }
    }
  }
}
