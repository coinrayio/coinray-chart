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
 * Emoji Marker Overlay — drops a single emoji / sticker / icon at
 * the clicked position. Used by the drawing-bar's emoji group.
 *
 * extendData: `{ text: <pickerValue> }` or the value directly. The
 * value can be a unicode emoji or an `'svg:<d>'` icon string. The
 * shared `glyphFigure` helper picks the right figure type (text
 * vs path) from the prefix — same convention Signpost uses, so
 * any picker value renders identically on both overlays.
 */

import { clone, merge } from '../../common/utils/typeChecks'
import { glyphFigure } from './emojiGlyph'
import type { ProOverlayTemplate } from './types'
import type ChartImp from '../../Chart'
import type Coordinate from '../../common/Coordinate'
import type { Overlay, OverlayFigure } from '../../component/Overlay'
import type DeepPartial from '../../common/DeepPartial'

interface EmojiMarkerProperties {
  /** Picker value — unicode emoji or `'svg:<d>'` icon string. */
  text?: string
  /**
   * Render size in pixels — font size for text, edge length for
   * an icon's bounding box.
   *
   * Named to match the standard `OverlayProperties.textFontSize`
   * field. That alignment lets the default settings modal's Text-
   * Font-Size editor write here through setProperties without any
   * per-overlay schema; no rename / bridge needed.
   */
  textFontSize?: number
  /**
   * Render colour — text fill for unicode emoji, stroke colour
   * for the icon-mode path figure. Same `OverlayProperties.textColor`
   * standard naming as above.
   */
  textColor?: string
  /**
   * Clockwise rotation in radians about the marker's point. Absent = upright,
   * today's behaviour. TV's Icon/Emoji `angle` (minus its pi/2 baseline).
   */
  angle?: number
  /** Draw an `svg:` icon filled (font glyphs) instead of stroked (line icons). */
  iconFill?: boolean
}

const defaultStyle: Required<Omit<EmojiMarkerProperties, 'angle' | 'iconFill'>> = {
  text: '⭐',
  // TV's default `size` for an icon or emoji.
  textFontSize: 40,
  // Medium grey — matches Signpost's default line colour and
  // reads on both dark and light themes. `#000000` (the previous
  // default) was invisible on the dark theme and the user couldn't
  // change it because the property name didn't match the schema's
  // field name.
  textColor: '#2962ff'
}

const MIN_SIZE = 10
/** Space between the glyph and its selection box. */
const BOX_PADDING = 4
/** Half the box at the smallest sizes, so the corner handles stay apart. */
const MIN_BOX_HALF = 14
const ROTATE_SNAP = Math.PI / 12
/** The invisible zones just outside the corners that turn the glyph: how far out they sit, and their radius. */
const ROTATE_ZONE_OFFSET = 14
const ROTATE_ZONE_RADIUS = 12
/** A finger takes the nearest handle, so the zones move out to leave the corners room. */
const ROTATE_ZONE_TOUCH_OFFSET = 30

/** The selection box's corners, clockwise from top left, turned with the glyph about its point; `outset` px further out along the diagonal. */
const boxCorners = (center: Coordinate, size: number, angle: number, outset = 0): Coordinate[] => {
  const half = Math.max(size / 2 + BOX_PADDING, MIN_BOX_HALF) + outset / Math.SQRT2
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [[-half, -half], [half, -half], [half, half], [-half, half]]
    .map(([x, y]) => ({ x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos }))
}

const angleFrom = (center: Coordinate, to: Coordinate): number => Math.atan2(to.y - center.y, to.x - center.x)

/** A curved double arrow around the glyph's centre, seen from `corner`. No browser has one built in. */
const rotateCursor = (center: Coordinate, corner: Coordinate): string => {
  const degrees = Math.round(angleFrom(center, corner) * 12 / Math.PI) * 15
  const path = '<path d="M8 5A10 10 0 0 1 8 19M12 5H8V9M12 19H8V15"/>'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(${degrees} 12 12)"><g stroke="white" stroke-width="3.5">${path}</g><g stroke="black" stroke-width="1.5">${path}</g></g></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, grab`
}

/** The resize arrow pointing from the centre through a corner, whichever way the box is turned. */
const resizeCursor = (center: Coordinate, corner: Coordinate): string => {
  const eighth = Math.round(angleFrom(center, corner) / (Math.PI / 4))
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][(eighth + 4) % 4]
}

const emojiMarker = (): ProOverlayTemplate => {
  // Properties are keyed by overlay id — the factory closure used
  // to hold ONE shared object, which meant changing the font size
  // or text colour on one marker overwrote every other marker on
  // the chart. Each instance gets its own slot now.
  const propertiesById = new Map<string, DeepPartial<EmojiMarkerProperties>>()

  const getProps = (id: string): DeepPartial<EmojiMarkerProperties> => {
    let props = propertiesById.get(id)
    if (props === undefined) {
      props = {}
      propertiesById.set(id, props)
    }
    return props
  }

  // Each render resolves properties for THIS overlay's id —
  // extendData wins over stored properties wins over defaults.
  const resolve = (overlay: Overlay): EmojiMarkerProperties & typeof defaultStyle => {
    const ext: DeepPartial<EmojiMarkerProperties> | null =
      (overlay.extendData != null && typeof overlay.extendData === 'object')
        ? overlay.extendData as DeepPartial<EmojiMarkerProperties>
        : typeof overlay.extendData === 'string'
          ? { text: overlay.extendData }
          : null
    const props = getProps(overlay.id)
    return {
      text: ext?.text ?? props.text ?? defaultStyle.text,
      textFontSize: ext?.textFontSize ?? props.textFontSize ?? defaultStyle.textFontSize,
      textColor: ext?.textColor ?? props.textColor ?? defaultStyle.textColor,
      angle: ext?.angle ?? props.angle,
      iconFill: ext?.iconFill ?? props.iconFill
    }
  }

  const cornersOf = (overlay: Overlay, center: Coordinate, outset?: number): Coordinate[] => {
    const { textFontSize, angle } = resolve(overlay)
    return boxCorners(center, textFontSize, angle ?? 0, outset)
  }

  // The turn in progress: a glyph turns as far as the pointer went around it
  // since the press, so it doesn't jump to the pointer when grabbed.
  let turn: { press: Coordinate, angle: number } | null = null

  return {
    name: 'emojiMarker',
    totalStep: 2,
    // No handle on the point itself (it sits under the glyph), only the box's.
    needDefaultPointFigure: [],
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,

    createPointFigures: ({ chart, coordinates, overlay }) => {
      if (coordinates.length === 0) return []
      const { text, textFontSize, textColor, angle, iconFill } = resolve(overlay)
      const figures: OverlayFigure[] = [
        glyphFigure({
          key: 'emoji',
          x: coordinates[0].x,
          y: coordinates[0].y,
          value: text,
          size: textFontSize,
          color: textColor,
          angle,
          ...(iconFill === true ? { iconStyle: 'fill' as const } : {})
        })
      ]

      // The box its handles sit on, shown whenever they are.
      const store = (chart as ChartImp).getChartStore()
      const hover = store.getHoverOverlayInfo()
      const click = store.getClickOverlayInfo()
      if (
        (hover.overlay?.id === overlay.id && hover.figureType !== 'none') ||
        (click.overlay?.id === overlay.id && click.figureType !== 'none') ||
        store.isOverlaySelected(overlay.id)
      ) {
        figures.push({
          type: 'polygon',
          attrs: { coordinates: cornersOf(overlay, coordinates[0]) },
          styles: { style: 'stroke', borderColor: store.getStyles().overlay.point.borderColor, borderSize: 1 },
          ignoreEvent: true
        })
      }
      return figures
    },

    // The four rotate zones, then the four corners, which win where they overlap.
    createExtraHandles: ({ overlay, coordinates, isTouch }) => coordinates.length === 0
      ? []
      : [
          ...cornersOf(overlay, coordinates[0], isTouch === true ? ROTATE_ZONE_TOUCH_OFFSET : ROTATE_ZONE_OFFSET)
            .map(c => ({ ...c, zoneRadius: ROTATE_ZONE_RADIUS, hideWhileDragged: true })),
          ...cornersOf(overlay, coordinates[0])
        ],

    // `index` counts the marker's one point first.
    handleCursor: ({ overlay, coordinates, index }) => {
      if (index === 0 || coordinates.length === 0) return undefined
      const corner = cornersOf(overlay, coordinates[0])[(index - 1) % 4]
      return index <= 4 ? rotateCursor(coordinates[0], corner) : resizeCursor(coordinates[0], corner)
    },

    // As on TV the point stays put: a corner sizes the glyph by its distance
    // from the centre, the zone just outside it turns the glyph.
    moveExtraHandle: ({ overlay, index, coordinate, coordinates, shiftKey, pressCoordinate }) => {
      const current = resolve(overlay)
      const ext = typeof overlay.extendData === 'object' ? overlay.extendData as EmojiMarkerProperties | null : null
      if (index < 4) {
        const press = pressCoordinate ?? coordinate
        if (turn?.press !== press) turn = { press, angle: current.angle ?? 0 }
        const turned = turn.angle + angleFrom(coordinates[0], coordinate) - angleFrom(coordinates[0], press)
        const angle = shiftKey === true ? Math.round(turned / ROTATE_SNAP) * ROTATE_SNAP : turned
        // A new object: the old one can be shared with the saved state.
        overlay.extendData = { text: current.text, ...ext, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) }
        return
      }
      const half = Math.hypot(coordinate.x - coordinates[0].x, coordinate.y - coordinates[0].y) / Math.SQRT2
      const textFontSize = Math.max(MIN_SIZE, Math.round((half - BOX_PADDING) * 2))
      if (ext?.textFontSize !== undefined) {
        overlay.extendData = { ...ext, textFontSize }
      } else {
        // Where the size control reads and writes it.
        propertiesById.set(overlay.id, { ...getProps(overlay.id), textFontSize })
      }
    },

    onSelected: ({ overlay }) => {
      overlay.mode = 'normal'
      return false
    },

    onRightClick: (event) => {
      ;(event as unknown as { preventDefault?: () => void }).preventDefault?.()
      return false
    },

    onRemoved: ({ overlay }) => {
      // Free the per-instance slot when the overlay is deleted so
      // the map doesn't grow forever over a long session.
      propertiesById.delete(overlay.id)
      return false
    },

    setProperties: (_properties: DeepPartial<EmojiMarkerProperties>, id: string) => {
      const current = getProps(id)
      const next = clone(current) as Record<string, unknown>
      merge(next, _properties)
      propertiesById.set(id, next as DeepPartial<EmojiMarkerProperties>)
    },

    getProperties: (id: string): DeepPartial<EmojiMarkerProperties> => getProps(id)
  }
}

export default emojiMarker
