/**
 * Conduit Canvas client state & Live Voice tool bridge for Conduit for Desktop.
 *
 * Uses nanostores atoms (per Hermes TypeScript style guide) so both the side-by-side
 * CanvasPane and LocalLiveCall / typed chat cards share reactive state without prop
 * drilling.
 */
import { atom } from 'nanostores'
import { gateway } from '../gateway'
import { dashboardProfilePath } from './dashboardProfile'
import { restoredArgs, type PhoneReads, type PhoneTool } from './phoneReads'
import canvasSchema from '../canvas/canvas-schema.json'

export const CANVAS_CAPABILITY = 'canvas-v1'
export const CONDUIT_CANVAS_TOOL_NAME = 'conduit_canvas'
export const CANVAS_BASE_PATH = '/api/plugins/conduit_push/canvas'

export interface CanvasInfoRow {
  k: string
  v: string
  tone?: string
}

export interface CanvasBadge {
  text: string
  tone?: string
}

export interface CanvasNode {
  id: string
  label: string
  subtitle?: string
  shape?: string
  tone?: string
  group?: string
  style?: Record<string, unknown>
  info?: {
    badges?: CanvasBadge[]
    kv?: CanvasInfoRow[]
    note?: string
  }
  pin?: { x: number; y: number }
}

export interface CanvasEdge {
  id: string
  from: string
  to: string
  label?: string
  tone?: string
  edgeStyle?: string
  style?: Record<string, unknown>
}

export interface CanvasGroup {
  id: string
  label: string
  tone?: string
  style?: Record<string, unknown>
}

export interface CanvasSnapshot {
  name: string
  rev: number
}

export interface CanvasDoc {
  id: string
  title: string
  rev: number
  layout: string
  theme: string
  world: { width: number; height: number }
  camera?: Record<string, unknown> | null
  session_id: string
  auto_enrich: boolean
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  groups: CanvasGroup[]
  recent_actors?: Record<string, string>
  snapshots: CanvasSnapshot[]
  can_undo: boolean
  can_redo: boolean
  created_at: number
  updated_at: number
}

export const $activeCanvasId = atom<string | null>(null)
export const $activeCanvasDoc = atom<CanvasDoc | null>(null)
export const $canvasOpen = atom<boolean>(false)
export const $canvasError = atom<string | null>(null)
export const $canvasLastActor = atom<string | null>(null)

// Bumped by resetCanvasState: a reply to a request made for an ended call is dropped instead of
// filling the atoms again for the next call.
let canvasEpoch = 0

/** The call that showed a canvas ended: clear it, so the next call starts with none. */
export function resetCanvasState(): void {
  canvasEpoch += 1
  $canvasOpen.set(false)
  $activeCanvasId.set(null)
  $activeCanvasDoc.set(null)
  $canvasError.set(null)
  $canvasLastActor.set(null)
}

const CANVAS_DIRECTIVE_RE = /(?:^|(?<=\s))::canvas\{\s*id="([a-z0-9][a-z0-9_-]{1,63})"\s*\}/g

export function parseCanvasDirectives(text: string): string[] {
  const ids: string[] = []
  for (const match of text.matchAll(CANVAS_DIRECTIVE_RE)) {
    if (match[1]) ids.push(match[1])
  }
  return ids
}

export function canvasToolDeclaration(): PhoneTool {
  const tool = canvasSchema.tool
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters as Record<string, unknown>
  }
}

export function withCallCanvas(reads: PhoneReads, enabled = true): PhoneReads {
  if (!enabled) return reads
  return {
    ...reads,
    tools: [...reads.tools.filter(tool => tool.name !== CONDUIT_CANVAS_TOOL_NAME), canvasToolDeclaration()]
  }
}

export function callCanvasBlock(): string {
  return (
    `\n\nConduit Canvas: the user has a live shared vector canvas in Conduit right beside this call. ` +
    `Call ${CONDUIT_CANVAS_TOOL_NAME} directly to open a blank canvas, sketch nodes/groups/edges, style colors/widths/opacity, ` +
    `adjust the viewport (fit, focus, pan, zoom, resize), bookmark/restore snapshots, undo/redo, or export PNG/Live Page. ` +
    `When detailed research or repository/system facts are needed to populate node info boxes, keep driving the diagram live ` +
    `while escalating the research to Hermes — both models share the same canvas concurrently via rev-based auto-rebased commits.`
  )
}

function profilePath(subpath: string, profile?: string): string {
  return dashboardProfilePath(`${CANVAS_BASE_PATH}${subpath}`, profile)
}

export async function fetchCanvas(canvasId: string, profile?: string, signal?: AbortSignal): Promise<CanvasDoc | null> {
  const epoch = canvasEpoch
  const res = (await gateway.http('GET', profilePath(`/${encodeURIComponent(canvasId)}`, profile), undefined, undefined, signal)) as { ok?: boolean; canvas?: CanvasDoc } | null
  if (epoch !== canvasEpoch) return null
  if (res?.ok && res.canvas) {
    $activeCanvasId.set(res.canvas.id)
    $activeCanvasDoc.set(res.canvas)
    $canvasError.set(null)
    return res.canvas
  }
  return null
}

export async function commitCanvasUserOp(
  canvasId: string,
  ops: Record<string, unknown>[],
  options: { profile?: string; summary?: string; auto_enrich?: boolean } = {}
): Promise<CanvasDoc | null> {
  const epoch = canvasEpoch
  const cur = $activeCanvasDoc.get()
  const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(canvasId)}/commit`, options.profile), {
    actor: 'user',
    base_rev: cur?.rev,
    ops,
    summary: options.summary ?? '',
    ...(options.auto_enrich !== undefined ? { auto_enrich: options.auto_enrich } : {})
  })) as { ok?: boolean; canvas?: CanvasDoc } | null
  if (epoch !== canvasEpoch) return null
  if (res?.ok && res.canvas) {
    $activeCanvasDoc.set(res.canvas)
    $canvasLastActor.set('user')
    return res.canvas
  }
  return null
}

export async function undoCanvas(canvasId: string, profile?: string): Promise<CanvasDoc | null> {
  const epoch = canvasEpoch
  const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(canvasId)}/undo`, profile), { actor: 'user', steps: 1 })) as {
    ok?: boolean
    canvas?: CanvasDoc
  } | null
  if (epoch !== canvasEpoch) return null
  if (res?.ok && res.canvas) {
    $activeCanvasDoc.set(res.canvas)
    return res.canvas
  }
  return null
}

export async function redoCanvas(canvasId: string, profile?: string): Promise<CanvasDoc | null> {
  const epoch = canvasEpoch
  const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(canvasId)}/redo`, profile), { actor: 'user' })) as {
    ok?: boolean
    canvas?: CanvasDoc
  } | null
  if (epoch !== canvasEpoch) return null
  if (res?.ok && res.canvas) {
    $activeCanvasDoc.set(res.canvas)
    return res.canvas
  }
  return null
}

export async function saveCanvasSnapshot(canvasId: string, name: string, profile?: string): Promise<CanvasDoc | null> {
  const epoch = canvasEpoch
  const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(canvasId)}/snapshot`, profile), { actor: 'user', name })) as {
    ok?: boolean
    canvas?: CanvasDoc
  } | null
  if (epoch !== canvasEpoch) return null
  if (res?.ok && res.canvas) {
    $activeCanvasDoc.set(res.canvas)
    return res.canvas
  }
  return null
}

export async function uploadCanvasRaster(canvasId: string, pngDataUrl: string, profile?: string): Promise<{ path: string; bytes: number } | null> {
  const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(canvasId)}/raster`, profile), { png: pngDataUrl })) as {
    ok?: boolean
    path?: string
    bytes?: number
  } | null
  return res?.ok && res.path ? { path: res.path, bytes: res.bytes ?? 0 } : null
}

/**
 * Execute a `conduit_canvas` tool call issued by the Mode 2 live voice model (e.g. MiniCPM-o).
 * Talks directly to the host Canvas API with `actor: "live"`, opens the CanvasPane on screen,
 * and returns the tool result JSON for the model.
 */
export async function workCallCanvas(
  rawArgs: Record<string, unknown>,
  ctx: { profile?: string; sessionId?: string | null }
): Promise<Record<string, string>> {
  const stringArgs: Record<string, string> = {}
  for (const [k, v] of Object.entries(rawArgs ?? {})) {
    stringArgs[k] = typeof v === 'string' ? v : JSON.stringify(v)
  }
  const args = restoredArgs(stringArgs, canvasSchema.tool.parameters as Record<string, unknown>)
  const action = String(args.action ?? '').trim().toLowerCase()
  // `open` makes a new canvas unless the caller named one: the canvas left from an earlier action
  // (or an earlier call) is not reused.
  const explicitCid = String(args.canvas_id ?? '').trim()
  const cid = explicitCid || String($activeCanvasId.get() ?? '').trim()
  const epoch = canvasEpoch
  const showCanvas = (doc: CanvasDoc) => {
    if (epoch !== canvasEpoch) return
    $activeCanvasId.set(doc.id)
    $activeCanvasDoc.set(doc)
    $canvasLastActor.set('live')
    $canvasOpen.set(true)
  }
  const applyDoc = (doc: CanvasDoc) => {
    if (epoch === canvasEpoch) $activeCanvasDoc.set(doc)
  }
  try {
    if (action === 'open') {
      const res = (await gateway.http('POST', profilePath('', ctx.profile), {
        title: typeof args.title === 'string' && args.title.trim() ? args.title : 'Untitled Canvas',
        layout: typeof args.layout === 'string' ? args.layout : 'LR',
        theme: typeof args.theme === 'string' ? args.theme : 'technical',
        session_id: ctx.sessionId ?? '',
        auto_enrich: Boolean(args.auto_enrich),
        actor: 'live',
        ...(explicitCid ? { canvas_id: explicitCid } : {})
      })) as { ok?: boolean; canvas?: CanvasDoc; canvas_id?: string; rev?: number }
      if (res?.ok && res.canvas) {
        showCanvas(res.canvas)
        return { status: 'ok', result: JSON.stringify({ canvas_id: res.canvas.id, rev: res.canvas.rev }) }
      }
      return { status: 'error', error: 'Could not open canvas.' }
    }

    if (action === 'list') {
      const res = await gateway.http('GET', profilePath('', ctx.profile))
      return { status: 'ok', result: JSON.stringify(res) }
    }

    if (!cid) return { status: 'error', error: 'No active canvas. Call action="open" first.' }

    if (action === 'read') {
      const doc = await fetchCanvas(cid, ctx.profile)
      if (!doc) return { status: 'error', error: 'Canvas not found.' }
      $canvasOpen.set(true)
      return { status: 'ok', result: JSON.stringify(doc) }
    }

    if (action === 'commit') {
      const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(cid)}/commit`, ctx.profile), {
        actor: 'live',
        session_id: ctx.sessionId ?? '',
        base_rev: args.base_rev,
        ops: Array.isArray(args.ops) ? args.ops : [],
        summary: typeof args.summary === 'string' ? args.summary : '',
        camera: args.camera,
        layout: args.layout,
        theme: args.theme,
        auto_enrich: args.auto_enrich
      })) as { ok?: boolean; canvas?: CanvasDoc; rev?: number; rebased_from?: number | null; digest?: string }
      if (res?.ok && res.canvas) {
        showCanvas(res.canvas)
        return {
          status: 'ok',
          result: JSON.stringify({ canvas_id: cid, rev: res.rev, rebased_from: res.rebased_from, digest: res.digest })
        }
      }
      return { status: 'error', error: 'Canvas commit failed.' }
    }

    if (action === 'viewport') {
      const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(cid)}/viewport`, ctx.profile), {
        actor: 'live',
        camera: args.camera ?? { mode: 'fit' }
      })) as { ok?: boolean; canvas?: CanvasDoc; rev?: number }
      if (res?.ok && res.canvas) {
        applyDoc(res.canvas)
        return { status: 'ok', result: JSON.stringify({ canvas_id: cid, rev: res.rev }) }
      }
      return { status: 'error', error: 'Viewport update failed.' }
    }

    if (action === 'snapshot') {
      const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(cid)}/snapshot`, ctx.profile), {
        actor: 'live',
        name: args.snapshot_name ?? 'snapshot'
      })) as { ok?: boolean; canvas?: CanvasDoc; snapshot?: string; rev?: number }
      if (res?.ok && res.canvas) {
        applyDoc(res.canvas)
        return { status: 'ok', result: JSON.stringify({ canvas_id: cid, snapshot: res.snapshot, rev: res.rev }) }
      }
      return { status: 'error', error: 'Snapshot failed.' }
    }

    if (action === 'restore') {
      const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(cid)}/restore`, ctx.profile), {
        actor: 'live',
        snapshot_name: args.snapshot_name,
        rev: args.base_rev
      })) as { ok?: boolean; canvas?: CanvasDoc; rev?: number; restored_rev?: number }
      if (res?.ok && res.canvas) {
        applyDoc(res.canvas)
        return { status: 'ok', result: JSON.stringify({ canvas_id: cid, rev: res.rev, restored_rev: res.restored_rev }) }
      }
      return { status: 'error', error: 'Restore failed.' }
    }

    if (action === 'undo' || action === 'redo') {
      const res = (await gateway.http('POST', profilePath(`/${encodeURIComponent(cid)}/${action}`, ctx.profile), {
        actor: 'live',
        steps: args.steps ?? 1
      })) as { ok?: boolean; canvas?: CanvasDoc; rev?: number }
      if (res?.ok && res.canvas) {
        applyDoc(res.canvas)
        return { status: 'ok', result: JSON.stringify({ canvas_id: cid, rev: res.rev }) }
      }
      return { status: 'error', error: `Canvas ${action} failed.` }
    }

    if (action === 'export') {
      const fmt = String(args.export_as ?? 'svg').trim().toLowerCase()
      if (fmt === 'svg') {
        const svg = await gateway.http('GET', profilePath(`/${encodeURIComponent(cid)}/svg`, ctx.profile))
        return { status: 'ok', result: JSON.stringify({ canvas_id: cid, format: 'svg', bytes: typeof svg === 'string' ? svg.length : 0 }) }
      }
      return {
        status: 'ok',
        result: JSON.stringify({
          canvas_id: cid,
          format: fmt,
          hint: 'Use the Save PNG button on the Canvas pane or ask Hermes to run conduit_canvas export for Live Page / Live Card.'
        })
      }
    }

    return { status: 'error', error: `Unsupported canvas action '${action}'.` }
  } catch (err) {
    return { status: 'error', error: err instanceof Error ? err.message : 'Canvas request failed.' }
  }
}
