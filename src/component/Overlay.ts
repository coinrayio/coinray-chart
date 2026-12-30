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
import type DeepPartial from '../common/DeepPartial'
import type ExcludePickPartial from '../common/ExcludePickPartial'
import type Point from '../common/Point'
import type Coordinate from '../common/Coordinate'
import type Bounding from '../common/Bounding'
import type { OverlayStyle } from '../common/Styles'
import type { MouseTouchEvent } from '../common/EventHandler'
import { clone, isArray, isBoolean, isFunction, isNumber, isString, isValid, merge } from '../common/utils/typeChecks'

import type { XAxis } from './XAxis'
import type { YAxis } from './YAxis'
import type ChartStore from '../Store'
import type { Chart } from '../Chart'

export type OverlayMode = 'normal' | 'weak_magnet' | 'strong_magnet'

export interface OverlayPerformEventParams {
  currentStep: number
  mode: OverlayMode
  points: Array<Partial<Point>>
  performPointIndex: number
  performPoint: Partial<Point>
}

/**
 * Drawing mode for overlays
 * - 'step': Traditional click-based drawing (default)
 * - 'continuous': Freehand drawing with mouse down, move, up
 */
export type OverlayDrawingMode = 'step' | 'continuous'

export type OverlayTextChangeCallback<E> = (event: OverlayTextChangeEvent<E>) => void

export interface OverlayEventCollection<E> {
  onDrawStart: Nullable<OverlayEventCallback<E>>
  onDrawing: Nullable<OverlayEventCallback<E>>
  onDrawEnd: Nullable<OverlayEventCallback<E>>
  onRemoved: Nullable<OverlayEventCallback<E>>
  onClick: Nullable<OverlayEventCallback<E>>
  onDoubleClick: Nullable<OverlayEventCallback<E>>
  onRightClick: Nullable<OverlayEventCallback<E>>
  onMiddleClick: Nullable<OverlayEventCallback<E>>
  onPressedMoveStart: Nullable<OverlayEventCallback<E>>
  onPressedMoving: Nullable<OverlayEventCallback<E>>
  onPressedMoveEnd: Nullable<OverlayEventCallback<E>>
  onMouseMove: Nullable<OverlayEventCallback<E>>
  onMouseEnter: Nullable<OverlayEventCallback<E>>
  onMouseLeave: Nullable<OverlayEventCallback<E>>
  onSelected: Nullable<OverlayEventCallback<E>>
  onDeselected: Nullable<OverlayEventCallback<E>>
  onTextChange: Nullable<OverlayTextChangeCallback<E>>
}

export function checkOverlayFigureEvent (
  targetEventType: keyof Omit<OverlayEventCollection<unknown>, 'onDrawStart' | 'onDrawing' | 'onDrawEnd' | 'onRemoved' | 'onTextChange'>,
  figure: Nullable<OverlayFigure>
): boolean {
  const ignoreEvent = figure?.ignoreEvent ?? false
  if (isBoolean(ignoreEvent)) {
    return !ignoreEvent
  }
  return !ignoreEvent.includes(targetEventType)
}

export interface OverlayFigure {
  key?: string
  type: string
  attrs: unknown
  styles?: unknown
  ignoreEvent?: boolean | Array<keyof Omit<OverlayEventCollection<unknown>, 'onDrawStart' | 'onDrawing' | 'onDrawEnd' | 'onRemoved' | 'onTextChange'>>
  /**
   * Optional point index — when set, dragging this figure translates ONLY
   * the overlay's point at this index, instead of the engine's default
   * behaviour of translating every point by the cursor delta. Use this
   * when one figure visually "belongs to" one specific point and should
   * drag with it (e.g. a Callout's bubble owns its bubble-centre point;
   * the anchor is owned by the engine's default point handle). Without
   * this, the user drags the figure → the whole overlay moves, which is
   * wrong for multi-point overlays whose points should be independently
   * positionable.
   */
  pointIndex?: number
  /**
   * When true, dragging this figure SKIPS the engine's default
   * point translation entirely. The overlay's `onPressedMoving`
   * handler takes full responsibility for whatever drag behaviour
   * the figure encodes (e.g. resizing a Table column, instead of
   * moving the whole table). Use this for "in-shape" draggable
   * handles whose effect should be data-driven (cell sizes,
   * sub-shape geometry) rather than a point translation.
   */
  noTranslate?: boolean
  /**
   * Optional CSS cursor (e.g. `'col-resize'`, `'row-resize'`,
   * `'grab'`) applied while the cursor hovers this figure. When
   * omitted the engine uses its default `'pointer'`. Used by
   * Table borders to surface the resize-affordance natively
   * without each overlay having to wire its own onMouseMove.
   */
  cursor?: string
}

export interface OverlayCreateFiguresCallbackParams<E> {
  chart: Chart
  overlay: Overlay<E>
  coordinates: Coordinate[]
  bounding: Bounding
  xAxis: Nullable<XAxis>
  yAxis: Nullable<YAxis>
  /**
   * The pane being drawn. It differs from `overlay.paneId` when the overlay
   * spans panes (`spansPanes`) and this is another pane it runs through:
   * draw only what belongs there (a vertical line's line, not its text).
   */
  paneId?: string
}

export interface OverlayEvent<E> extends Partial<MouseTouchEvent> {
  figure?: OverlayFigure
  overlay: Overlay<E>
  chart: Chart
  /**
   * `onPressedMoving` only: put the crosshair here (pane px) instead of under
   * the pointer, so it sits on the line being dragged once that line snaps or
   * lags the pointer. A missing axis stays with the pointer.
   */
  pinCrosshair?: (coordinate: Partial<Coordinate>) => void
}

export interface OverlayTextChangeEvent<E> {
  figure?: OverlayFigure
  figureKey?: string
  overlay: Overlay<E>
  chart: Chart
  text: string
  /**
   * `true` only when the edit is finalised (blur / Escape commit), `false`
   * on the per-keystroke live-update path. Consumers persist on the
   * committed event only, so an autosave doesn't fire on every character.
   */
  committed: boolean
}

export type OverlayEventCallback<E> = (event: OverlayEvent<E>) => void

export type OverlayCreateFiguresCallback<E> = (params: OverlayCreateFiguresCallbackParams<E>) => OverlayFigure | OverlayFigure[]

export interface Overlay<E = unknown> extends OverlayEventCollection<E> {
  /**
   * Unique identification
   */
  id: string

  /**
   * Group id
   */
  groupId: string

  /**
   * Pane id
   */
  paneId: string

  /**
   * Name
   */
  name: string

  /**
   * Total number of steps required to complete mouse operation
   */
  totalStep: number

  /**
   * Current step
   */
  currentStep: number

  /**
   * Drawing mode: 'step' for click-based, 'continuous' for freehand
   */
  drawingMode: OverlayDrawingMode

  /**
   * Whether it is locked. When it is true, it will not respond to events
   */
  lock: boolean

  /**
   * Whether a finger can drag it without selecting it first. Off for
   * drawings: as on TradingView's apps, a touch that lands on an unselected
   * drawing pans the chart, and a tap selects it so the next touch moves it.
   * On for chart controls a trader drags directly, such as order lines.
   * The mouse is unaffected: a press drags any unlocked overlay.
   */
  dragUnselectedOnTouch: boolean

  /**
   * Whether the overlay is visible
   */
  visible: boolean

  /**
   * Draw level
   */
  zLevel: number

  /**
   * Controls whether the engine renders its default point handles
   * (small circles drawn at each coordinate when the overlay is
   * hovered or selected).
   *
   *   • `true`  — render at every point.
   *   • `false` — render at none.
   *   • `number[]` — render only at the listed point indices. Use this
   *     when one of the points is already represented by a custom
   *     figure (e.g. Callout's bubble rect IS the bubble-centre's
   *     handle, so the default circle in the middle of the bubble
   *     would just clutter the editing area).
   */
  needDefaultPointFigure: boolean | number[]

  /**
   * Whether the default figure on the Y axis is required
   */
  needDefaultXAxisFigure: boolean

  /**
   * Whether the default figure on the X axis is required
   */
  needDefaultYAxisFigure: boolean

  /**
   * Mode
   */
  mode: OverlayMode

  /**
   * When mode is weak_magnet is the response distance
   */
  modeSensitivity: number

  /**
   * Time and value information
   */
  points: Array<Partial<Point>>

  /**
   * Extended Data
   */
  extendData: E

  /**
   * The style information and format are consistent with the overlay in the unified configuration
   */
  styles: Nullable<DeepPartial<OverlayStyle>>

  /**
   * Per-figure-key style overrides.
   * Keys match figure.key or individual attr.key values for granular styling.
   * Example: { 'fib_0.618': { color: 'gold' }, 'fib_1': { color: 'red' } }
   * This enables TradingView-like per-level styling for Fibonacci, waves, etc.
   */
  figureStyles: Record<string, unknown>

  /**
   * Create figures corresponding to points
   */
  createPointFigures: Nullable<OverlayCreateFiguresCallback<E>>

  /**
   * Create figures on the Y axis
   */
  createXAxisFigures: Nullable<OverlayCreateFiguresCallback<E>>

  /**
   * Create figures on the X axis
   */
  createYAxisFigures: Nullable<OverlayCreateFiguresCallback<E>>

  /**
   * Special handling callbacks when pressing events
   */
  performEventPressedMove: Nullable<(params: OverlayPerformEventParams) => void>

  /**
   * In drawing, special handling callback when moving events
   */
  performEventMoveForDrawing: Nullable<(params: OverlayPerformEventParams) => void>

  /**
   * Template-owned hook run once when an interactive draw completes, before
   * `onDrawEnd`. Hosts replace `onDrawEnd` on every overlay they create, so a
   * template that must finish its own geometry (a one-click tool that derives
   * further anchors, e.g. a position's stop, target and right edge) does it
   * here, where the chart is available for pixel ↔ point conversion.
   *
   * It can also refuse the points by calling `restartDrawing` on the overlay:
   * the drawing is then not filed, `onDrawEnd` doesn't run, and the tool waits
   * for its first point again.
   */
  completeDrawing: Nullable<(params: { overlay: Overlay<E>, chart: Chart }) => void>

  /**
   * Template-owned: true when the overlay also runs through every other pane
   * (TradingView's vertical line, drawn on the price pane, crosses each
   * indicator pane below it). Every pane then paints it and hit-tests it, so
   * it can be picked, dragged and deleted from any of them. In a pane other
   * than its own only its x means anything: no handles are drawn there, and
   * a point taken there keeps the overlay's own value.
   */
  spansPanes: Nullable<(overlay: Overlay<E>) => boolean>

  /**
   * Drag handles beyond the one per point, for handles TradingView shows at
   * places no point sits: a rectangle's other corners and edge midpoints, a
   * channel's far ends. Returned in pane pixels from the points' pixels;
   * `square` draws TV's square edge handle instead of a ring. Shown wherever
   * the default point handles are.
   */
  createExtraHandles: Nullable<(params: { overlay: Overlay<E>, coordinates: Coordinate[], isTouch?: boolean }) => OverlayExtraHandle[]>

  /**
   * Applies a drag of extra handle `index` (into `createExtraHandles`) at
   * `coordinate`, in pane pixels, by rewriting `overlay.points`. `coordinates`
   * are the points' pixels as they stand; `toPoint` turns pixels into a point.
   */
  /**
   * The cursor over handle `index` — the points' handles first, then the
   * extra ones — such as TV's resize arrows on a rectangle's corners and
   * edges. Unset or undefined keeps the default pointer.
   */
  handleCursor: Nullable<(params: { overlay: Overlay<E>, coordinates: Coordinate[], index: number }) => string | undefined>

  moveExtraHandle: Nullable<(params: {
    overlay: Overlay<E>
    index: number
    coordinate: Coordinate
    coordinates: Coordinate[]
    /** Shift is held: snap the handle the way the tool's own points snap. */
    shiftKey?: boolean
    /** `free` skips the magnet: for a point that only follows the dragged one. */
    toPoint: (coordinate: Coordinate, free?: boolean) => Partial<Point>
    toCoordinate: (point: Partial<Point>) => Coordinate | null
    /** `coordinates` as they were at the press: a size kept through the drag measures from here, as each step's pixels are rounded. */
    pressCoordinates: Coordinate[]
    /** Where the pointer pressed: one object per press, for a handle that moves by how far it was dragged. */
    pressCoordinate?: Coordinate
  }) => void>

  /**
   * Open the inline text editor as soon as an interactive draw completes, so
   * the user can type straight away. For text tools only (TradingView does it
   * for Text, Note, Callout and similar): on any other drawing an empty label
   * would leave a focused, invisible editor over it that swallows the next click.
   */
  editTextOnCreate: boolean
}

export type OverlayTemplate<E = unknown> = ExcludePickPartial<Omit<Overlay<E>, 'id' | 'groupId' | 'paneId' | 'points' | 'currentStep'>, 'name'>

export interface OverlayExtraHandle {
  x: number
  y: number
  square?: boolean
  /** Not drawn while it is being dragged, for a handle that stays put (a midpoint) instead of following the cursor. */
  hideWhileDragged?: boolean
  /** Dragging it moves the whole drawing, exactly like dragging its body (a circle's centre). `moveExtraHandle` is not called. */
  movesDrawing?: boolean
  /** An invisible zone of this radius instead of a drawn handle. Handles listed after it win where they overlap. */
  zoneRadius?: number
}

export type OverlayCreate<E = unknown> = ExcludePickPartial<Omit<Overlay<E>, 'currentStep' | 'totalStep' | 'createPointFigures' | 'createXAxisFigures' | 'createYAxisFigures' | 'performEventPressedMove' | 'performEventMoveForDrawing' | 'completeDrawing' | 'createExtraHandles' | 'moveExtraHandle' | 'handleCursor' | 'spansPanes'>, 'name'>
export type OverlayOverride<E = unknown> = Partial<Omit<Overlay<E>, 'currentStep' | 'totalStep' | 'createPointFigures' | 'createXAxisFigures' | 'createYAxisFigures' | 'performEventPressedMove' | 'performEventMoveForDrawing' | 'completeDrawing' | 'createExtraHandles' | 'moveExtraHandle' | 'handleCursor' | 'spansPanes'>>

export type OverlayFilter<E = unknown> = Partial<Pick<Overlay<E>, 'id' | 'groupId' | 'name' | 'paneId'>>

export type OverlayInnerConstructor<E = unknown> = new () => OverlayImp<E>
export type OverlayConstructor<E = unknown> = new () => Overlay<E>

const OVERLAY_DRAW_STEP_START = 1
const OVERLAY_DRAW_STEP_FINISHED = -1

export const OVERLAY_ID_PREFIX = 'overlay_'

export const OVERLAY_FIGURE_KEY_PREFIX = 'overlay_figure_'

/**
 * Debug aid: trace how a drag moves an overlay's points. Off by default —
 * turn it on with `setOverlayDragDebug(true)` when a drawing's anchors end up
 * somewhere other than where the drag should have put them. Every press logs
 * the grabbed point and the starting anchors; every move logs the
 * bar/value deltas being applied and the anchors that came out, so a point
 * that shifts by a different amount than its neighbours is visible directly.
 */
let dragDebug = false

export function setOverlayDragDebug (enabled: boolean): void {
  dragDebug = enabled
}

function logDrag (stage: string, payload: Record<string, unknown>): void {
  if (!dragDebug) return
  console.log(`[overlay-drag] ${stage}`, payload)
}

export default class OverlayImp<E = unknown> implements Overlay<E> {
  id: string
  groupId = ''
  paneId: string
  name: string
  totalStep = 1
  currentStep = OVERLAY_DRAW_STEP_START
  drawingMode: OverlayDrawingMode = 'step'
  lock = false
  dragUnselectedOnTouch = false
  visible = true
  zLevel = 0
  needDefaultPointFigure = false
  needDefaultXAxisFigure = false
  needDefaultYAxisFigure = false
  mode: OverlayMode = 'normal'
  // Pixel radius around each OHLC point that weak-magnet mode
  // treats as "in range" — cursor within `modeSensitivity` px
  // of open/high/low/close snaps to that point, further away
  // returns the raw cursor value. 60 px matches TV's weak-
  // magnet feel dialled in against side-by-side testing;
  // tighter radii read as "barely snaps" even after the
  // algorithm fix because TV's halo is unusually wide.
  modeSensitivity = 60
  points: Array<Partial<Point>> = []
  extendData: E
  styles: Nullable<DeepPartial<OverlayStyle>> = null
  figureStyles: Record<string, unknown> = {}
  createPointFigures: Nullable<OverlayCreateFiguresCallback<E>> = null
  createXAxisFigures: Nullable<OverlayCreateFiguresCallback<E>> = null
  createYAxisFigures: Nullable<OverlayCreateFiguresCallback<E>> = null
  performEventPressedMove: Nullable<(params: OverlayPerformEventParams) => void> = null
  performEventMoveForDrawing: Nullable<(params: OverlayPerformEventParams) => void> = null
  completeDrawing: Nullable<(params: { overlay: Overlay<E>, chart: Chart }) => void> = null
  createExtraHandles: Overlay<E>['createExtraHandles'] = null
  moveExtraHandle: Overlay<E>['moveExtraHandle'] = null
  handleCursor: Overlay<E>['handleCursor'] = null
  spansPanes: Overlay<E>['spansPanes'] = null
  editTextOnCreate = false
  onDrawStart: Nullable<OverlayEventCallback<E>> = null
  onDrawing: Nullable<OverlayEventCallback<E>> = null
  onDrawEnd: Nullable<OverlayEventCallback<E>> = null
  onClick: Nullable<OverlayEventCallback<E>> = null
  onDoubleClick: Nullable<OverlayEventCallback<E>> = null
  onRightClick: Nullable<OverlayEventCallback<E>> = null
  onMiddleClick: Nullable<OverlayEventCallback<E>> = null
  onPressedMoveStart: Nullable<OverlayEventCallback<E>> = null
  onPressedMoving: Nullable<OverlayEventCallback<E>> = null
  onPressedMoveEnd: Nullable<OverlayEventCallback<E>> = null
  onMouseMove: Nullable<OverlayEventCallback<E>> = null
  onMouseEnter: Nullable<OverlayEventCallback<E>> = null
  onMouseLeave: Nullable<OverlayEventCallback<E>> = null
  onRemoved: Nullable<OverlayEventCallback<E>> = null
  onSelected: Nullable<OverlayEventCallback<E>> = null
  onDeselected: Nullable<OverlayEventCallback<E>> = null
  onTextChange: Nullable<OverlayTextChangeCallback<E>> = null

  private _prevOverlay: Overlay<E>

  private _prevPressedPoint: Nullable<Partial<Point>> = null
  private _prevPressedPoints: Array<Partial<Point>> = []

  constructor (overlay: OverlayTemplate<E>) {
    this.override(overlay)
  }

  override (overlay: Partial<Overlay<E>>): void {
    this._prevOverlay = clone({
      ...this,
      _prevOverlay: null
    })

    const {
      id,
      name,
      currentStep: _,
      points,
      styles,
      figureStyles,
      ...others
    } = overlay

    merge(this, others)

    if (!isString(this.name)) {
      this.name = name ?? ''
    }

    if (!isString(this.id) && isString(id)) {
      this.id = id
    }

    if (isValid(styles)) {
      this.styles ??= {}
      merge(this.styles, styles)
    }

    if (isValid(figureStyles)) {
      merge(this.figureStyles, figureStyles)
    }

    if (isArray(points) && points.length > 0) {
      let repeatTotalStep = 0
      this.points = [...points]
      // Variable-length tools (polyline, path, any waves) have no fixed count
      // to reach, so points handed in — a restore, or an API create — mean a
      // finished drawing. Without this each one stays "in progress", and the
      // next overlay created replaces it.
      const variableLength = this.totalStep === Number.MAX_SAFE_INTEGER
      if (variableLength || points.length >= this.totalStep - 1) {
        this.currentStep = OVERLAY_DRAW_STEP_FINISHED
        repeatTotalStep = variableLength ? points.length : this.totalStep - 1
      } else {
        this.currentStep = points.length + 1
        repeatTotalStep = points.length
      }
      // Prevent wrong drawing due to wrong points
      if (isFunction(this.performEventMoveForDrawing)) {
        for (let i = 0; i < repeatTotalStep; i++) {
          this.performEventMoveForDrawing({
            currentStep: i + 2,
            mode: this.mode,
            points: this.points,
            performPointIndex: i,
            performPoint: this.points[i]
          })
        }
      }

      if (this.currentStep === OVERLAY_DRAW_STEP_FINISHED) {
        this.performEventPressedMove?.({
          currentStep: this.currentStep,
          mode: this.mode,
          points: this.points,
          performPointIndex: this.points.length - 1,
          performPoint: this.points[this.points.length - 1]
        })
      }
    }
  }

  shouldUpdate (): { draw: boolean, sort: boolean } {
    const sort = this._prevOverlay.zLevel !== this.zLevel
    const draw = sort ||
      JSON.stringify(this._prevOverlay.points) !== JSON.stringify(this.points) ||
      this._prevOverlay.visible !== this.visible ||
      this._prevOverlay.extendData !== this.extendData ||
      this._prevOverlay.styles !== this.styles ||
      JSON.stringify(this._prevOverlay.figureStyles) !== JSON.stringify(this.figureStyles)

    return { sort, draw }
  }

  nextStep (): void {
    if (this.currentStep === this.totalStep - 1) {
      this.currentStep = OVERLAY_DRAW_STEP_FINISHED
    } else {
      this.currentStep++
    }
  }

  forceComplete (): void {
    this.currentStep = OVERLAY_DRAW_STEP_FINISHED
  }

  /** Back to waiting for the first point. */
  restartDrawing (): void {
    this.points = []
    this.currentStep = OVERLAY_DRAW_STEP_START
  }

  isDrawing (): boolean {
    return this.currentStep !== OVERLAY_DRAW_STEP_FINISHED
  }

  isStart (): boolean {
    return this.currentStep === OVERLAY_DRAW_STEP_START
  }

  isContinuousDrawing (): boolean {
    return this.drawingMode === 'continuous'
  }

  /**
   * Add a point during continuous drawing mode
   */
  addPointForContinuousDrawing (point: Partial<Point>): boolean {
    const newPoint: Partial<Point> = {}
    if (isNumber(point.timestamp)) {
      newPoint.timestamp = point.timestamp
    }
    if (isNumber(point.dataIndex)) {
      newPoint.dataIndex = point.dataIndex
    }
    if (isNumber(point.value)) {
      newPoint.value = point.value
    }
    this.points.push(newPoint)
    return true
  }

  /**
   * Start continuous drawing - set first point
   */
  startContinuousDrawing (point: Partial<Point>): void {
    this.points = []
    this.addPointForContinuousDrawing(point)
    this.currentStep = 2 // Mark as actively drawing
  }

  /**
   * Complete continuous drawing
   */
  completeContinuousDrawing (): void {
    this.currentStep = OVERLAY_DRAW_STEP_FINISHED
  }

  eventMoveForDrawing (point: Partial<Point>): void {
    const pointIndex = this.currentStep - 1
    const newPoint: Partial<Point> = {}
    if (isNumber(point.timestamp)) {
      newPoint.timestamp = point.timestamp
    }
    if (isNumber(point.dataIndex)) {
      newPoint.dataIndex = point.dataIndex
    }
    if (isNumber(point.value)) {
      newPoint.value = point.value
    }
    this.points[pointIndex] = newPoint
    this.performEventMoveForDrawing?.({
      currentStep: this.currentStep,
      mode: this.mode,
      points: this.points,
      performPointIndex: pointIndex,
      performPoint: newPoint
    })
  }

  /**
   * `keep` holds one axis where the press left it — a Shift drag locked to
   * the other one — so the point moves in time or in price only.
   */
  eventPressedPointMove (point: Partial<Point>, pointIndex: number, keep?: 'price' | 'time'): void {
    const from = keep === undefined ? undefined : this._prevPressedPoints[pointIndex] as Partial<Point> | undefined
    if (from !== undefined) {
      point = keep === 'price'
        ? { ...point, value: from.value }
        : { ...point, timestamp: from.timestamp, dataIndex: from.dataIndex }
    }
    // ALTD-1915.12 — per-point drag respects the Coordinates
    // tab's `lockPrice` / `lockTime` flags on `extendData`.
    // Both live on the overlay's own `extendData` so consumers
    // can also toggle them via `chart.overrideOverlay`.
    const ext = this.extendData as {
      lockPrice?: boolean
      lockTime?: boolean
      lockAspectRatio?: boolean
      aspectRatio?: number
    } | null | undefined
    const lockPrice = ext?.lockPrice === true
    const lockTime = ext?.lockTime === true

    // ALTD-1915.12.1 — lock-aspect-ratio proportional drag.
    // Superchart's Coordinates tab captures the initial ratio
    // on flag-flip for rect (and only rect) and stashes it in
    // `extendData.aspectRatio`. Missing `aspectRatio` → engine
    // skips the constraint (safe default for shapes where the
    // math doesn't apply, e.g. circle where the concept is
    // meaningless).
    if (
      ext?.lockAspectRatio === true &&
      isNumber(ext.aspectRatio) &&
      ext.aspectRatio > 0 &&
      this.points.length >= 2 &&
      !lockPrice &&
      !lockTime &&
      isNumber(point.dataIndex) &&
      isNumber(point.value)
    ) {
      const rawMode = (ext as { aspectRatioMode?: unknown }).aspectRatioMode
      const mode: string = typeof rawMode === 'string' ? rawMode : 'boundingBox'

      // ── Similar-shape: rotate + scale every point around the
      // captured centroid so the shape stays similar. All
      // points move; the dragged vertex tracks the cursor
      // exactly, the rest re-position via the transform.
      if (
        mode === 'similar' &&
        Array.isArray((ext as { aspectRatioOffsets?: unknown }).aspectRatioOffsets) &&
        (ext as { aspectRatioCentroid?: { x?: number; y?: number } }).aspectRatioCentroid != null
      ) {
        const centroid = (ext as { aspectRatioCentroid: { x: number; y: number } }).aspectRatioCentroid
        const offsets = (ext as { aspectRatioOffsets: Array<{ x: number; y: number }> }).aspectRatioOffsets
        if (offsets.length === this.points.length) {
          const origOffset = offsets[pointIndex]
          const origMag = Math.hypot(origOffset.x, origOffset.y)
          if (origMag > 0) {
            const newVecX = point.dataIndex - centroid.x
            const newVecY = point.value - centroid.y
            const newMag = Math.hypot(newVecX, newVecY)
            const scale = newMag / origMag
            // Rotation φ = atan2(new) − atan2(orig). Applied to
            // every offset then re-planted around the centroid.
            const origAngle = Math.atan2(origOffset.y, origOffset.x)
            const newAngle = Math.atan2(newVecY, newVecX)
            const dPhi = newAngle - origAngle
            const cos = Math.cos(dPhi)
            const sin = Math.sin(dPhi)
            for (let i = 0; i < this.points.length; i++) {
              const off = offsets[i]
              const rx = (off.x * cos - off.y * sin) * scale
              const ry = (off.x * sin + off.y * cos) * scale
              this.points[i].dataIndex = centroid.x + rx
              this.points[i].value = centroid.y + ry
              // Timestamps for non-dragged points aren't
              // adjusted — the render path derives x from
              // dataIndex when timestamp isn't authoritative.
              if (i === pointIndex) {
                this.points[i].timestamp = point.timestamp
              }
            }
            this.performEventPressedMove?.({
              currentStep: this.currentStep,
              points: this.points,
              mode: this.mode,
              performPointIndex: pointIndex,
              performPoint: this.points[pointIndex]
            })
            return
          }
        }
      }

      // ── Angle-at-vertex: dragged vertex must sit on the arc
      // where segment (other two vertices) subtends the stored
      // interior angle. Triangle-only. Projects the cursor
      // position onto the arc's circle.
      if (
        mode === 'angleAtVertex' &&
        this.points.length === 3 &&
        Array.isArray((ext as { aspectRatioAngles?: unknown }).aspectRatioAngles)
      ) {
        const angles = (ext as { aspectRatioAngles: number[] }).aspectRatioAngles
        const theta = angles[pointIndex]
        const idxA = (pointIndex + 1) % 3
        const idxB = (pointIndex + 2) % 3
        const A = this.points[idxA]
        const B = this.points[idxB]
        if (
          isNumber(theta) &&
          theta > 0 &&
          theta < Math.PI &&
          isNumber(A.dataIndex) && isNumber(A.value) &&
          isNumber(B.dataIndex) && isNumber(B.value)
        ) {
          // Inscribed-angle theorem: the locus of P where ∠APB = θ
          // is a circular arc. Radius r = |AB| / (2 sinθ). Centre
          // sits on the perpendicular bisector of AB at distance
          // |AB| / (2 tanθ) from AB's midpoint, on the side where
          // the dragged vertex currently is.
          const abx = B.dataIndex - A.dataIndex
          const aby = B.value - A.value
          const abLen = Math.hypot(abx, aby)
          if (abLen > 0) {
            const r = abLen / (2 * Math.sin(theta))
            const d = abLen / (2 * Math.tan(theta))
            const midx = (A.dataIndex + B.dataIndex) / 2
            const midy = (A.value + B.value) / 2
            // Unit perpendicular to AB (rotate by 90°).
            const nx = -aby / abLen
            const ny = abx / abLen
            // Decide which side of AB the dragged vertex is on.
            const cur = this.points[pointIndex]
            let curSide = 1
            if (isNumber(cur.dataIndex) && isNumber(cur.value)) {
              const raw = Math.sign((cur.dataIndex - midx) * nx + (cur.value - midy) * ny)
              curSide = raw === 0 ? 1 : raw
            }
            const cx = midx + curSide * d * nx
            const cy = midy + curSide * d * ny
            // Project the cursor onto the circle centred at (cx, cy) with radius |r|.
            const vx = point.dataIndex - cx
            const vy = point.value - cy
            const vMag = Math.hypot(vx, vy)
            if (vMag > 0) {
              const px = cx + Math.abs(r) * vx / vMag
              const py = cy + Math.abs(r) * vy / vMag
              this.points[pointIndex].timestamp = point.timestamp
              this.points[pointIndex].dataIndex = px
              this.points[pointIndex].value = py
              this.performEventPressedMove?.({
                currentStep: this.currentStep,
                points: this.points,
                mode: this.mode,
                performPointIndex: pointIndex,
                performPoint: this.points[pointIndex]
              })
              return
            }
          }
        }
      }

      // ── Bounding-box (default): existing centroid-anchor
      // math. Only the dragged point moves; other vertices stay.
      let sumX = 0
      let sumY = 0
      let count = 0
      for (let i = 0; i < this.points.length; i++) {
        if (i === pointIndex) continue
        const p = this.points[i]
        if (isNumber(p.dataIndex) && isNumber(p.value)) {
          sumX += p.dataIndex
          sumY += p.value
          count++
        }
      }
      if (count > 0) {
        const anchorX = sumX / count
        const anchorY = sumY / count
        const currentVal = this.points[pointIndex].value
        const heightSign = isNumber(currentVal) && currentVal < anchorY ? -1 : 1
        const newWidth = point.dataIndex - anchorX
        const newHeight = heightSign * Math.abs(newWidth) / ext.aspectRatio
        this.points[pointIndex].timestamp = point.timestamp
        this.points[pointIndex].dataIndex = point.dataIndex
        this.points[pointIndex].value = anchorY + newHeight
        this.performEventPressedMove?.({
          currentStep: this.currentStep,
          points: this.points,
          mode: this.mode,
          performPointIndex: pointIndex,
          performPoint: this.points[pointIndex]
        })
        return
      }
    }

    if (!lockTime) {
      this.points[pointIndex].timestamp = point.timestamp
      // `dataIndex` has to travel with the timestamp. It is the field the
      // whole-overlay drag translates from (`eventPressedOtherMove`), and it
      // is only re-derived from the timestamp when absent — so leaving the old
      // one behind means the next body drag moves this anchor from where it
      // used to be rather than from where the user just put it, and the
      // drawing changes shape mid-drag.
      if (isNumber(point.dataIndex)) {
        this.points[pointIndex].dataIndex = point.dataIndex
      }
    }
    if (!lockPrice && isNumber(point.value)) {
      this.points[pointIndex].value = point.value
    }
    logDrag('point-move', {
      pointIndex,
      to: { dataIndex: point.dataIndex, timestamp: point.timestamp, value: point.value },
      points: clone(this.points)
    })
    this.performEventPressedMove?.({
      currentStep: this.currentStep,
      points: this.points,
      mode: this.mode,
      performPointIndex: pointIndex,
      performPoint: this.points[pointIndex]
    })
  }

  /** The points as they were when the current press began. */
  getPressedPoints (): Array<Partial<Point>> {
    return this._prevPressedPoints
  }

  startPressedMove (point: Partial<Point>, chartStore: ChartStore): void {
    // Re-derive dataIndex from timestamp before snapshotting, mirroring the
    // render path — a history load can shift bar indexes without touching
    // timestamps, leaving a stored dataIndex stale. Exact (fractional) like
    // the render path, so a drag on a higher timeframe moves a point by whole
    // bars without first snapping it to the nearest one.
    this.points.forEach(p => {
      if (isNumber(p.timestamp)) {
        p.dataIndex = chartStore.timestampToFloatIndex(p.timestamp)
      }
    })
    this._prevPressedPoint = { ...point }
    this._prevPressedPoints = clone(this.points)
    logDrag('press-start', {
      id: this.id,
      name: this.name,
      grabbedAt: { ...point },
      points: clone(this.points)
    })
  }

  /** `keep` holds one axis still: a Shift drag moves the drawing in time or in price only. */
  eventPressedOtherMove (point: Partial<Point>, chartStore: ChartStore, keep?: 'price' | 'time'): void {
    if (this._prevPressedPoint !== null) {
      // ALTD-1915.12 — whole-overlay drag respects the same
      // Coordinates-tab flags as per-point drag. Zero out the
      // deltas the flag suppresses so each mapped point keeps
      // its previous coordinate on the locked axis.
      const ext = this.extendData as { lockPrice?: boolean; lockTime?: boolean } | null | undefined
      const lockPrice = ext?.lockPrice === true || keep === 'price'
      const lockTime = ext?.lockTime === true || keep === 'time'
      let difDataIndex: Nullable<number> = null
      if (!lockTime && isNumber(point.dataIndex) && isNumber(this._prevPressedPoint.dataIndex)) {
        difDataIndex = point.dataIndex - this._prevPressedPoint.dataIndex
      }
      let difValue: Nullable<number> = null
      if (!lockPrice && isNumber(point.value) && isNumber(this._prevPressedPoint.value)) {
        difValue = point.value - this._prevPressedPoint.value
      }
      this.points = this._prevPressedPoints.map(p => {
        const newPoint = { ...p }
        if (isNumber(difDataIndex) && isNumber(p.dataIndex)) {
          newPoint.dataIndex = p.dataIndex + difDataIndex
          // Float-aware helper — `dataIndexToTimestamp` returns null for
          // fractional indexes within range.
          newPoint.timestamp = chartStore.floatIndexToTimestamp(newPoint.dataIndex) ?? undefined
        }
        if (isNumber(difValue) && isNumber(p.value)) {
          newPoint.value = p.value + difValue
        }
        return newPoint
      })
      logDrag('translate', {
        id: this.id,
        difDataIndex,
        difValue,
        from: clone(this._prevPressedPoints),
        to: clone(this.points)
      })
    }
  }

  static extend<E = unknown> (template: OverlayTemplate<E>): OverlayInnerConstructor<E> {
    class Custom extends OverlayImp<E> {
      constructor () {
        super(template)
      }
    }
    return Custom
  }
}
