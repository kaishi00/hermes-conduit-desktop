import type { DriverClient } from './pcExecutor'

type Row = Record<string, unknown>
type Box = { x: number; y: number; width: number; height: number }
type Window = { pid: number; id: number; app: string; box: Box; z: number }
export const GUIDANCE_TITLE = 'Conduit guidance'
export const GUIDANCE_MS = 30_000

function row(value: unknown): Row {
  return value && typeof value === 'object' ? value as Row : {}
}
function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
function rect(value: unknown, native: boolean): Box | null {
  const { x, y, w, h, width = w, height = h } = row(value)
  if (!number(x) || !number(y) || !number(width) || !number(height)) return null
  if (width < (native ? 4 : 40) || height < (native ? 4 : 40) || width > 40000 || height > 40000 || Math.abs(x) > 40000 || Math.abs(y) > 40000) return null
  return { x, y, width, height }
}
const normalized = (value: string) => value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
const sameRect = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** Accept only explicit controls, not values or arbitrary visible text, and reject duplicates even if one has no bounds. */
export function exactGuideControl(elements: unknown, label: string, window: Box): Box | null {
  if (!Array.isArray(elements) || elements.length > 4000) return null
  const wanted = normalized(label)
  const matches = elements.map(row).filter(item => typeof item.label === 'string' && normalized(item.label) === wanted
    && typeof item.role === 'string' && /^(ax)?(button|checkbox|radiobutton|popupbutton|menubutton|menuitem|link|tab|toggle|switch|segmentedcontrol)$/i.test(item.role.replace(/[^a-z]/gi, '')))
  if (matches.length !== 1) return null
  const item = matches[0]!
  if (item.hidden === true || item.visible === false || item.enabled === false) return null
  const box = rect(item.frame, true)
  if (!box || box.x < window.x || box.y < window.y || box.x + box.width > window.x + window.width || box.y + box.height > window.y + window.height) return null
  return box
}

function frontWindow(windows: unknown, ownPid: number): Window | null {
  if (!Array.isArray(windows) || windows.length > 1000) return null
  const visible = windows.map(row).filter(w => w.minimized !== true && w.is_on_screen !== false && w.on_current_space !== false && !(w.pid === ownPid && w.title === GUIDANCE_TITLE))
  // An incomplete stack cannot prove which window is in front.
  if (visible.some(w => !number(w.z_index))) return null
  visible.sort((a, b) => Number(b.z_index) - Number(a.z_index))
  const first = visible[0]
  if (!first || visible[1]?.z_index === first.z_index || !number(first.pid) || !Number.isInteger(first.pid)
    || !number(first.window_id) || !Number.isInteger(first.window_id) || typeof first.app_name !== 'string' || !number(first.z_index)) return null
  const box = rect(first.bounds, false)
  return box ? { pid: first.pid, id: first.window_id, app: first.app_name, box, z: first.z_index } : null
}

export type GuideState = { box: Box; status: 'pointing' } | { box: null; status: 'waiting' | 'missing' | 'lost' }

/** Only AX/list reads, no images and no commands to the target application. */
export function localGuidance(client: DriverClient, app: string, label: string, ownPid: number) {
  let target: Pick<Window, 'pid' | 'id'> | undefined
  const readFront = async () => {
    const result = await client.callTool('list_windows', { on_screen_only: true }, 600)
    return result.isError ? null : frontWindow(result.structuredContent?.windows, ownPid)
  }
  return async (current: () => boolean): Promise<GuideState> => {
    try {
      const front = await readFront()
      if (!front || normalized(front.app) !== normalized(app) || !current()) return { box: null, status: 'waiting' }
      if (target && (front.pid !== target.pid || front.id !== target.id)) return { box: null, status: 'lost' }
      target = front
      const observed = await client.callTool('get_window_state', {
        pid: front.pid, window_id: front.id, tree_format: 'elements', include_screenshot: false
      }, 650)
      if (observed.isError || !current()) return { box: null, status: 'missing' }
      const details = row(observed.structuredContent)
      // macOS never proves completeness, but can expose a unique exact match in an ordinary snapshot.
      // A known trimmed/degraded snapshot is unsafe even for that.
      if (details.truncated === true || details.degraded === true) return { box: null, status: 'missing' }
      const box = exactGuideControl(details.elements, label, front.box)
      if (!box) return { box: null, status: 'missing' }
      const after = await readFront()
      if (!after || after.pid !== front.pid || after.id !== front.id || !sameRect(after.box, front.box) || !current()) return { box: null, status: 'waiting' }
      return { box, status: 'pointing' }
    } catch {
      return { box: null, status: 'missing' }
    }
  }
}
