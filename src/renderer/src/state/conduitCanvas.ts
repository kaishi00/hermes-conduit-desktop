/**
 * Conduit Canvas client state & Live Voice tool bridge for Conduit for Desktop.
 *
 * Uses nanostores atoms (per Hermes TypeScript style guide) so both the side-by-side
 * CanvasPane and LocalLiveCall / typed chat cards share reactive state without prop
 * drilling.
 */
import { atom } from 'nanostores'
import CanvasRuntime, { type CanvasView } from '../canvas/runtime'
import { GatewayError, gateway } from '../gateway'
import { dashboardProfilePath } from './dashboardProfile'
import { restoredArgs, type PhoneReads, type PhoneTool } from './phoneReads'
import canvasSchema from '../canvas/canvas-schema.json'

export const INK_SETTLE_MS = 5000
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

interface CanvasAttribution {
  created_by?: 'user' | 'live' | 'hermes'
  updated_by?: 'user' | 'live' | 'hermes'
  updated_rev?: number
}

export interface CanvasNode extends CanvasAttribution {
  icon?: string
  image_id?: string
  width?: number
  height?: number
  points?: [number, number][]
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
    link?: string
    note?: string
  }
  pin?: { x: number; y: number }
}

export interface CanvasEdge extends CanvasAttribution {
  id: string
  from: string
  to: string
  label?: string
  tone?: string
  edgeStyle?: string
  style?: Record<string, unknown>
}

export interface CanvasGroup extends CanvasAttribution {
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

export function canvasLink(value: string) {
  if (/^#[1-9][0-9]*$/.test(value)) {
    const id = Number(value.slice(1))
    return Number.isSafeInteger(id) ? { message: id } : undefined
  }
  if (value.length > 2048 || !/^https:\/\/[^/]/i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) return { web: url }
  } catch { /* A partially typed destination is not actionable. */ }
}

export function canvasToolDeclaration(): PhoneTool {
  const tool = canvasSchema.tool
  const { inspect: _inspect, ...properties } = tool.parameters.properties
  return {
    name: tool.name,
    description: tool.description.replace('PNG/Live Page', 'PNG'),
    parameters: { ...tool.parameters, properties: {
      ...properties, export_as: { type: 'string', enum: ['png'], description: 'Export a PNG on the host.' }
    } }
  }
}

export function withCallCanvas(reads: PhoneReads, enabled: boolean): PhoneReads {
  if (!enabled) return reads
  return {
    ...reads,
    tools: [...reads.tools.filter(tool => tool.name !== CONDUIT_CANVAS_TOOL_NAME), canvasToolDeclaration()]
  }
}

export function callCanvasBlock(): string {
  return (
    `\n\nConduit Canvas: the user has a live shared vector canvas in Conduit right beside this call. ` +
    `Call ${CONDUIT_CANVAS_TOOL_NAME} to list saved diagrams, open an existing canvas_id or create a new canvas, sketch nodes/groups/edges, style colors/widths/opacity, ` +
    `adjust the viewport (fit, focus, pan, zoom, resize), save named snapshots, restore them, undo/redo, or export PNG. Use patch_info with info.link for a web source or a message number like #123 in this chat. ` +
    `When detailed research or repository/system facts are needed to populate node info boxes, keep driving the diagram live ` +
    `while escalating the research to Hermes — both models share the same canvas concurrently via rev-based auto-rebased commits.`
  )
}

function profilePath(subpath: string, profile?: string): string {
  return dashboardProfilePath(`${CANVAS_BASE_PATH}${subpath}`, profile)
}

export type CanvasSummary = Pick<CanvasDoc, 'id' | 'title' | 'rev' | 'session_id'> & { node_count: number }
type InkPlan = { ops: Record<string, unknown>[]; summary: string[]; review: boolean; retained: number }
type InkReview = { id: string; rev: number; plan: InkPlan }
type Reply = {
  plan?: InkPlan
  proposal?: Partial<CanvasNode>
  image_id?: string
  width?: number
  height?: number
  data_url?: string
  id?: string
  presentation?: string
  ok: boolean
  canvas?: CanvasDoc
  active?: CanvasDoc
  canvases?: CanvasSummary[]
  path?: string
  bytes?: number
  digest?: string
  rebased_from?: number | null
  snapshot?: string
  restored_rev?: number
}

async function rasterize(doc: CanvasDoc) {
  // The pane may already be closed. Render the entire graph, independent of pan/zoom.
  const controller = CanvasRuntime.mount(document.createElement('div'))
  try {
    controller.update(doc)
    return await controller.exportPng(2)
  } finally {
    controller.destroy()
  }
}

const endpoint = (id: string) => '/' + encodeURIComponent(id)

/** One chat owns its selection. A call retains this instance when the user switches chats. */
export class CanvasWorkspace {
  readonly state = atom<{
    open: boolean
    doc?: CanvasDoc
    ink?: CanvasNode[]
    savingInk?: CanvasNode[]
    settling?: number
    recognizing?: boolean
    review?: InkReview
    tidy?: boolean
    actor?: string
    busy?: boolean
    syncError?: string
    inkId?: string
    error?: string
    note?: string
  }>({ open: false })
  private queue = Promise.resolve()
  private touched?: Set<string>
  private display = 0
  private fetching = false
  private current?: string
  supported = false
  handoff = false
  drawing = false
  sceneInk = false
  readonly laserNote = atom<string | null>(null)
  private observations = Promise.resolve()
  private viewport?: CanvasView & { placement: string }
  private settle?: ReturnType<typeof setTimeout>
  private analyzing?: AbortController
  private images = new Map<string, Promise<string>>()
  private readonly storedChat = atom<string | null>(null)

  constructor(
    readonly host: string,
    readonly profile: string | undefined,
    sessionId: string | null,
    public ensureSession: () => Promise<string>,
    private readonly renderPng = rasterize
  ) {
    if (sessionId) this.claimSession(sessionId)
  }

  get sessionId() { return this.storedChat.get() }

  /** A draft can acquire its own stored chat once, from a send or the first Canvas action. */
  claimSession(id: string) {
    if (!this.sessionId && id.trim()) this.storedChat.set(id)
  }

  onSession(listener: (id: string) => void) {
    return this.storedChat.subscribe(id => { if (id) listener(id) })
  }

  private patch(change: Partial<ReturnType<typeof this.state.get>>) {
    const next = { ...this.state.get(), ...change }
    if (next.review && (!next.open || next.doc?.id !== next.review.id || next.doc.rev !== next.review.rev)) {
      next.review = undefined
    }
    this.state.set(next)
  }

  private async http(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal) {
    const reply = await gateway.http<Reply>(method, profilePath(path, this.profile), body, path.endsWith('/recognize') ? 55000 : undefined, signal, this.host)
    if (!reply?.ok) throw new Error('Canvas request failed.')
    return reply
  }

  private async session() {
    if (!this.sessionId) this.claimSession(await this.ensureSession())
    if (!this.sessionId) throw new Error('Open a chat before saving a canvas.')
    return this.sessionId
  }

  private async latest(session: string) {
    const result = await this.http('GET', '?session=' + encodeURIComponent(session))
    return result.active ?? (result.canvases?.[0] ? (await this.http('GET', endpoint(result.canvases[0].id))).canvas : undefined)
  }

  observe(id: string, instance: string, view?: CanvasView & { placement: string }) {
    if (!this.drawing || !this.sessionId) return
    this.viewport = view
    const target = view?.laser
    this.laserNote.set(target ? '[Canvas laser: the user is pointing at ' + target.kind + ' ' +
      target.id + ' in ' + id + '. Use conduit_canvas read for details. Quiet context only.]' : null)
    const observation = { instance, session_id: this.sessionId, ...(view ?? { closed: true }) }
    // Serialize independently of edits and raster uploads, including clears.
    this.observations = this.observations.then(async () => {
      await this.http('POST', endpoint(id) + '/view', observation)
    }).catch(() => { /* The next observation will refresh it. */ })
  }

  setTidy(enabled: boolean) {
    if (!enabled) this.analyzing?.abort()
    this.patch({ tidy: enabled, recognizing: enabled && this.state.get().recognizing })
  }

  startStroke() {
    clearTimeout(this.settle)
    this.analyzing?.abort()
    this.patch({ settling: undefined, review: undefined, recognizing: false })
  }

  stroke(points: [number, number][], width: number) {
    const { doc, ink = [] } = this.state.get()
    if (!doc) return
    const next = [...ink]
    if (points.length) {
      const x = Math.min(...points.map(p => p[0]))
      const y = Math.min(...points.map(p => p[1]))
      if (points.length === 1) points.push([x + 0.5, y + 0.5])
      if (points.some(p => p[0] - x > 2048 || p[1] - y > 2048)) {
        this.patch({ error: 'Stroke too large. Zoom in or draw shorter strokes.' })
      } else {
        next.push({ id: 'ink-' + crypto.randomUUID(), shape: 'path', label: '', pin: { x, y },
          style: { stroke: '#67e8f9', strokeWidth: width },
          points: points.map(([px, py]) => [Math.round((px - x) * 10) / 10, Math.round((py - y) * 10) / 10])
        })
      }
    }
    if (!next.length) return
    this.patch({ inkId: doc.id, ink: next, settling: Date.now() })
    clearTimeout(this.settle)
    this.settle = setTimeout(() => this.flushInk(), INK_SETTLE_MS)
  }

  flushInk() {
    clearTimeout(this.settle)
    const { doc, ink, tidy } = this.state.get()
    if (!ink?.length || !doc || this.state.get().inkId !== doc.id) return
    this.patch({ ink: undefined, settling: undefined, savingInk: [...(this.state.get().savingInk ?? []), ...ink] })
    const ids = ink.map(n => n.id)
    void this.act({ action: 'commit', canvas_id: doc.id, base_rev: doc.rev, summary: 'Hand drawing',
      ops: ink.map(n => ({ ...n, op: 'upsert_node' })) }).then(result => {
      this.patch({ savingInk: this.state.get().savingInk?.filter(n => !ids.includes(n.id)) })
      if (this.state.get().doc?.id !== doc.id) return
      if (result.status !== 'ok') {
        this.patch({ ink: [...ink, ...(this.state.get().ink ?? [])] })
        return
      }
      if (tidy && this.state.get().tidy && this.state.get().open && !this.state.get().ink?.length) {
        void this.recognize(doc.id, ids, JSON.parse(result.result).rev)
      }
    })
  }

  get savedInk() {
    const { doc } = this.state.get()
    if (!doc || !this.sceneInk) return []
    const connected = new Set(doc.edges.flatMap(edge => [edge.from, edge.to]))
    return doc.nodes.filter(n => n.shape === 'path' && n.pin && n.created_by === 'user' &&
      n.updated_by === 'user' && !connected.has(n.id)).slice(-64).map(n => n.id)
  }

  async tidyInk() {
    const { doc, busy, recognizing, ink, savingInk } = this.state.get()
    const ids = this.savedInk
    if (doc && !busy && !recognizing && !ink?.length && !savingInk?.length && ids.length) {
      await this.recognize(doc.id, ids, doc.rev, true)
    }
  }

  async reviewInk(apply: boolean) {
    const { review, doc } = this.state.get()
    if (!review) return
    this.patch({ review: undefined, note: apply ? undefined : 'Kept your original ink' })
    if (apply && doc?.id === review.id && doc.rev === review.rev) {
      await this.act({ action: 'commit', canvas_id: review.id, base_rev: review.rev,
        summary: 'Tidy hand drawing', ops: review.plan.ops }, 'hermes')
    }
  }

  private async recognize(id: string, ids: string[], rev: number, manual = false) {
    const doc = this.state.get().doc
    if (!doc || doc.id !== id || doc.rev !== rev) return
    this.analyzing?.abort()
    const abort = this.analyzing = new AbortController()
    this.patch({ recognizing: true, review: undefined, note: undefined })
    try {
      const boxes = this.sceneInk ? Object.fromEntries(Object.entries(CanvasRuntime.computeLayout(doc).nodes)
        .map(([key, b]) => [key, [b.x, b.y, b.w, b.h]])) : undefined
      const { proposal, plan } = await this.http('POST', endpoint(id) + '/recognize',
        { rev, ids, ...(boxes && { boxes }) }, abort.signal)
      const state = this.state.get()
      if (abort.signal.aborted || (!manual && !state.tidy) || !state.open || state.doc?.id !== id) return
      if (state.doc.rev !== rev || state.ink?.length) return this.patch({ note: 'Canvas changed. Try Tidy ink again.' })
      if (plan?.ops.length) {
        this.patch({ review: { id, rev, plan } })
        if (!manual && !plan.review) await this.reviewInk(true)
        return
      }
      if (!proposal) return this.patch({ note: 'No clear match. Kept your ink.' })
      // Only this exact batch may be replaced. The model never chooses IDs or operations.
      await this.act({ action: 'commit', canvas_id: id, base_rev: rev, summary: 'Tidy hand drawing',
        ops: [...ids.map(key => ({ op: 'remove', id: key })),
          { ...proposal, op: 'upsert_node', id: 'shape-' + crypto.randomUUID() }]
      }, 'hermes')
    } catch {
      if (!abort.signal.aborted) this.patch({ note: 'Could not tidy. Your drawing is saved.' })
    } finally {
      if (this.analyzing === abort) this.patch({ recognizing: false })
    }
  }

  async list() {
    return (await this.http('GET', '')).canvases ?? []
  }

  /** A saved canvas is available to a later call without opening an unsolicited pane. */
  async instructions() {
    if (!this.supported) return ''
    const current = this.state.get().doc ?? (this.sessionId ? await this.latest(this.sessionId).catch(() => undefined) : undefined)
    this.current = current?.id
    return callCanvasBlock() + (current
      ? ' This chat has canvas_id=' + current.id + ', revision ' + current.rev + '. Read it first to resume. Reuse its id for edits.'
      : ' Use list to find earlier compositions by title and open by canvas_id.')
  }

  get inCall() { return !!this.touched }

  beginCall() {
    this.touched = new Set()
  }

  /** Serialize writes with finalization so hang-up never races the last tool result. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  // Render-only copy. Never put data URLs in state, tool results or the next call's instructions.
  async forDisplay(doc: CanvasDoc) {
    const ids = new Set(doc.nodes.flatMap(node => node.image_id ? [node.image_id] : []))
    for (const key of this.images.keys()) if (!ids.has(key)) this.images.delete(key)
    if (!ids.size) return doc
    const entries = await Promise.all(Array.from(ids, async id => {
      let pending = this.images.get(id)
      if (!pending) {
        pending = this.http('GET', '/assets/image/' + encodeURIComponent(id)).then(result => {
          if (!result.data_url?.startsWith('data:image/png;base64,')) throw new Error('Image unavailable.')
          return result.data_url
        })
        this.images.set(id, pending)
      }
      try {
        return [id, await pending]
      } catch (error) {
        this.images.delete(id)
        throw error
      }
    }))
    return { ...doc, _assets: Object.fromEntries(entries) }
  }

  async insertImage(file: File, portrait?: string) {
    const doc = this.state.get().doc
    if (!doc) return
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('Choose a PNG, JPEG or WebP under 4 MiB.')
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('Could not read this file.'))
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.readAsDataURL(file)
      })
      const asset = await this.http('POST', '/assets/library', { filename: file.name, base64 })
      if (!asset.image_id || !asset.width || !asset.height) throw new Error('Could not import this image.')
      if (doc.id !== this.state.get().doc?.id) throw new Error('Canvas changed. Insert the image again.')
      if (portrait && doc.nodes.some(n => n.id === portrait)) {
        await this.act({ action: 'commit', canvas_id: doc.id, base_rev: doc.rev,
          ops: [{ op: 'upsert_node', id: portrait, image_id: asset.image_id }] })
        return
      }
      const scale = Math.min(240 / asset.width, 180 / asset.height)
      await this.act({ action: 'commit', canvas_id: doc.id, base_rev: doc.rev, ops: [{
        op: 'upsert_node', id: 'image-' + crypto.randomUUID(), image_id: asset.image_id,
        width: Math.max(1, Math.round(asset.width * scale)), height: Math.max(1, Math.round(asset.height * scale))
      }] })
    } catch (error) {
      this.patch({ error: error instanceof Error ? error.message : 'Image unavailable.' })
    }
  }

  private async upload(doc: CanvasDoc) {
    const png = await this.renderPng(await this.forDisplay(doc))
    const result = await this.http('POST', endpoint(doc.id) + '/raster', { png, rev: doc.rev })
    if (!result.path) throw new Error('PNG upload failed.')
    return result.path
  }

  private async publish(id: string, session: string, background = false) {
    // Select the vector even if a raster fails. Never label old pixels as a newer revision.
    const path = endpoint(id)
    const select = () => this.handoff ? this.http('POST', path + '/handoff', { session_id: session, ...(background ? { require_selected: true } : {}) }) : this.http('GET', path)
    for (let attempt = 0; attempt < 2; attempt++) {
      const { canvas } = await select()
      if (!canvas) throw new Error('Could not read canvas.')
      try {
        await this.upload(canvas)
        return
      } catch (error) {
        if (!(error instanceof GatewayError && error.code === 409 && !attempt)) throw error
      }
    }
  }

  endCall() {
    this.flushInk()
    const touched = this.touched
    this.touched = undefined
    if (touched) this.display++
    if (!touched) return this.queue
    return this.enqueue(async () => {
      for (const id of touched) {
        try {
          await this.publish(id, await this.session(), true)
        } catch (error) {
          if (error instanceof GatewayError && error.code === 409) continue
          this.patch({ error: 'Diagram saved. Could not finish sharing the preview with Hermes. Retry Save.' })
        }
      }
    })
  }

  close() {
    this.flushInk()
    this.setTidy(false)
    this.display++
    this.patch({ open: false, syncError: undefined })
  }

  toggle() {
    if (this.state.get().open) return this.close()
    this.patch({ open: true, error: undefined, note: undefined })
    void this.act({ action: 'resume' })
  }

  /** Hermes opens or edits a diagram via the host tool. A close stays closed
   * until a new presentation arrives. This is scoped to a stored chat, never
   * inferred from the newest canvas in another chat. */
  async presentation(signal: AbortSignal) {
    const session = this.sessionId
    if (!session || !this.handoff || this.state.get().busy || this.state.get().ink?.length || this.state.get().savingInk?.length) return
    const key = JSON.stringify(['conduit.canvas.shown', this.host, this.profile, session])
    const version = this.display
    const change = await this.http('GET', '?present=true&session=' + encodeURIComponent(session), undefined, signal)
    if (signal.aborted || !change.presentation || !change.id || change.presentation === localStorage.getItem(key)) return
    const result = await this.http('GET', endpoint(change.id), undefined, signal)
    const doc = result.canvas
    if (!doc || signal.aborted || this.state.get().busy || version !== this.display) return
    if (this.state.get().ink?.length || this.state.get().savingInk?.length) return
    localStorage.setItem(key, change.presentation)
    this.current = doc.id
    this.touched?.delete(doc.id)
    this.touched?.add(doc.id)
    this.patch({ doc, actor: 'hermes', open: true, error: undefined, note: undefined })
    if (doc.nodes.length) {
      try {
        await this.upload(doc)
      } catch {
        if (!signal.aborted && this.state.get().doc === doc) this.patch({ error: 'Preview unavailable. Choose PNG to retry.' })
      }
    }
  }

  async poll(signal: AbortSignal) {
    const doc = this.state.get().doc
    if (!doc || this.fetching || this.state.get().busy) return
    this.fetching = true
    try {
      const result = await this.http('GET', endpoint(doc.id), undefined, signal)
      if (signal.aborted || doc !== this.state.get().doc || !result.canvas) return
      const next = result.canvas
      if (next.rev > doc.rev || (next.rev === doc.rev && next.updated_at > doc.updated_at)) {
        // A peer can be another user window, Local Live or Hermes. Undo and
        // deletes may leave no element stamped with this revision.
        const changed = [...next.nodes, ...next.edges, ...next.groups].find(item => item.updated_rev === next.rev)
        this.patch({ doc: next, actor: changed?.updated_by, note: undefined })
      }
      if (this.state.get().syncError) this.patch({ syncError: undefined })
    } catch {
      if (!signal.aborted && doc === this.state.get().doc) this.patch({ syncError: 'Sync paused. Retrying…' })
    } finally {
      this.fetching = false
    }
  }

  act(args: Record<string, unknown>, actor: 'user' | 'live' | 'hermes' = 'user'): Promise<Record<string, string>> {
    const action = String(args.action ?? '').trim().toLowerCase()
    const explicit = String(args.canvas_id ?? '').trim()
    const origin = this.state.get().doc?.id
    const switches = action === 'open' || action === 'resume' || (!!explicit && explicit !== origin)
    const needsInk = switches || ['snapshot', 'undo', 'redo', 'restore', 'export'].includes(action)
    if (needsInk) this.flushInk()
    if (switches || ['restore', 'undo', 'redo'].includes(action)) this.setTidy(false)
    const touched = this.touched
    const display = this.display
    return this.enqueue(async (): Promise<Record<string, string>> => {
      this.patch({ busy: true, error: undefined, note: undefined })
      try {
        const state = this.state.get()
        if (needsInk && (state.ink?.length || state.savingInk?.length)) {
          throw new Error('Save the pending drawing first.')
        }
        if (actor === 'user' && origin && !['open', 'resume'].includes(action) && state.doc?.id !== origin) {
          throw new Error('Canvas changed. Try again.')
        }
        if (action === 'assets' || action === 'import_image') {
          const asset = action === 'assets' ? await this.http('GET', '/assets/library') :
            await this.http('POST', '/assets/library', { filename: String(args.filename ?? '') })
          return { status: 'ok', result: JSON.stringify(asset) }
        }
        if (action === 'list') return { status: 'ok', result: JSON.stringify({ canvases: await this.list() }) }
        const session = await this.session()
        const previous = this.state.get().doc
        const id = explicit || this.current || previous?.id
        const path = id ? endpoint(id) : ''
        let reply: Reply
        let note: string | undefined
        if (action === 'open' || action === 'resume') {
          const saved = action === 'resume' ? await this.latest(session) : undefined
          const existing = explicit || saved?.id
          reply = await this.http('POST', '', {
            actor, session_id: session, title: args.title || 'Untitled Canvas', layout: args.layout || 'LR',
            theme: args.theme || 'technical', auto_enrich: Boolean(args.auto_enrich),
            ...(existing ? { canvas_id: existing } : {})
          })
        } else if (!id) {
          throw new Error('No active canvas. Call action="open" first.')
        } else if (action === 'read' || action === 'export') {
          reply = await this.http('GET', path)
          if (action === 'export' && reply.canvas) {
            const format = args.export_as ?? 'png'
            if (format !== 'png') throw new Error('Ask Hermes to export this format using conduit_canvas.')
            const output = await this.upload(reply.canvas)
            this.patch({ note: 'PNG saved on host' })
            return { status: 'ok', result: JSON.stringify({ canvas_id: id, path: output, format }) }
          }
        } else if (action === 'commit') {
          const ops = args.ops ?? []
          if (!Array.isArray(ops)) throw new Error('Canvas operations must be an array.')
          reply = await this.http('POST', path + '/commit', {
            actor, session_id: session, ops,
            ...(actor === 'live' && typeof window !== 'undefined' ? {
              surface: ({ darwin: 'mac', win32: 'windows', linux: 'linux' } as Record<string,string>)[window.conduit?.platform]
            } : {}),
            base_rev: args.base_rev ?? (previous?.id === id ? previous.rev : undefined),
            summary: args.summary ?? '', camera: args.camera, layout: args.layout, theme: args.theme, auto_enrich: args.auto_enrich
          })
        } else if (action === 'viewport') {
          reply = await this.http('POST', path + '/viewport', { actor, camera: args.camera ?? { mode: 'fit' } })
        } else if (action === 'snapshot') {
          reply = await this.http('POST', path + '/snapshot', { actor, name: args.snapshot_name ?? 'snapshot', title: args.title })
          note = 'Saved ' + reply.snapshot
        } else if (action === 'restore') {
          reply = await this.http('POST', path + '/restore', { actor, snapshot_name: args.snapshot_name, rev: args.base_rev })
          note = 'Restored ' + args.snapshot_name
        } else if (action === 'undo' || action === 'redo') {
          reply = await this.http('POST', path + '/' + action, { actor, steps: args.steps ?? 1 })
        } else {
          throw new Error('Unsupported canvas action.')
        }
        const doc = reply.canvas
        if (!doc) throw new Error('The host did not return a diagram.')
        // Another stroke may have begun while the host was opening this diagram.
        const pending = this.state.get()
        if (pending.inkId && pending.inkId !== doc.id && (pending.ink?.length || pending.savingInk?.length)) {
          throw new Error('Save the pending drawing first.')
        }
        this.current = doc.id
        touched?.delete(doc.id)
        touched?.add(doc.id)
        this.patch({ doc, actor, note, ...(doc.id !== previous?.id ? { syncError: undefined } : {}), ...(display === this.display ? { open: true } : {}) })
        if (action === 'commit' && (actor === 'hermes' || (actor === 'user' && Array.isArray(args.ops) &&
            args.ops.some(op => op?.shape === 'path' || op?.image_id || ['style', 'pin', 'remove'].includes(op?.op))))) {
          try {
            await this.publish(doc.id, session, true)
          } catch {
            this.patch({ error: 'Edit saved. Choose Save to retry the preview.' })
          }
        }
        if (action === 'snapshot' && actor === 'user') {
          try {
            await this.publish(doc.id, session)
            this.patch({ note: note + (this.handoff ? ' · PNG ready for Hermes' : '') })
          } catch {
            this.patch({ error: 'Snapshot saved. PNG unavailable. Retry Save.' })
          }
        }
        return { status: 'ok', result: JSON.stringify(action === 'read' ? {
          ...doc, ...(this.viewport ? { viewport: {
            ...this.viewport, suggest_layout: this.viewport.width > this.viewport.height * 1.15 ? 'LR' :
              this.viewport.height > this.viewport.width * 1.15 ? 'TB' : 'either'
          } } : {}),
          nodes: doc.nodes.map(node => {
            if (node.shape !== 'path' || node.created_by !== 'user' || !node.points) return node
            const { points, ...rest } = node
            return { ...rest, samples: points.length, width: Math.max(...points.map(p => p[0])), height: Math.max(...points.map(p => p[1])) }
          })
        } : {
          canvas_id: doc.id, rev: doc.rev, digest: reply.digest, rebased_from: reply.rebased_from,
          snapshot: reply.snapshot, restored_rev: reply.restored_rev
        }) }
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Canvas request failed.'
        const message = action === 'snapshot' ? 'Snapshot failed: ' + detail : detail
        this.patch({ error: message })
        return { status: 'error', error: message }
      } finally {
        this.patch({ busy: false })
      }
    })
  }
}

export function workCallCanvas(rawArgs: Record<string, unknown>, workspace: CanvasWorkspace) {
  const strings = Object.fromEntries(Object.entries(rawArgs).map(([key, value]) =>
    [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  return workspace.act(restoredArgs(strings, canvasSchema.tool.parameters as Record<string, unknown>), 'live')
}
