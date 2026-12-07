/**
 * Where the touch-drawing crosshair starts when a press lands while a drawing
 * is placed.
 *
 * A finger works like a trackpad: the crosshair stays where it was and moves by
 * the finger's delta, so the finger never covers the point. A pen tip is
 * precise and covers nothing, so the point goes where the pen lands and
 * follows it, as with a mouse. Treating a pen like a finger put the start of a
 * measure wherever the crosshair happened to be, not where the pen touched.
 */
export function touchDrawAnchor (
  pen: boolean,
  crosshair: { x: number, y: number },
  tip: { x: number, y: number },
  bounds: { width: number, height: number }
): { x: number, y: number } {
  if (!pen) return { x: crosshair.x, y: crosshair.y }
  const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max)
  return { x: clamp(tip.x, bounds.width), y: clamp(tip.y, bounds.height) }
}
