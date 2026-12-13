/** Geometry is supplied only by the trusted app frame, never the board. All
 * coordinates are CSS pixels until the main process converts them to DIPs. */
export interface GenuiRect { x: number; y: number; width: number; height: number }
export interface GenuiSlot { rect: GenuiRect; clip: GenuiRect; viewport: GenuiRect }
export const GENUI_INLINE_LEASE_MS = 350
export const GENUI_INLINE_MIN_HEIGHT = 120
export const GENUI_INLINE_MAX_HEIGHT = 640
export const genuiInlineHeight = (height: unknown): number | null => typeof height === 'number' && Number.isFinite(height) && height > 0
  ? Math.max(GENUI_INLINE_MIN_HEIGHT, Math.min(GENUI_INLINE_MAX_HEIGHT, Math.ceil(height))) : null

function rect(value: unknown): GenuiRect | null {
  if (!value || typeof value !== 'object') return null
  const { x, y, width, height } = value as Partial<GenuiRect>
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return null
  if (![x, y, width, height].every(n => Number.isFinite(n) && Math.abs(n) <= 32768) || width <= 0 || height <= 0) return null
  return { x, y, width, height }
}
export const insideGenuiRect = (a: GenuiRect, b: GenuiRect): boolean => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height

/** Never round outward or partially clip a native view. The real window size
 * and zoom come from Electron, not from a renderer-provided scale. */
export function genuiInlineBounds(input: unknown, zoom: number, windowSize: { width: number; height: number }): GenuiRect | null {
  if (!input || typeof input !== 'object' || !Number.isFinite(zoom) || zoom < .25 || zoom > 5) return null
  const slot = input as Partial<GenuiSlot>
  const r = rect(slot.rect), clip = rect(slot.clip), viewport = rect(slot.viewport)
  if (!r || !clip || !viewport || viewport.x !== 0 || viewport.y !== 0 || r.height > GENUI_INLINE_MAX_HEIGHT || !insideGenuiRect(r, clip) || !insideGenuiRect(r, viewport)) return null
  const x = Math.ceil(r.x * zoom), y = Math.ceil(r.y * zoom)
  const b = { x, y, width: Math.floor((r.x + r.width) * zoom) - x, height: Math.floor((r.y + r.height) * zoom) - y }
  const w = rect({ x: 0, y: 0, width: windowSize.width, height: windowSize.height })
  return w && b.width >= 100 && b.height >= 80 && insideGenuiRect(b, w) ? b : null
}
