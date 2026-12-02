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

import type Nullable from './Nullable'
import type { KLineData, NeighborData } from './Data'
import { hexToRgb } from './utils/color'

export interface Margin {
  marginLeft: number
  marginTop: number
  marginRight: number
  marginBottom: number
}

export interface Padding {
  paddingLeft: number
  paddingTop: number
  paddingRight: number
  paddingBottom: number
}

export interface Offset {
  offsetLeft: number
  offsetTop: number
  offsetRight: number
  offsetBottom: number
}

/**
 * line type
 */
export type LineType = 'dashed' | 'solid'

export interface LineStyle {
  style: LineType
  size: number
  color: string
  dashedValue: number[]
}

export interface SmoothLineStyle extends LineStyle {
  smooth: boolean | number
}

export interface StateLineStyle extends LineStyle {
  show: boolean
}

export type PathType = 'stroke' | 'fill'

export interface PathStyle {
  style: PathType
  color: string
  lineWidth: number
  /**
   * Canvas fill rule applied when `style === 'fill'`. Defaults to
   * `'nonzero'` to preserve the prior single-subpath path behaviour.
   * Pass `'evenodd'` for compound paths whose overlapping sub-paths
   * should toggle filled / unfilled (matches SVG's `fill-rule:
   * evenodd` — same trick that gives a map-pin its donut hole).
   */
  fillRule: CanvasFillRule
}

export type PolygonType = PathType | 'stroke_fill'

export interface PolygonStyle {
  style: PolygonType
  color: string | CanvasGradient
  borderColor: string
  borderSize: number
  borderStyle: LineType
  borderDashedValue: number[]
}

export interface RectStyle extends PolygonStyle {
  borderRadius: number | number[]
}

export interface TextStyle extends Padding {
  style: PolygonType
  color: string
  size: number
  family: string
  weight: number | string
  /**
   * Optional CSS font-style — typically `'italic'` to render in
   * italic, or `'normal'` (default). Passes through to canvas's
   * `ctx.font` via `createFont` and to the inline editor's
   * `font-style` CSS so the textarea matches the rendered text.
   */
  fontStyle?: string
  /**
   * Optional unitless line-height multiplier. Vertical step between
   * lines becomes `size * lineHeight`. Default is 1 (lines stacked
   * at fontSize, matching the previous behaviour). Table cells
   * lift this to ~1.4 so multi-line text has visible breathing
   * room and stays aligned with the textarea's CSS line-height
   * during edit.
   */
  lineHeight?: number
  borderStyle: LineType
  borderDashedValue: number[]
  borderSize: number
  borderColor: string
  borderRadius: number | number[]
  backgroundColor: string | CanvasGradient
}

export interface StateTextStyle extends TextStyle {
  show: boolean
}

export type LastValueMarkTextStyle = Omit<StateTextStyle, 'backgroundColor'>

export type TooltipShowRule = 'always' | 'follow_cross' | 'none'

export type TooltipShowType = 'standard' | 'rect'

export interface ChangeColor {
  upColor: string
  downColor: string
  noChangeColor: string
}

export interface GradientColor {
  offset: number
  color: string
}

export type FeatureType = 'path' | 'icon_font'

export interface FeaturePathStyle extends Omit<PathStyle, 'color'> {
  path: string
}

export interface FeatureIconFontStyle {
  family: string
  code: string
}

export interface FeatureStyle extends Padding, Margin {
  id: string
  backgroundColor: string
  activeBackgroundColor: string
  size: number
  color: string
  activeColor: string
  borderRadius: number | number[]
  type: FeatureType
  content: FeaturePathStyle | FeatureIconFontStyle
}

export interface GridStyle {
  show: boolean
  horizontal: StateLineStyle
  vertical: StateLineStyle
}

export type TooltipTextStyle = Pick<TextStyle, 'color' | 'size' | 'family' | 'weight'> & Margin

export type TooltipTitleStyle = TooltipTextStyle & { show: boolean }

export type TooltipLegendStyle = TooltipTextStyle & { defaultValue: string }

export interface TooltipLegendChild {
  text: string
  color: string
}

export interface TooltipLegend {
  title: string | TooltipLegendChild
  value: string | TooltipLegendChild
}

export type TooltipFeaturePosition = 'left' | 'middle' | 'right'

export interface TooltipFeatureStyle extends FeatureStyle {
  position: TooltipFeaturePosition
}

export interface TooltipStyle extends Offset {
  showRule: TooltipShowRule
  showType: TooltipShowType
  features: TooltipFeatureStyle[]
}

export interface CandleAreaPointStyle {
  show: boolean
  color: string
  radius: number
  rippleColor: string
  rippleRadius: number
  animation: boolean
  animationDuration: number
}

export interface CandleAreaStyle {
  lineSize: number
  lineColor: string
  value: string
  smooth: boolean
  backgroundColor: string | GradientColor[]
  point: CandleAreaPointStyle
}

/** Shared by `line`, `line_markers` and `step_line`. */
export interface CandleLineStyle {
  color: string
  size: number
  /** Radius of the close dot drawn by `line_markers`. */
  markerRadius: number
}

export interface CandleBaselineStyle {
  /** Base level as a percentage (0-100) of the visible price range. */
  level: number
  lineSize: number
  topLineColor: string
  bottomLineColor: string
  topFillColor: string
  bottomFillColor: string
}

export interface CandleHlcAreaStyle {
  lineSize: number
  highLineColor: string
  lowLineColor: string
  closeLineColor: string
  /** Fill between high and close. */
  upFillColor: string
  /** Fill between close and low. */
  downFillColor: string
}

export interface CandleHighLowPriceMarkStyle {
  show: boolean
  color: string
  textOffset: number
  textSize: number
  textFamily: string
  textWeight: string
}

export type CandleLastPriceMarkLineStyle = Omit<StateLineStyle, 'color'>

export type CandleLastPriceMarkExtendTextPosition = 'above_price' | 'below_price'

/**
 * A text row stacked above or below the last-price label. The engine draws
 * it whenever the price axis repaints and never on a timer of its own: a row
 * whose text changes with the clock (the bar countdown) needs its host to
 * repaint the axis on that clock.
 */
export type CandleLastPriceMarkExtendTextStyle = LastValueMarkTextStyle & {
  position: CandleLastPriceMarkExtendTextPosition
  /**
   * @deprecated Ignored. It used to start a repaint timer from `setStyles`,
   * which any later style write could clear, leaving the row drawn but frozen.
   * Saved styles still carry it, so it stays accepted.
   */
  updateInterval?: number
}
/** A tag drawn on the main widget flush against the axis edge, level with its value label. */
export type NameLabelStyle = LastValueMarkTextStyle

export interface CandleLastPriceMarkStyle extends ChangeColor {
  show: boolean
  compareRule: CandleColorCompareRule
  line: CandleLastPriceMarkLineStyle
  text: LastValueMarkTextStyle
  /**
   * The price label's own background colours, by direction. Empty, the label
   * takes the line's (`upColor` / `downColor` / `noChangeColor`). The rows
   * under it (the countdown) take the same background.
   */
  labelUpColor: string
  labelDownColor: string
  labelNoChangeColor: string
  /** Symbol ticker at the last close. */
  nameLabel: NameLabelStyle
  extendTexts: CandleLastPriceMarkExtendTextStyle[]
}

/**
 * High and low of the visible range as price-axis labels and lines. `show` is
 * the master switch; `text.show` and `line.show` pick the parts.
 */
export interface CandleHighLowAxisStyle {
  show: boolean
  text: LastValueMarkTextStyle
  line: Omit<StateLineStyle, 'color'>
  /** Label background and line colour. */
  color: string
}

export interface CandlePriceMarkStyle {
  show: boolean
  high: CandleHighLowPriceMarkStyle
  low: CandleHighLowPriceMarkStyle
  highLowAxis: CandleHighLowAxisStyle
  last: CandleLastPriceMarkStyle
}

export type CandleTooltipRectPosition = 'fixed' | 'pointer'

export interface CandleTooltipRectStyle extends Omit<RectStyle, 'style' | 'borderDashedValue' | 'borderStyle'>, Padding, Offset {
  position: CandleTooltipRectPosition
}

export type CandleTooltipLegendsCustomCallback = (data: NeighborData<Nullable<KLineData>>, styles: CandleStyle) => TooltipLegend[]

export interface CandleTooltipStyle extends TooltipStyle {
  title: TooltipTitleStyle & { template: string }
  legend: TooltipLegendStyle & { template: CandleTooltipLegendsCustomCallback | TooltipLegend[] }
  rect: CandleTooltipRectStyle
}

export type CandleType =
  'candle_solid' | 'candle_stroke' | 'candle_up_stroke' | 'candle_down_stroke' | 'ohlc' | 'area' | 'heikin_ashi' |
  'line' | 'line_markers' | 'step_line' | 'hlc_area' | 'baseline' | 'column' | 'high_low' | 'footprint'

/** Types drawn as one continuous series by CandleLineView, rather than per-bar shapes. */
export type CandleLineSeriesType = 'line' | 'line_markers' | 'step_line' | 'hlc_area' | 'baseline'

export function isLineSeriesType (type: CandleType): type is CandleLineSeriesType {
  return type === 'line' || type === 'line_markers' || type === 'step_line' || type === 'hlc_area' || type === 'baseline'
}

/** Whether the series draws highs and lows, so a high/low mark would point at something. */
export function candleTypeUsesHighLow (type: CandleType): boolean {
  return type === 'hlc_area' || type === 'high_low' || !(type === 'area' || type === 'column' || isLineSeriesType(type))
}

export type CandleColorCompareRule = 'current_open' | 'previous_close'

export interface CandleBarColor extends ChangeColor {
  compareRule: CandleColorCompareRule
  upBorderColor: string
  downBorderColor: string
  noChangeBorderColor: string
  upWickColor: string
  downWickColor: string
  noChangeWickColor: string
}

/**
 * The volume footprint (`candle.type: 'footprint'`). Per bar: a thin OHLC body on
 * the left, then the bar's per-price volume drawn as `variant` says. Bars
 * without footprint data, and every bar while bars are narrower than
 * `minBarWidth`, are drawn as solid candles instead.
 */
export interface CandleFootprintStyle {
  /**
   * - `adaptive`: bid and ask columns with numbers where they fit, one
   *   delta-coloured column once bars get narrow.
   * - `delta`: one column per bar, ask minus bid per row.
   * - `profile`: total volume per row as a bar, split bid then ask.
   * - `histogram`: a delta histogram beside a total-volume histogram, with
   *   the POC and the 70% value area. Never shows numbers.
   */
  variant: CandleFootprintVariant
  /** Cell fill for sell-aggressor volume; its opacity scales with the cell's share of the largest visible cell. */
  bidColor: string
  /** Cell fill for buy-aggressor volume. */
  askColor: string
  /** Ask at P against bid at P - row (and the mirror) at or above this ratio is an imbalance. */
  imbalanceRatio: number
  imbalanceBidColor: string
  imbalanceAskColor: string
  /** Outline of the point-of-control row. */
  pocColor: string
  /** `histogram`: total volume per row. */
  volumeColor: string
  /** `histogram`: the POC bar and the value area lines. */
  valueAreaColor: string
  showNumbers: boolean
  textColor: string
  textSize: number
  textFamily: string
  /** Below this bar width (px) the whole chart falls back to candles. */
  minBarWidth: number
  /** Price step per row, `0` for auto. Not read by the engine: the host's
   *  footprint data source buckets at it. Lives here so it persists with the
   *  rest of the chart type's settings. */
  rowSize: number
  /** Bar width (px) the host zooms to when the footprint is selected. Not
   *  read by the engine; lives here to persist with the chart type. */
  barWidth: number
}

export type CandleFootprintVariant = 'adaptive' | 'delta' | 'profile' | 'histogram'

export interface CandleStyle {
  type: CandleType
  bar: CandleBarColor
  area: CandleAreaStyle
  line: CandleLineStyle
  baseline: CandleBaselineStyle
  hlcArea: CandleHlcAreaStyle
  footprint: CandleFootprintStyle
  priceMark: CandlePriceMarkStyle
  tooltip: CandleTooltipStyle
}

export type IndicatorPolygonStyle = Omit<PolygonStyle, 'color' | 'borderColor'> & ChangeColor

export interface IndicatorLastValueMarkStyle {
  show: boolean
  text: LastValueMarkTextStyle
  /** Indicator short name at its first figure's last value. */
  nameLabel: NameLabelStyle
}

export interface IndicatorTooltipStyle extends TooltipStyle {
  title: TooltipTitleStyle & { showName: boolean; showParams: boolean }
  legend: TooltipLegendStyle
}

export interface IndicatorStyle {
  ohlc: Pick<CandleBarColor, 'compareRule' | 'upColor' | 'downColor' | 'noChangeColor'>
  bars: IndicatorPolygonStyle[]
  lines: SmoothLineStyle[]
  circles: IndicatorPolygonStyle[]
  lastValueMark: IndicatorLastValueMarkStyle
  tooltip: IndicatorTooltipStyle
  [key: string]: unknown
}

export type AxisLineStyle = Omit<StateLineStyle, 'style' | 'dashedValue'>

export interface AxisTickLineStyle extends AxisLineStyle {
  length: number
}

export interface AxisTickTextStyle extends Pick<StateTextStyle, 'show' | 'color' | 'weight' | 'family' | 'size'> {
  marginStart: number
  marginEnd: number
}

export interface AxisStyle {
  show: boolean
  size: number | 'auto'
  axisLine: AxisLineStyle
  tickLine: AxisTickLineStyle
  tickText: AxisTickTextStyle
}

export interface CrosshairDirectionStyle {
  show: boolean
  line: StateLineStyle
  text: StateTextStyle
}

export interface CrosshairStyle {
  show: boolean
  horizontal: CrosshairDirectionStyle & { features: TooltipFeatureStyle[] }
  vertical: CrosshairDirectionStyle
}

export type OverlayPointMode = 'solid' | 'stroke'

export interface OverlayPointStyle {
  mode: OverlayPointMode
  color: string
  borderColor: string
  borderSize: number
  radius: number
  activeColor: string
  activeBorderColor: string
  activeBorderSize: number
  activeRadius: number
}

export interface OverlayStyle {
  point: OverlayPointStyle
  line: SmoothLineStyle
  rect: RectStyle
  polygon: PolygonStyle
  circle: PolygonStyle
  arc: LineStyle
  text: TextStyle
  [key: string]: unknown
}

export interface SeparatorStyle {
  size: number
  color: string
  fill: boolean
  activeBackgroundColor: string
}

export interface Styles {
  grid: GridStyle
  candle: CandleStyle
  indicator: IndicatorStyle
  xAxis: AxisStyle
  yAxis: AxisStyle
  separator: SeparatorStyle
  crosshair: CrosshairStyle
  overlay: OverlayStyle
}

const Color = {
  RED: '#F92855',
  GREEN: '#2DC08E',
  WHITE: '#FFFFFF',
  GREY: '#76808F',
  BLUE: '#1677FF'
}

function getDefaultGridStyle (): GridStyle {
  return {
    show: true,
    horizontal: {
      show: true,
      size: 1,
      color: '#EDEDED',
      style: 'dashed',
      dashedValue: [2, 2]
    },
    vertical: {
      show: true,
      size: 1,
      color: '#EDEDED',
      style: 'dashed',
      dashedValue: [2, 2]
    }
  }
}

/**
 * Get default candle style
 * @type {{area: {backgroundColor: [{offset: number, color: string}, {offset: number, color: string}], lineColor: string, lineSize: number, value: string}, bar: {noChangeColor: string, upColor: string, downColor: string}, tooltip: {rect: {offsetTop: number, fillColor: string, borderColor: string, paddingBottom: number, borderRadius: number, paddingRight: number, borderSize: number, offsetLeft: number, paddingTop: number, paddingLeft: number, offsetRight: number}, showRule: string, values: null, showType: string, text: {marginRight: number, size: number, color: string, weight: string, marginBottom: number, family: string, marginTop: number, marginLeft: number}, labels: string[]}, type: string, priceMark: {high: {textMargin: number, textSize: number, color: string, textFamily: string, show: boolean, textWeight: string}, last: {noChangeColor: string, upColor: string, line: {dashValue: number[], size: number, show: boolean, style: string}, show: boolean, text: {paddingBottom: number, size: number, color: string, paddingRight: number, show: boolean, weight: string, paddingTop: number, family: string, paddingLeft: number}, downColor: string}, low: {textMargin: number, textSize: number, color: string, textFamily: string, show: boolean, textWeight: string}, show: boolean}}}
 */
function getDefaultCandleStyle (): CandleStyle {
  const highLow = {
    show: true,
    color: Color.GREY,
    textOffset: 5,
    textSize: 10,
    textFamily: 'Helvetica Neue',
    textWeight: 'normal'
  }
  const labelText = {
    show: true,
    style: 'fill' as const,
    size: 12,
    paddingLeft: 4,
    paddingTop: 4,
    paddingRight: 4,
    paddingBottom: 4,
    borderColor: 'transparent',
    borderStyle: 'solid' as const,
    borderSize: 0,
    borderDashedValue: [2, 2],
    color: Color.WHITE,
    family: 'Helvetica Neue',
    weight: 'normal',
    borderRadius: 2
  }
  return {
    type: 'candle_solid',
    bar: {
      compareRule: 'current_open',
      upColor: Color.GREEN,
      downColor: Color.RED,
      noChangeColor: Color.GREY,
      upBorderColor: Color.GREEN,
      downBorderColor: Color.RED,
      noChangeBorderColor: Color.GREY,
      upWickColor: Color.GREEN,
      downWickColor: Color.RED,
      noChangeWickColor: Color.GREY
    },
    area: {
      lineSize: 2,
      lineColor: Color.BLUE,
      smooth: false,
      value: 'close',
      backgroundColor: [{
        offset: 0,
        color: hexToRgb(Color.BLUE, 0.01)
      }, {
        offset: 1,
        color: hexToRgb(Color.BLUE, 0.2)
      }],
      point: {
        show: true,
        color: Color.BLUE,
        radius: 4,
        rippleColor: hexToRgb(Color.BLUE, 0.3),
        rippleRadius: 8,
        animation: true,
        animationDuration: 1000
      }
    },
    line: {
      color: Color.BLUE,
      size: 2,
      markerRadius: 3
    },
    baseline: {
      level: 50,
      lineSize: 2,
      topLineColor: Color.GREEN,
      bottomLineColor: Color.RED,
      topFillColor: hexToRgb(Color.GREEN, 0.2),
      bottomFillColor: hexToRgb(Color.RED, 0.2)
    },
    hlcArea: {
      lineSize: 1,
      highLineColor: Color.GREEN,
      lowLineColor: Color.RED,
      closeLineColor: Color.BLUE,
      upFillColor: hexToRgb(Color.GREEN, 0.2),
      downFillColor: hexToRgb(Color.RED, 0.2)
    },
    footprint: {
      variant: 'adaptive',
      bidColor: Color.RED,
      askColor: Color.GREEN,
      imbalanceRatio: 3,
      imbalanceBidColor: Color.RED,
      imbalanceAskColor: Color.GREEN,
      pocColor: '#FDC700',
      volumeColor: '#4A7FC1',
      valueAreaColor: '#BDBDBD',
      showNumbers: true,
      textColor: Color.WHITE,
      textSize: 10,
      textFamily: 'Helvetica Neue',
      minBarWidth: 4,
      rowSize: 0,
      barWidth: 40
    },
    priceMark: {
      show: true,
      high: { ...highLow },
      low: { ...highLow },
      highLowAxis: {
        show: false,
        text: { ...labelText, borderDashedValue: [2, 2] },
        line: {
          show: true,
          style: 'dashed',
          dashedValue: [4, 4],
          size: 1
        },
        color: Color.GREY
      },
      last: {
        show: true,
        compareRule: 'current_open',
        upColor: Color.GREEN,
        downColor: Color.RED,
        noChangeColor: Color.GREY,
        labelUpColor: '',
        labelDownColor: '',
        labelNoChangeColor: '',
        line: {
          show: true,
          style: 'dashed',
          dashedValue: [4, 4],
          size: 1
        },
        text: {
          show: true,
          style: 'fill',
          size: 12,
          paddingLeft: 4,
          paddingTop: 4,
          paddingRight: 4,
          paddingBottom: 4,
          borderColor: 'transparent',
          borderStyle: 'solid',
          borderSize: 0,
          borderDashedValue: [2, 2],
          color: Color.WHITE,
          family: 'Helvetica Neue',
          weight: 'normal',
          borderRadius: 2
        },
        nameLabel: { ...labelText, show: false, borderDashedValue: [2, 2] },
        extendTexts: []
      }
    },
    tooltip: {
      offsetLeft: 4,
      offsetTop: 6,
      offsetRight: 4,
      offsetBottom: 6,
      showRule: 'always',
      showType: 'standard',
      rect: {
        position: 'fixed',
        paddingLeft: 4,
        paddingRight: 4,
        paddingTop: 4,
        paddingBottom: 4,
        offsetLeft: 4,
        offsetTop: 4,
        offsetRight: 4,
        offsetBottom: 4,
        borderRadius: 4,
        borderSize: 1,
        borderColor: '#F2F3F5',
        color: '#FEFEFE'
      },
      title: {
        show: true,
        size: 14,
        family: 'Helvetica Neue',
        weight: 'normal',
        color: Color.GREY,
        marginLeft: 8,
        marginTop: 4,
        marginRight: 8,
        marginBottom: 4,
        template: '{shortName||ticker} · {period}'
      },
      legend: {
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        color: Color.GREY,
        marginLeft: 8,
        marginTop: 4,
        marginRight: 8,
        marginBottom: 4,
        defaultValue: 'n/a',
        template: [
          { title: 'time', value: '{time}' },
          { title: 'open', value: '{open}' },
          { title: 'high', value: '{high}' },
          { title: 'low', value: '{low}' },
          { title: 'close', value: '{close}' },
          { title: 'volume', value: '{volume}' }
        ]
      },
      features: []
    }
  }
}

/**
 * Get default indicator style
 */
function getDefaultIndicatorStyle (): IndicatorStyle {
  const alphaGreen = hexToRgb(Color.GREEN, 0.7)
  const alphaRed = hexToRgb(Color.RED, 0.7)
  return {
    ohlc: {
      compareRule: 'current_open',
      upColor: alphaGreen,
      downColor: alphaRed,
      noChangeColor: Color.GREY
    },
    bars: [{
      style: 'fill',
      borderStyle: 'solid',
      borderSize: 1,
      borderDashedValue: [2, 2],
      upColor: alphaGreen,
      downColor: alphaRed,
      noChangeColor: Color.GREY
    }],
    lines: ['#FF9600', '#935EBD', Color.BLUE, '#E11D74', '#01C5C4'].map(color => ({
      style: 'solid',
      smooth: false,
      size: 1,
      dashedValue: [2, 2],
      color
    })),
    circles: [{
      style: 'fill',
      borderStyle: 'solid',
      borderSize: 1,
      borderDashedValue: [2, 2],
      upColor: alphaGreen,
      downColor: alphaRed,
      noChangeColor: Color.GREY
    }],
    lastValueMark: {
      show: false,
      text: {
        show: false,
        style: 'fill',
        color: Color.WHITE,
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        borderStyle: 'solid',
        borderColor: 'transparent',
        borderSize: 0,
        borderDashedValue: [2, 2],
        paddingLeft: 4,
        paddingTop: 4,
        paddingRight: 4,
        paddingBottom: 4,
        borderRadius: 2
      },
      nameLabel: {
        show: false,
        style: 'fill',
        color: Color.WHITE,
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        borderStyle: 'solid',
        borderColor: 'transparent',
        borderSize: 0,
        borderDashedValue: [2, 2],
        paddingLeft: 4,
        paddingTop: 4,
        paddingRight: 4,
        paddingBottom: 4,
        borderRadius: 2
      }
    },
    tooltip: {
      offsetLeft: 4,
      offsetTop: 6,
      offsetRight: 4,
      offsetBottom: 6,
      showRule: 'always',
      showType: 'standard',
      title: {
        show: true,
        showName: true,
        showParams: true,
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        color: Color.GREY,
        marginLeft: 8,
        marginTop: 4,
        marginRight: 8,
        marginBottom: 4
      },
      legend: {
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        color: Color.GREY,
        marginLeft: 8,
        marginTop: 4,
        marginRight: 8,
        marginBottom: 4,
        defaultValue: 'n/a'
      },
      features: []
    }
  }
}

function getDefaultAxisStyle (): AxisStyle {
  return {
    show: true,
    size: 'auto',
    axisLine: {
      show: true,
      color: '#DDDDDD',
      size: 1
    },
    tickText: {
      show: true,
      color: Color.GREY,
      size: 12,
      family: 'Helvetica Neue',
      weight: 'normal',
      marginStart: 4,
      marginEnd: 6
    },
    tickLine: {
      show: true,
      size: 1,
      length: 3,
      color: '#DDDDDD'
    }
  }
}

function getDefaultCrosshairStyle (): CrosshairStyle {
  return {
    show: true,
    horizontal: {
      show: true,
      line: {
        show: true,
        style: 'dashed',
        dashedValue: [4, 2],
        size: 1,
        color: Color.GREY
      },
      text: {
        show: true,
        style: 'fill',
        color: Color.WHITE,
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        borderStyle: 'solid',
        borderDashedValue: [2, 2],
        borderSize: 1,
        borderColor: Color.GREY,
        borderRadius: 2,
        paddingLeft: 4,
        paddingRight: 4,
        paddingTop: 4,
        paddingBottom: 4,
        backgroundColor: Color.GREY
      },
      features: []
    },
    vertical: {
      show: true,
      line: {
        show: true,
        style: 'dashed',
        dashedValue: [4, 2],
        size: 1,
        color: Color.GREY
      },
      text: {
        show: true,
        style: 'fill',
        color: Color.WHITE,
        size: 12,
        family: 'Helvetica Neue',
        weight: 'normal',
        borderStyle: 'solid',
        borderDashedValue: [2, 2],
        borderSize: 1,
        borderColor: Color.GREY,
        borderRadius: 2,
        paddingLeft: 4,
        paddingRight: 4,
        paddingTop: 4,
        paddingBottom: 4,
        backgroundColor: Color.GREY
      }
    }
  }
}

function getDefaultOverlayStyle (): OverlayStyle {
  const alphaBg = hexToRgb(Color.BLUE, 0.25)
  function text (): TextStyle {
    return {
      style: 'fill',
      color: Color.WHITE,
      size: 12,
      family: 'Helvetica Neue',
      weight: 'normal',
      borderStyle: 'solid',
      borderDashedValue: [2, 2],
      borderSize: 1,
      borderRadius: 2,
      borderColor: Color.BLUE,
      paddingLeft: 4,
      paddingRight: 4,
      paddingTop: 4,
      paddingBottom: 4,
      backgroundColor: Color.BLUE
    }
  }
  return {
    point: {
      mode: 'stroke',
      color: Color.BLUE,
      borderColor: Color.BLUE,
      borderSize: 1,
      radius: 5,
      activeColor: Color.BLUE,
      activeBorderColor: Color.BLUE,
      activeBorderSize: 2,
      activeRadius: 5
    },
    line: {
      style: 'solid',
      smooth: false,
      color: Color.BLUE,
      size: 1,
      dashedValue: [2, 2]
    },
    rect: {
      style: 'fill',
      color: alphaBg,
      borderColor: Color.BLUE,
      borderSize: 1,
      borderRadius: 0,
      borderStyle: 'solid',
      borderDashedValue: [2, 2]
    },
    polygon: {
      style: 'fill',
      color: Color.BLUE,
      borderColor: Color.BLUE,
      borderSize: 1,
      borderStyle: 'solid',
      borderDashedValue: [2, 2]
    },
    circle: {
      style: 'fill',
      color: alphaBg,
      borderColor: Color.BLUE,
      borderSize: 1,
      borderStyle: 'solid',
      borderDashedValue: [2, 2]
    },
    arc: {
      style: 'solid',
      color: Color.BLUE,
      size: 1,
      dashedValue: [2, 2]
    },
    text: text()
  }
}

function getDefaultSeparatorStyle (): SeparatorStyle {
  return {
    size: 1,
    color: '#DDDDDD',
    fill: true,
    activeBackgroundColor: hexToRgb(Color.BLUE, 0.08)
  }
}

export function getDefaultStyles (): Styles {
  return {
    grid: getDefaultGridStyle(),
    candle: getDefaultCandleStyle(),
    indicator: getDefaultIndicatorStyle(),
    xAxis: getDefaultAxisStyle(),
    yAxis: getDefaultAxisStyle(),
    separator: getDefaultSeparatorStyle(),
    crosshair: getDefaultCrosshairStyle(),
    overlay: getDefaultOverlayStyle()
  }
}
