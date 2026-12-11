/**
 * One Conduit Studio production: a folder with a scene project in it, and
 * Studio's own files in its `.conduit-studio` folder. Watches the scene
 * files and counts each distinct content as a version, renders every version
 * in the Cut's plan (one at a time, the Stage's scene first), assembles the
 * three Cuts (Working: the newest render of each scene; Approved: each
 * scene's approved render; saved passes: fixed snapshots), and keeps the
 * person's changes and the notes agents get from them.
 *
 * Kept free of Electron: rendering and grabbing frames come in as a
 * SceneRenderer, and reaching an agent as an AgentReach, so this is tested
 * on its own (test/studioProduction.test.ts).
 */
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  STUDIO_FPS,
  describeAnchor,
  scenePartsOf,
  statusFor,
  type Agent,
  type AgentKind,
  type AgentView,
  type Anchor,
  type Beat,
  type Change,
  type ChangeKind,
  type CutItem,
  type CutState,
  type Note,
  type Pass,
  type Plan,
  type ScenePart,
  type SceneState,
  type Segment,
  type ShelfItem,
  type SourceInfo,
  type StudioView,
  type Track
} from '../../shared/studio'
import { assemble, clipFrames, conform, frameOf, musicStamp, peaks, probeFrames, probeSeconds, type Tools } from './media'
import { AUDIO_FILE as SOURCE_AUDIO, VIDEO_FILE, absOf, hasTranscript, listSources, planPath, readTranscript, writeTranscript } from './sources'

export const DATA_DIR = '.conduit-studio'

export interface RenderResult {
  frames: number
  stale?: false
}
export interface SceneRenderer {
  /** Renders every frame of the scene at `url` into `out`; `stale` when isStale() turned true meanwhile. */
  render(url: string, out: string, opts: { tools: Tools; size: { w: number; h: number }; isStale: () => boolean; onProgress: (p: number) => void }): Promise<RenderResult | { stale: true } | { size: { w: number; h: number } }>
  /** PNG (or JPEG when `jpeg`) frames of the live scene page at exact times, `box` outlined in red. */
  frames(url: string, times: number[], opts: { box?: number[] | null; scale?: number; jpeg?: boolean; size: { w: number; h: number } }): Promise<Buffer[]>
}

export interface AgentReach {
  /** Whether a poke reaches this agent at once, and why not. */
  capabilities(agent: Agent): { live: boolean; why: string; gone?: boolean; busy?: boolean }
  poke(agent: Agent, text: string): Promise<{ ok: boolean; why?: string }>
}

export interface Image {
  caption: string
  b64: string
  mime: string
}

interface State {
  v: 1
  id: string
  title: string
  sceneUrl: string
  stage: { w: number; h: number; dur: number; scene: string | null }
  scenes: Record<string, SceneState>
  passes: Pass[]
  cuts: { working?: CutState; approved?: CutState }
  notes: Note[]
  changes: Change[]
  shelf: ShelfItem[]
  agents: Record<string, Agent>
  seq: { note: number; change: number; batch: number; pass: number }
  log: { t: number; m: string }[]
}

/** An agent counts as working this long after its last call. */
const WORKING_MS = 8000
const IGNORED_DIR = /^(node_modules|dist|out|renders?|\.git|\.vite|\.conduit-studio|\.next|\.cache)$/
const IGNORED_FILE = /\.(orig|log|jsonl|tmp|part\.mp4)$|\.bak|~$/
const AUDIO = /^(mp3|wav|m4a|aac|ogg|flac)$/
const PICTURE = /\.(png|jpe?g|webp|gif)$/i
/** What a clip scene may be: a video file. */
export const CLIP = /\.(mp4|mov|m4v|webm|mkv|avi)$/i
const AUDIO_FILE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i

export interface ProductionDeps {
  folder: string
  tools: () => Tools | null
  renderer: SceneRenderer
  reach: AgentReach
  now?: () => number
  /** Off in tests: no fs.watch, scans run when asked. */
  watch?: boolean
  /** Who the person is in the words agents read. */
  person?: string
  /** The Stage's player page for a clip scene (served by Studio's local server). */
  clipPage?: (production: string, scene: string) => string
}

export class Production extends EventEmitter {
  readonly folder: string
  readonly data: string
  private s: State
  private deps: ProductionDeps
  private now: () => number
  private watcher: FSWatcher | null = null
  private fileHash = new Map<string, [number, number, string]>()
  private hashing = new Set<string>()
  /** Clip files whose read failed: how many times, when to try again, and which generation of the file failed. */
  private unreadable = new Map<string, { n: number; at: number; gen: string }>()
  /** Clip scenes whose plan names no video file there: the file last said to be missing, per scene id. */
  private missingClips = new Map<string, string>()
  private queue: string[] = []
  private job: { id: string; progress: number } | null = null
  private building: Record<string, { run: Promise<void> | null; again: boolean }> = {}
  private peakCache = new Map<string, Promise<number[]>>()
  private pushTimer: ReturnType<typeof setTimeout> | null = null
  /** Shows an agent no longer working once its last call is WORKING_MS old: nothing else would tell the window. */
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private musicSeen: string | null = null
  /** The last thing board.json broke, so it is logged once. */
  private boardProblem: string | null = null
  /** Sources' lengths by path, read again when a file's size or time changes. */
  private lengths = new Map<string, { stamp: string; s: number }>()
  /** The folder's video and audio files, found at each rescan. */
  private media: string[] = []
  private probing: Promise<void> | null = null

  constructor(deps: ProductionDeps) {
    super()
    this.deps = deps
    this.now = deps.now ?? Date.now
    this.folder = resolve(deps.folder)
    this.data = join(this.folder, DATA_DIR)
    for (const d of ['renders', 'frames', 'parts', 'cuts', 'shelf']) mkdirSync(join(this.data, d), { recursive: true })
    this.s = this.load()
    if (deps.watch !== false) this.startWatch()
  }

  get id(): string {
    return this.s.id
  }
  get title(): string {
    return this.s.title
  }
  private get person(): string {
    return this.deps.person || 'the person directing'
  }

  // ---- state on disk

  private load(): State {
    const f = join(this.data, 'state.json')
    const fresh: State = {
      v: 1,
      id: createHash('sha1').update(this.folder + this.now()).digest('hex').slice(0, 10),
      title: basename(this.folder),
      sceneUrl: 'http://127.0.0.1:5173/',
      stage: { w: 1920, h: 1080, dur: 0, scene: null },
      scenes: {},
      passes: [],
      cuts: {},
      notes: [],
      changes: [],
      shelf: [],
      agents: {},
      seq: { note: 0, change: 0, batch: 0, pass: 0 },
      log: []
    }
    try {
      return { ...fresh, ...JSON.parse(readFileSync(f, 'utf8')) }
    } catch {
      return fresh
    }
  }

  private save(): void {
    const f = join(this.data, 'state.json')
    // an agent's inbox key stays in memory: the production folder may be synced or committed (the agent gives it again when it rejoins)
    const agents = Object.fromEntries(Object.entries(this.s.agents).map(([k, { token: _t, ...a }]) => [k, a]))
    writeFileSync(f + '.tmp', JSON.stringify({ ...this.s, agents }, null, 1))
    renameSync(f + '.tmp', f)
  }

  /** Saves and tells the window, at most every 30 ms. */
  private push(): void {
    if (this.closed) return
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null
      this.save()
      this.emit('change')
    }, 30)
  }

  /** Tells the window something changed (an agent's work, from outside a tool call). */
  changed(): void {
    this.push()
  }

  log(m: string): void {
    this.s.log.unshift({ t: this.now(), m })
    this.s.log = this.s.log.slice(0, 120)
  }

  plan(): Plan {
    try {
      const p = JSON.parse(readFileSync(join(this.data, 'cut.json'), 'utf8')) as Plan
      return {
        page: typeof p.page === 'string' ? p.page : null,
        scenes: Array.isArray(p.scenes) ? p.scenes.filter(x => x && typeof x.id === 'string').map(x => (typeof x.file === 'string' && x.file ? x : { ...x, file: undefined })) : [],
        music: p.music ?? null,
        ...(typeof p.musicIn === 'number' && p.musicIn > 0 ? { musicIn: p.musicIn } : {})
      }
    } catch {
      return { page: null, scenes: [], music: null }
    }
  }

  setPlan(plan: Plan): void {
    writeFileSync(join(this.data, 'cut.json'), JSON.stringify(plan, null, 1))
    this.planChanged()
  }

  /** The plan changed (here, or an agent edited cut.json): follow its page, render what it lists, reassemble. */
  private planChanged(): void {
    const plan = this.plan()
    if (plan.page && plan.page !== this.pageOf(this.s.sceneUrl)) {
      const first = this.s.stage.scene ?? plan.scenes[0]?.id ?? null
      this.s.sceneUrl = plan.page
      // a clip plays on its own player page; the scene page stays the plan's
      if (first && !this.isClip(first)) this.s.sceneUrl = this.sceneUrl(first)
      this.s.stage.scene = first
    } else if (!this.s.stage.scene && plan.scenes[0]) {
      this.s.stage.scene = plan.scenes[0].id
      if (!this.isClip(plan.scenes[0].id)) this.s.sceneUrl = this.sceneUrl(plan.scenes[0].id)
    }
    this.rescan()
    for (const p of plan.scenes) this.enqueue(p.id)
    void this.rebuild('working').catch(e => this.log('Working Cut failed: ' + e.message))
    this.push()
  }

  private pageOf(url: string): string {
    try {
      const u = new URL(url)
      u.searchParams.delete('s')
      u.searchParams.delete('scene')
      return u.toString()
    } catch {
      return url
    }
  }

  private musicFile(plan: Plan = this.plan()): string | null {
    const m = plan.music
    if (!m) return null
    const f = isAbsolute(m) ? m : join(this.folder, m)
    return existsSync(f) ? f : null
  }

  /** The video file a clip scene shows, or null for a scene written in code. */
  clipFile(id: string, plan: Plan = this.plan()): string | null {
    const f = plan.scenes.find(x => x.id === id)?.file
    if (!f || !CLIP.test(f)) return null
    const abs = isAbsolute(f) ? f : join(this.folder, f)
    return existsSync(abs) ? abs : null
  }

  private isClip(id: string | null | undefined, plan: Plan = this.plan()): boolean {
    return !!id && !!plan.scenes.find(x => x.id === id)?.file
  }

  /** What the Stage loads for a scene: its player page for a clip, the agent's page for code. */
  stageUrl(id = this.s.stage.scene): string {
    // the file's hash in the address: a regenerated clip reloads the Stage as a save reloads a scene page
    if (id && this.isClip(id) && this.deps.clipPage) return `${this.deps.clipPage(this.s.id, id)}&v=${this.s.scenes[id]?.hash ?? ''}`
    return id ? this.sceneUrl(id) : this.s.sceneUrl
  }

  stageSize(): { w: number; h: number } {
    return { w: this.s.stage.w, h: this.s.stage.h }
  }

  /** Pictures of a scene at exact times: from the clip itself, or from the live scene page. */
  private async shots(id: string | null | undefined, times: number[], o: { box?: number[] | null; scale?: number; jpeg?: boolean }): Promise<Buffer[]> {
    if (this.isClip(id)) {
      const tools = this.deps.tools()
      const f = this.clipFile(id!)
      if (!tools || !f) throw new Error(tools ? 'the clip file is missing' : 'Studio needs FFmpeg for that')
      return clipFrames(tools, f, times, { ...o, size: this.s.stage })
    }
    return this.deps.renderer.frames(id ? this.sceneUrl(id) : this.s.sceneUrl, times, { ...o, size: this.s.stage })
  }

  /** The plan as an agent reads it: each clip from the shelf named by its slot and version, others by their file. */
  planView(): { page: string | null; musicIn: number; scenes: object[]; music: object | null } {
    const plan = this.plan()
    const shelfOf = (f: string | null | undefined) => {
      if (!f) return null
      const abs = resolve(isAbsolute(f) ? f : join(this.folder, f))
      return this.s.shelf.find(e => resolve(e.file) === abs) ?? null
    }
    const named = (f: string) => {
      const e = shelfOf(f)
      return e ? { asset: e.slot, version: e.version, approved: e.approved, title: e.title } : { file: f }
    }
    return {
      page: plan.page ?? null,
      musicIn: plan.musicIn ?? 0,
      scenes: plan.scenes.map(x => ({ id: x.id, ...(x.file ? named(x.file) : {}), in: x.in, out: x.out, xfadeIn: x.xfadeIn })),
      music: plan.music ? named(plan.music) : null
    }
  }

  // ---- sources

  private stampOf(abs: string): string {
    try {
      const st = statSync(abs)
      return `${st.size}:${st.mtimeMs}`
    } catch {
      return ''
    }
  }

  /** Reads the length of every source not known yet (one FFprobe at a time), then shows them. */
  probeSources(): Promise<void> {
    if (this.probing) return this.probing
    this.probing = (async () => {
      const tools = this.deps.tools()
      if (!tools) return
      let found = false
      for (const src of this.sources()) {
        const abs = absOf(this.folder, src.file)
        const stamp = this.stampOf(abs)
        if (!stamp || this.lengths.get(abs)?.stamp === stamp) continue
        try {
          this.lengths.set(abs, { stamp, s: await probeSeconds(tools, abs) })
          found = true
        } catch {
          this.lengths.set(abs, { stamp, s: 0 })
        }
      }
      if (found) this.push()
    })().finally(() => (this.probing = null))
    return this.probing
  }

  sources(): SourceInfo[] {
    return listSources({
      folder: this.folder,
      plan: this.plan(),
      shelf: this.s.shelf,
      folderFiles: this.media,
      seconds: abs => {
        const l = this.lengths.get(abs)
        return l && l.s > 0 && l.stamp === this.stampOf(abs) ? l.s : null
      },
      lengthUnknown: abs => {
        if (!this.deps.tools()) return true
        const l = this.lengths.get(abs)
        return !!l && l.s === 0 && l.stamp === this.stampOf(abs)
      },
      cutFrames: this.s.cuts.working?.frames ?? 0,
      hasTranscript: abs => hasTranscript(this.data, this.folder, abs)
    })
  }

  /**
   * The source an agent or the window names: a shelf slot or title, a path as the sources list writes it, or
   * (with `files`, an agent on this computer) any video or audio file it can name.
   */
  sourceFile(name: string, files: boolean): string {
    const want = name.trim()
    const shelf = this.pickAsset(want)
    if (shelf && (VIDEO_FILE.test(shelf.file) || SOURCE_AUDIO.test(shelf.file))) return resolve(shelf.file)
    const listed = this.sources().find(x => x.file === want || x.name === want)
    if (listed) return absOf(this.folder, listed.file)
    if (files) {
      const abs = absOf(this.folder, want)
      if (existsSync(abs) && (VIDEO_FILE.test(abs) || SOURCE_AUDIO.test(abs))) return abs
    }
    throw new Error(`no source called "${want}"; sources lists them`)
  }

  // ---- the Board: beats, the shelf pictures they lean on, the scenes that make them

  board(): Beat[] {
    try {
      const j = JSON.parse(readFileSync(join(this.data, 'board.json'), 'utf8')) as { beats?: unknown }
      const { beats, problem } = cleanBeats(j.beats, null)
      // said once in the log, not at every read
      if (problem && problem !== this.boardProblem) this.log(`board.json: part of it was left out (${problem})`)
      this.boardProblem = problem ?? null
      return beats
    } catch {
      return []
    }
  }

  /** The Board as an agent reads it: each beat with how far its scene got. */
  boardView(): { beats: object[] } {
    const plan = this.plan()
    return {
      beats: this.board().map(b => {
        const sc = b.scene ? this.s.scenes[b.scene] : undefined
        const inPlan = !!b.scene && plan.scenes.some(x => x.id === b.scene)
        const made = sc ? { version: sc.version, rendered: sc.renders.some(r => r.hash === sc.hash), approved: !!sc.approved && sc.approved === sc.hash } : null
        return { ...b, ...(b.scene ? { in_cut: inPlan, scene_state: made ?? 'not made yet' } : {}) }
      })
    }
  }

  /** An agent lays out the Board (the whole list, in order). Refs name shelf slots; a beat's scene names a plan scene. */
  setBoardFrom(beats: unknown, by: string): { beats: object[] } {
    const { beats: next, problem } = cleanBeats(beats, by)
    if (problem) throw new Error(problem)
    const slots = new Set(this.s.shelf.map(x => x.slot))
    const unknown = [...new Set(next.flatMap(b => b.refs ?? []).filter(r => !slots.has(r)))]
    if (unknown.length) throw new Error(`no shelf slot named ${unknown.map(x => `“${x}”`).join(', ')}: publish it first, or leave it out of refs`)
    mkdirSync(this.data, { recursive: true })
    writeFileSync(join(this.data, 'board.json'), JSON.stringify({ beats: next }, null, 1))
    this.log(`${by} laid out the Board (${next.length} beat${next.length === 1 ? '' : 's'})`)
    this.push()
    return this.boardView()
  }

  /** A source's transcript, or with `segments` a new one. */
  transcript(name: string, segments: unknown, o: { files: boolean; by: string }): { source: string; segments: Segment[]; by?: string } {
    const abs = this.sourceFile(name, o.files)
    const source = planPath(this.folder, abs)
    if (segments !== undefined) {
      const kept = writeTranscript(this.data, this.folder, abs, segments, o.by, this.now())
      this.log(`${o.by} wrote the transcript of ${basename(abs)}`)
      this.push()
      return { source, segments: kept, by: o.by }
    }
    const t = readTranscript(this.data, this.folder, abs)
    if (!t) throw new Error(hasTranscript(this.data, this.folder, abs) ? `the transcript of ${basename(abs)} isn’t readable; write it again` : `${basename(abs)} has no transcript yet`)
    return { source, segments: t.segments, by: t.by }
  }

  /** The window may play a source the production lists, and nothing else of the person's disk. */
  sourceForWindow(file: string): string | null {
    const src = this.sources().find(x => x.file === file)
    return src ? absOf(this.folder, src.file) : null
  }

  /**
   * An agent's new plan: scenes (shelf clips by slot and version, code scenes by id, and with `files` a clip in
   * this folder) and music. A shelf name is turned into the file of the exact version it picks, so a newer
   * version never replaces it behind the person's back.
   */
  setPlanFrom(a: Record<string, unknown>, o: { files: boolean; by: string }): void {
    const plan = this.plan()
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined)
    const relOf = (abs: string) => {
      const rel = relative(this.folder, abs)
      return rel.startsWith('..') || isAbsolute(rel) ? abs : rel.split(sep).join('/')
    }
    const asset = (slot: string, version: unknown, kinds: RegExp, what: string) => {
      const e = this.pickAsset(slot, num(version))
      if (!e) throw new Error(`nothing on the shelf called "${slot}"${num(version) ? ` in version ${num(version)}` : ''}; find lists what is there`)
      if (!kinds.test(e.file)) throw new Error(`"${slot}" is ${e.kind}, not ${what}`)
      return relOf(e.file)
    }
    const local = (f: string, kinds: RegExp, what: string) => {
      if (!o.files) throw new Error('name shelf assets by slot; files on your host are not on this computer: publish them first')
      const abs = isAbsolute(f) ? f : join(this.folder, f)
      if (!existsSync(abs) || !kinds.test(abs)) throw new Error(`${f} is not ${what} in this folder`)
      return relOf(abs)
    }
    if (a.scenes !== undefined) {
      if (!Array.isArray(a.scenes) || a.scenes.length > 400) throw new Error('scenes is a list of at most 400 scenes')
      const seen = new Set<string>()
      plan.scenes = a.scenes.map((raw, i) => {
        const x = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
        const id = typeof x.id === 'string' ? x.id.trim() : ''
        if (!/^[\w-]{1,64}$/.test(id)) throw new Error(`scene ${i + 1}: id is 1 to 64 letters, digits, - or _`)
        if (seen.has(id)) throw new Error(`scene ${id} is in the plan twice`)
        seen.add(id)
        const file = typeof x.asset === 'string' && x.asset ? asset(x.asset, x.version, CLIP, 'a clip') : typeof x.file === 'string' && x.file ? local(x.file, CLIP, 'a clip') : undefined
        if (!file && !o.files) throw new Error(`scene ${id}: name its clip with asset (a shelf slot)`)
        const inF = num(x.in)
        const outF = num(x.out)
        if (inF !== undefined && outF !== undefined && outF <= inF) throw new Error(`scene ${id}: out must come after in`)
        return { id, ...(file ? { file } : {}), ...(inF !== undefined ? { in: inF } : {}), ...(outF !== undefined ? { out: outF } : {}), ...(num(x.xfadeIn) ? { xfadeIn: num(x.xfadeIn) } : {}) }
      })
    }
    if (a.music !== undefined) {
      const m = a.music
      if (m === null || m === '') plan.music = null
      else if (typeof m !== 'string') throw new Error('music is a shelf slot, a file, or null')
      else {
        const byShelf = this.s.shelf.some(e => e.slot === m || e.title === m)
        plan.music = byShelf || !o.files ? asset(m, undefined, AUDIO_FILE, 'audio') : local(m, AUDIO_FILE, 'audio')
      }
    }
    if (a.musicIn !== undefined) {
      const n = Number(a.musicIn)
      if (!Number.isFinite(n) || n < 0) throw new Error('musicIn is seconds into the song, 0 or more')
      if (n > 0) plan.musicIn = Math.round(n * 1000) / 1000
      else delete plan.musicIn
    }
    if (typeof a.page === 'string' && o.files) plan.page = a.page
    this.log(`${o.by} changed the Cut's plan`)
    this.setPlan(plan)
  }

  private sourceAnchor(abs: string, from: number, to: number, scene?: string): NonNullable<Anchor['source']> {
    const file = planPath(this.folder, abs)
    const src = this.sources().find(x => x.file === file)
    const r = (n: number) => Math.round(Math.max(0, n) * 1000) / 1000
    const usedBy = (src?.uses ?? []).filter(u => u.from_s < Math.max(to, from + 0.001) && u.to_s > from).map(u => u.scene)
    return { file, name: src?.name ?? basename(abs), ...(src?.asset ? { asset: { slot: src.asset.slot, version: src.asset.version } } : {}), from_s: r(from), to_s: r(to), used_by: usedBy, ...(scene ? { scene } : {}) }
  }

  /** Puts clips at the end of the Cut's plan, in the order given, one scene each. */
  addClips(files: string[]): string[] {
    const plan = this.plan()
    const taken = new Set(plan.scenes.map(x => x.id))
    const added: string[] = []
    for (const f of files.filter(x => CLIP.test(x))) {
      const base = basename(f).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'clip'
      let id = base
      for (let i = 2; taken.has(id); i++) id = `${base}-${i}`
      taken.add(id)
      const rel = relative(this.folder, f)
      plan.scenes.push({ id, file: rel.startsWith('..') || isAbsolute(rel) ? f : rel.split(sep).join('/') })
      added.push(id)
    }
    if (added.length) {
      this.log(`added ${added.length} clip${added.length > 1 ? 's' : ''} to the Cut`)
      this.setPlan(plan)
    }
    return added
  }

  setMusic(file: string | null): void {
    const plan = this.plan()
    const rel = file ? relative(this.folder, file) : null
    plan.music = file && rel ? (rel.startsWith('..') || isAbsolute(rel) ? file : rel.split(sep).join('/')) : null
    this.log(plan.music ? `music: ${basename(file!)}` : 'no music')
    this.setPlan(plan)
  }

  configure(o: { title?: string; sceneUrl?: string }): void {
    if (o.title) this.s.title = o.title
    if (o.sceneUrl) {
      this.s.sceneUrl = o.sceneUrl
      this.s.stage.scene = sceneOf(o.sceneUrl) ?? this.s.stage.scene
    }
    this.rescan()
    this.push()
  }

  close(): void {
    this.closed = true
    this.watcher?.close()
    if (this.settleTimer) clearTimeout(this.settleTimer)
    if (this.pushTimer) {
      clearTimeout(this.pushTimer)
      this.save()
    }
  }

  // ---- scene versions: a version is a distinct content of the scene's own file plus every file the scenes share

  sceneUrl(id: string): string {
    try {
      const u = new URL(this.s.sceneUrl)
      if (u.searchParams.has('scene') && !u.searchParams.has('s')) u.searchParams.set('scene', id)
      else u.searchParams.set('s', id)
      return u.toString()
    } catch {
      return this.s.sceneUrl
    }
  }

  private walk(dir: string, out: string[] = []): string[] {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return out
    }
    for (const e of entries) {
      if (e.isDirectory() ? IGNORED_DIR.test(e.name) : IGNORED_FILE.test(e.name)) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) this.walk(p, out)
      else if (e.isFile()) out.push(p)
    }
    return out
  }

  /** A file's content hash, read again only when its time or size changed. */
  private sum(f: string): string | null {
    try {
      const st = statSync(f)
      const c = this.fileHash.get(f)
      if (c && c[0] === st.mtimeMs && c[1] === st.size) return c[2]
      const h = createHash('sha1').update(readFileSync(f)).digest('hex')
      this.fileHash.set(f, [st.mtimeMs, st.size, h])
      return h
    } catch {
      return null // gone while scanning
    }
  }

  /**
   * A clip's content hash, read in chunks off the main thread's way: a generated shot or footage file can be
   * hundreds of MB. Null until it's read; the read finishing scans again, and that gives the clip its version.
   */
  private clipSum(f: string): string | null {
    let st
    try {
      st = statSync(f)
    } catch {
      return null
    }
    const c = this.fileHash.get(f)
    if (c && c[0] === st.mtimeMs && c[1] === st.size) return c[2]
    if (this.hashing.has(f)) return null
    // the file's generation: a replacement keeps neither its inode nor, on a preserved or coarse mtime, a new time
    const gen = `${st.mtimeMs}:${st.size}:${st.ino}`
    const u = this.unreadable.get(f)
    if (u && u.gen === gen && Date.now() < u.at) return null
    this.hashing.add(f)
    const h = createHash('sha1')
    createReadStream(f)
      .on('data', b => h.update(b))
      .on('error', e => {
        // a clip still being written (busy on Windows) or briefly unreadable: say so once and read it again,
        // 3 s later, then less and less often (up to a minute) for a file that stays unreadable; at once if it changes
        this.hashing.delete(f)
        if (this.closed) return
        const prev = this.unreadable.get(f)
        const n = prev && prev.gen === gen ? prev.n + 1 : 1 // a new generation of the file starts over
        if (n === 1) this.log(`can't read ${basename(f)} yet: ${e.message}`)
        const wait = Math.min(60_000, 3000 * 2 ** (n - 1))
        this.unreadable.set(f, { n, at: Date.now() + wait, gen })
        setTimeout(() => !this.closed && this.rescan(), wait).unref?.()
      })
      .on('end', () => {
        this.hashing.delete(f)
        this.unreadable.delete(f)
        if (this.closed) return
        this.fileHash.set(f, [st.mtimeMs, st.size, h.digest('hex')])
        this.rescan()
      })
    return null
  }

  /** A clip's version: its content at the production's frame size. */
  private clipVersion(sum: string): string {
    return createHash('sha1').update(`${this.s.stage.w}x${this.s.stage.h} clip ${sum}`).digest('hex').slice(0, 12)
  }

  /** The version of the file a clip scene names now, if it has been read; null while it's read or missing. */
  private clipNow(id: string): string | null {
    const f = this.clipFile(id)
    const c = f ? this.fileHash.get(f) : undefined
    if (!f || !c) return null
    try {
      const st = statSync(f)
      return c[0] === st.mtimeMs && c[1] === st.size ? this.clipVersion(c[2]) : null
    } catch {
      return null
    }
  }

  private hashes(plan: Plan = this.plan()): Record<string, string> {
    const all = [...new Set([...plan.scenes.map(s => s.id), this.s.stage.scene].filter((x): x is string => !!x))]
    const out: Record<string, string> = {}
    // a clip scene is its file at the production's frame size; its picture is the whole of it
    // a scene taken out of the plan says so again if it comes back still missing
    for (const id of [...this.missingClips.keys()]) {
      if (!all.includes(id) || !this.isClip(id, plan)) this.missingClips.delete(id)
    }
    for (const id of all.filter(x => this.isClip(x, plan))) {
      const f = this.clipFile(id, plan)
      // a plan naming a file that isn't there (or isn't a video) says so once per file, rather than the scene just never appearing
      const named = plan.scenes.find(x => x.id === id)?.file ?? ''
      if (!f) {
        if (this.missingClips.get(id) !== named) {
          this.log(`${id}: no video file at ${named}`)
          this.missingClips.set(id, named)
        }
      } else this.missingClips.delete(id)
      const h = f && this.clipSum(f)
      if (h) out[id] = this.clipVersion(h)
    }
    const ids = all.filter(x => !this.isClip(x, plan))
    if (!ids.length) return out
    // video and sound files are no part of a scene written in code: clips, takes, the music (a folder of generated takes would make every save hash gigabytes)
    const files = this.walk(this.folder)
      .filter(f => !CLIP.test(f) && !AUDIO.test(extname(f).slice(1).toLowerCase()))
      .sort()
    const sums: Record<string, string> = {}
    for (const f of files) {
      const h = this.sum(f)
      if (h) sums[f] = h
    }
    const own = (id: string) => files.find(f => (f.includes(`${sep}scenes${sep}`) || f.includes('/scenes/')) && basename(f).replace(/\.[jt]sx?$/, '') === id)
    const owned = new Set(ids.map(own).filter(Boolean))
    for (const id of ids) {
      // the frame size is part of what a render shows
      const h = createHash('sha1').update(`${this.s.stage.w}x${this.s.stage.h}`)
      for (const f of files) if (sums[f] && (!owned.has(f) || f === own(id))) h.update(relative(this.folder, f) + sums[f])
      out[id] = h.digest('hex').slice(0, 12)
    }
    return out
  }

  rescan(): void {
    let changed = false
    this.media = this.walk(this.folder).filter(f => VIDEO_FILE.test(f) || SOURCE_AUDIO.test(f))
    void this.probeSources()
    const plan = this.plan()
    // a new mix saved over the music file is a new Working Cut
    const music = musicStamp(this.musicFile(plan))
    if (this.musicSeen !== null && music !== this.musicSeen) {
      this.log('the music changed')
      void this.rebuild('working').catch(e => this.log('Working Cut failed: ' + (e as Error).message))
    }
    this.musicSeen = music
    for (const [id, h] of Object.entries(this.hashes(plan))) {
      const sc = (this.s.scenes[id] ||= { id, hash: '', version: 0, renders: [], approved: null, error: null, versionAt: 0 })
      if (sc.hash !== h) {
        // a first version nobody has seen rendered yet just takes the newer files
        const unseen = sc.version === 1 && !sc.renders.length
        sc.hash = h
        if (!unseen) sc.version++
        sc.error = null
        sc.versionAt = this.now()
        changed = true
        if (sc.version > 1 && !unseen) this.log(`${id}: version ${sc.version}`)
        this.enqueue(id)
      }
    }
    // a clip dropped from the queue while its new file was read, whose bytes turned out the same, has a version but no
    // render and nothing changed to queue it again
    for (const p of plan.scenes) {
      const sc = this.s.scenes[p.id]
      if (this.isClip(p.id, plan) && sc?.hash && !sc.error && !sc.renders.some(r => r.hash === sc.hash) && this.job?.id !== p.id && !this.queue.includes(p.id)) {
        this.enqueue(p.id)
        // the window draws the queue: a clip put back in it is news even when no version changed
        changed = true
      }
    }
    if (changed) this.push()
  }

  private startWatch(): void {
    let t: ReturnType<typeof setTimeout> | null = null
    try {
      let p: ReturnType<typeof setTimeout> | null = null
      let b: ReturnType<typeof setTimeout> | null = null
      this.watcher = watch(this.folder, { recursive: true }, (_ev, f) => {
        const name = String(f ?? '')
        if (name.replace(/\\/g, '/') === `${DATA_DIR}/cut.json`) {
          if (p) clearTimeout(p)
          p = setTimeout(() => this.planChanged(), 150)
          return
        }
        // an agent on this computer may write the Board's file itself: the window shows it
        if (name.replace(/\\/g, '/') === `${DATA_DIR}/board.json`) {
          if (b) clearTimeout(b)
          b = setTimeout(() => this.push(), 150)
          return
        }
        if (/node_modules|[\\/]\.git|\.vite|\.conduit-studio|\.(log|jsonl|tmp)$/.test(name) || name.startsWith(DATA_DIR)) return
        if (t) clearTimeout(t)
        t = setTimeout(() => this.rescan(), 150)
      })
    } catch (e) {
      this.log(`can't watch the folder: ${(e as Error).message}`)
    }
  }

  // ---- renders: one at a time, the Stage's scene first; a render made stale by a newer save is dropped and redone

  enqueue(id: string): void {
    if (!this.plan().scenes.some(s => s.id === id)) return
    // a clip still being read has no version yet, and a clip whose file changed keeps its old one until the
    // new file is read: rendering then would put the new footage under the old version. The scan that gives it one queues it.
    if (!this.s.scenes[id]?.hash) return
    if (this.isClip(id) && this.clipNow(id) !== this.s.scenes[id].hash) return
    if (!this.queue.includes(id)) this.queue.push(id)
    const st = this.s.stage.scene
    this.queue.sort((a, b) => Number(b === st) - Number(a === st))
    void this.kick()
  }

  /** Starts rendering everything in the plan that has no render of its current files. */
  start(): void {
    this.planChanged()
    void this.rebuild('approved').catch(() => {})
  }

  private async kick(): Promise<void> {
    if (this.job || !this.queue.length || this.closed) return
    const tools = this.deps.tools()
    if (!tools) return
    const id = this.queue.shift()!
    // checked again here: a clip queued before its file was swapped would otherwise render the new footage under
    // the old version; the read of the new file queues it again with its own version
    if (!this.s.scenes[id]?.hash || (this.isClip(id) && this.clipNow(id) !== this.s.scenes[id].hash)) return void this.kick()
    const job = (this.job = { id, progress: 0 })
    const sc = this.s.scenes[id]
    const hash = sc.hash
    const t0 = this.now()
    const out = join(this.data, 'renders', `${id}-${hash}.mp4`)
    const url = this.sceneUrl(id)
    this.push()
    try {
      const had = sc.renders.find(r => r.hash === hash)
      if (had && had === sc.renders.at(-1)) had.version = sc.version
      else if (had) {
        sc.renders = [...sc.renders.filter(r => r !== had), { ...had, version: sc.version }]
        sc.error = null
        this.log(`${id} v${sc.version} is the same as an earlier render, reused`)
      } else {
        const clip = this.isClip(id) ? this.clipFile(id) : null
        if (this.isClip(id) && !clip) throw new Error(`no clip file at ${this.plan().scenes.find(x => x.id === id)?.file}`)
        const r = existsSync(out)
          ? { frames: await probeFrames(tools, out) }
          : clip
            ? { frames: await conform(tools, clip, out, this.s.stage) }
            : await this.deps.renderer.render(url, out, {
              tools,
              size: this.s.stage,
              isStale: () => this.s.scenes[id].hash !== hash || this.sceneUrl(id) !== url || this.closed,
              onProgress: p => {
                job.progress = p
                this.push()
              }
            })
        if ('size' in r) {
          // the scene says its frame is another size: that changes every render, this one included
          this.setStage(r.size)
          this.enqueue(id)
        } else if ('stale' in r && r.stale) {
          this.log(`${id}: newer save while rendering, starting again`)
          this.enqueue(id)
        } else {
          sc.renders.push({ hash, version: sc.version, file: out, frames: (r as { frames: number }).frames, at: this.now() })
          sc.error = null
          this.log(`${id} v${sc.version} ${clip ? 'prepared' : 'rendered'} in ${((this.now() - t0) / 1000).toFixed(1)} s`)
          this.prune(sc)
        }
      }
    } catch (e) {
      if (this.sceneUrl(id) !== url) this.enqueue(id)
      else if (this.s.scenes[id].hash === hash) {
        sc.error = String((e as Error).message || e).slice(0, 300)
        this.log(`${id} v${sc.version} did not render: ${sc.error}`)
      }
    }
    this.job = null
    this.push()
    // the next render starts at once; Cut rebuilds run beside it and fold together (one at a time, the newest wins),
    // so a production of many clips isn't held up by a growing Cut being assembled after each one
    void this.kick()
    void this.rebuild('working').catch(e => this.log('Working Cut failed: ' + (e as Error).message))
  }

  /** Keeps the last four renders of a scene, its approved one and any a saved pass uses. */
  private prune(sc: SceneState): void {
    const keep = new Set([sc.approved, ...this.s.passes.flatMap(p => p.items.filter(i => i.id === sc.id).map(i => i.hash))])
    const drop = sc.renders.slice(0, -4).filter(r => !keep.has(r.hash))
    sc.renders = sc.renders.filter(r => !drop.includes(r))
    for (const r of drop) rmSync(r.file, { force: true })
  }

  // ---- the three Cuts

  private items(kind: 'working' | 'approved'): { out: (CutItem & { file: string })[]; missing: string[] } {
    const out: (CutItem & { file: string })[] = []
    const missing: string[] = []
    for (const p of this.plan().scenes) {
      const sc = this.s.scenes[p.id]
      const r = kind === 'working' ? sc?.renders.at(-1) : sc?.renders.find(x => x.hash === sc.approved)
      if (!r) {
        missing.push(p.id)
        continue
      }
      const a = Math.max(0, p.in || 0)
      const b = Math.min(r.frames, p.out ?? r.frames)
      const behind = kind === 'working' && sc.hash !== r.hash
      out.push({ id: p.id, hash: r.hash, version: r.version, file: r.file, in: a, out: b, xfadeIn: out.length ? p.xfadeIn || 0 : 0, behind, broken: behind && !!sc.error })
    }
    return { out, missing }
  }

  /** One rebuild per Cut at a time; a request while one runs reruns it after, so the newest state always wins. */
  rebuild(kind: 'working' | 'approved'): Promise<void> {
    const b = (this.building[kind] ||= { run: null, again: false })
    if (b.run) {
      b.again = true
      return b.run
    }
    b.run = (async () => {
      try {
        do {
          b.again = false
          await this.rebuildOnce(kind)
        } while (b.again)
      } finally {
        b.run = null
      }
    })()
    return b.run
  }

  private async rebuildOnce(kind: 'working' | 'approved'): Promise<void> {
    const tools = this.deps.tools()
    const { out, missing } = this.items(kind)
    if (!out.length || !tools) {
      this.s.cuts[kind] = { items: [], missing, at: this.now() }
      return this.push()
    }
    const t0 = this.now()
    const a = await assemble(tools, join(this.data, 'parts'), join(this.data, 'cuts'), out, this.musicFile(), this.plan().musicIn ?? 0)
    const prev = this.s.cuts[kind]
    this.s.cuts[kind] = {
      key: a.key,
      file: a.file,
      frames: a.frames,
      starts: a.starts,
      items: out.map(({ file: _f, ...i }) => i),
      missing,
      at: prev?.key === a.key ? prev.at : this.now()
    }
    if (!a.reused) this.log(`${kind === 'working' ? 'Working' : 'Approved'} Cut assembled in ${((this.now() - t0) / 1000).toFixed(1)} s (${a.reencoded} of ${a.parts} pieces re-encoded)`)
    this.push()
  }

  cutById(id: string | undefined): CutState | Pass | undefined {
    return id === 'working' || id === 'approved' ? this.s.cuts[id] : this.s.passes.find(p => p.id === id)
  }

  private cutName(id: string): string {
    return id === 'working' ? 'the Working Cut' : id === 'approved' ? 'the Approved Cut' : (this.s.passes.find(p => p.id === id)?.name ?? id)
  }

  approveScene(id: string, hash: string): boolean {
    const sc = this.s.scenes[id]
    const r = sc?.renders.find(x => x.hash === hash)
    if (!r) return false
    sc.approved = hash
    this.log(`approved ${id} v${r.version}`)
    this.push()
    void this.rebuild('approved').catch(e => this.log('Approved Cut failed: ' + (e as Error).message))
    return true
  }

  savePass(name: string): Pass | null {
    const w = this.s.cuts.working
    if (!w?.items?.length) return null
    const id = `P-${++this.s.seq.pass}`
    const p: Pass = { ...w, id, name: name || `Pass ${this.s.seq.pass}`, at: this.now() }
    this.s.passes.push(p)
    this.log(`saved ${p.name}`)
    this.push()
    return p
  }

  async peaksOf(cutId: string): Promise<number[]> {
    const c = this.cutById(cutId)
    const tools = this.deps.tools()
    if (!c?.file || !c.key || !tools) return []
    if (!this.peakCache.has(c.key)) this.peakCache.set(c.key, peaks(tools, c.file, c.frames ?? 0).catch(() => []))
    return this.peakCache.get(c.key)!
  }

  // ---- frames

  private keepFrame(buf: Buffer, ext = '.png'): string {
    const sha = createHash('sha1').update(buf).digest('hex').slice(0, 12)
    const f = join(this.data, 'frames', sha + ext)
    if (!existsSync(f)) writeFileSync(f, buf)
    return f
  }

  async holdFrame(t: number): Promise<{ frame: string; version: number | undefined }> {
    const [buf] = await this.shots(this.s.stage.scene, [t], {})
    return { frame: this.keepFrame(buf), version: this.s.scenes[this.s.stage.scene ?? '']?.version }
  }

  private async cutFrame(c: CutState, f: number, tag: string): Promise<string> {
    const tools = this.deps.tools()
    if (!tools || !c.file) throw new Error('that Cut is not ready')
    const tmp = join(this.data, 'frames', `tmp-${tag}.png`)
    const file = this.keepFrame(readFileSync(await frameOf(tools, c.file, f, tmp)))
    rmSync(tmp, { force: true })
    return file
  }

  /** After a fix: the note's moment, the edges of the tweens near it and a few frames either side, as they look now. */
  private async checkFrames(n: Note): Promise<Image[]> {
    if (n.t == null || !n.scene) return []
    const dur = this.s.stage.dur || 1e9
    const snap = (x: number) => Math.max(0, Math.min(dur - 1 / STUDIO_FPS, Math.round(x * STUDIO_FPS) / STUDIO_FPS))
    const ts = [n.t]
    for (const [a, b] of n.moves || n.inside?.flatMap(i => i.moves) || []) if (b >= n.t - 1.5 && a <= n.t + 1.5) ts.push(a, b)
    ts.push(n.t - 10 / STUDIO_FPS, n.t + 10 / STUDIO_FPS)
    const uniq = [...new Set(ts.map(snap))].sort((x, y) => x - y).slice(0, 5)
    const shots = await this.shots(n.scene, uniq, { box: n.box, scale: 0.5, jpeg: true })
    return uniq.map((t, i) => ({
      caption: `now, ${t.toFixed(2)} s (frame ${Math.round(t * STUDIO_FPS)})${t === snap(n.t!) ? ' = the frame of the note' : ''}`,
      b64: shots[i].toString('base64'),
      mime: 'image/jpeg'
    }))
  }

  private image(file: string | null | undefined, caption: string): Image[] {
    if (!file) return []
    try {
      return [{ caption, b64: readFileSync(file).toString('base64'), mime: /\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png' }]
    } catch {
      return []
    }
  }

  private noteImages(n: Note): Image[] {
    return [
      ...this.image(n.frame, `${n.id}: the frame ${this.person} saw (${describeAnchor(n)})${n.frame2 ? ', first frame of the range' : ''}${n.box ? ', the region outlined in red' : ''}`),
      ...this.image(n.frame2, `${n.id}: last frame of the range`)
    ]
  }

  // ---- changes: decisions collected anywhere in the production and sent together, or at once

  pins(): Change[] {
    return this.s.changes.filter(c => c.kind === 'keep' && c.status === 'kept')
  }

  async addChange(b: {
    where: 'stage' | 'cut' | 'shelf' | 'source' | 'board'
    kind?: ChangeKind
    /** where 'board': the beat's id. */
    beat?: string
    /** where 'source': the source's file as the sources list writes it, the seconds picked, and the scene it is for. */
    source?: string
    seconds?: [number, number]
    scene?: string
    text?: string
    t?: number
    box?: number[] | null
    object?: string | null
    moves?: number[][] | null
    inside?: Anchor['inside']
    cut?: string
    frame?: number
    range?: [number, number] | null
    track?: Track
    asset?: string
    now?: boolean
    to?: string
  }): Promise<Change> {
    const kind = b.kind ?? 'change'
    const ch: Change = { id: `C-${++this.s.seq.change}`, kind, text: (b.text ?? '').trim(), created: this.now(), status: statusFor(kind), track: b.track ?? 'picture' }
    if (b.where === 'cut') {
      const c = this.cutById(b.cut)
      if (!c?.starts || !c.file) throw new Error('that Cut is not ready')
      let f0 = b.range?.[0] ?? b.frame ?? 0
      let f1 = b.range?.[1] ?? f0
      if (f1 < f0) [f0, f1] = [f1, f0]
      const parts = scenePartsOf(c, f0, f1)
      // the scene the range is mostly in names the change: a crossfade's few frames of the shot before shouldn't
      const first = parts.reduce<(typeof parts)[number] | undefined>((m, p) => (!m || p.to_frame - p.from_frame > m.to_frame - m.from_frame ? p : m), undefined)
      Object.assign(ch, {
        seenIn: this.cutName(b.cut!),
        cut: b.cut,
        cutKey: c.key,
        cutFrames: [f0, f1],
        sceneParts: parts,
        scene: first?.scene,
        sceneVersion: first?.version,
        t: (first?.from_frame ?? 0) / STUDIO_FPS
      })
      ch.frame = await this.cutFrame(c, f0, ch.id + 'a')
      if (f1 > f0) ch.frame2 = await this.cutFrame(c, f1, ch.id + 'b')
      if (ch.track === 'music') {
        ch.musicRange = [+(f0 / STUDIO_FPS).toFixed(3), +((f1 + 1) / STUDIO_FPS).toFixed(3)]
        ch.musicFile = this.musicFile()
        // and where that is in the song itself, which may be cut in later than its start
        const plan = this.plan()
        if (plan.music) {
          const at = plan.musicIn ?? 0
          ch.source = this.sourceAnchor(absOf(this.folder, plan.music), at + ch.musicRange[0], at + ch.musicRange[1])
        }
      }
    } else if (b.where === 'source') {
      const abs = b.source ? this.sourceForWindow(b.source) : null
      if (!abs) throw new Error('that source is no longer in the production')
      let [s0, s1] = b.seconds ?? [b.t ?? 0, b.t ?? 0]
      if (s1 < s0) [s0, s1] = [s1, s0]
      const scene = b.scene && this.plan().scenes.some(x => x.id === b.scene) ? b.scene : undefined
      Object.assign(ch, { seenIn: 'the sources', track: VIDEO_FILE.test(abs) ? 'picture' : 'music', source: this.sourceAnchor(abs, s0, s1, scene), scene })
      const tools = this.deps.tools()
      if (tools && VIDEO_FILE.test(abs)) {
        const shots = await clipFrames(tools, abs, s1 > s0 ? [s0, s1] : [s0], { size: this.s.stage, jpeg: true }).catch(() => [])
        ch.frame = shots[0] ? this.keepFrame(shots[0], '.jpg') : null
        if (shots[1]) ch.frame2 = this.keepFrame(shots[1], '.jpg')
      }
    } else if (b.where === 'board') {
      const beat = this.board().find(x => x.id === b.beat)
      if (!beat) throw new Error('that beat is no longer on the Board')
      const sc = beat.scene ? this.s.scenes[beat.scene] : undefined
      Object.assign(ch, { seenIn: 'the Board', beat: { id: beat.id, title: beat.title }, scene: sc ? beat.scene : undefined, sceneVersion: sc?.version })
      // what the beat looks like now: the middle of its scene's newest render, else its first picture from the shelf
      const r = sc?.renders.at(-1)
      const tools = this.deps.tools()
      if (r && tools) {
        const [shot] = await clipFrames(tools, r.file, [r.frames / STUDIO_FPS / 2], { size: this.s.stage, jpeg: true }).catch(() => [])
        if (shot) ch.frame = this.keepFrame(shot, '.jpg')
      }
      if (!ch.frame) {
        const ref = beat.refs?.map(slot => this.s.shelf.filter(x => x.slot === slot).at(-1)).find(x => x && PICTURE.test(x.file))
        if (ref) ch.frame = ref.file
      }
    } else if (b.where === 'shelf') {
      const e = this.s.shelf.find(x => x.id === b.asset)
      if (!e) throw new Error('no such asset on the shelf')
      Object.assign(ch, {
        seenIn: 'the shelf',
        track: b.track ?? (AUDIO.test(e.kind) ? 'music' : 'picture'),
        asset: { id: e.id, slot: e.slot, title: e.title, version: e.version, kind: e.kind, by: e.by },
        frame: PICTURE.test(e.file) ? e.file : null
      })
    } else {
      const sc = this.s.stage.scene ?? undefined
      const [buf] = await this.shots(sc, [b.t ?? 0], { box: b.box })
      Object.assign(ch, {
        seenIn: 'the live Stage',
        scene: sc,
        sceneVersion: sc ? this.s.scenes[sc]?.version : undefined,
        sceneHash: sc ? this.s.scenes[sc]?.hash : undefined,
        t: b.t ?? 0,
        box: b.box ?? null,
        object: b.object ?? null,
        moves: b.moves ?? null,
        inside: b.inside ?? null,
        frame: this.keepFrame(buf)
      })
    }
    this.s.changes.unshift(ch)
    this.log(ch.kind === 'keep' ? `pinned ${describeAnchor(ch)}` : ch.kind === 'look' ? `parked ${describeAnchor(ch)}` : `change ${ch.id} added: ${describeAnchor(ch)}`)
    if (b.now && ch.kind === 'change' && ch.text) await this.submit([ch.id], b.to ?? null)
    this.push()
    return ch
  }

  editChange(id: string, o: { text?: string; kind?: ChangeKind }): Change | null {
    const c = this.s.changes.find(x => x.id === id)
    if (!c || c.status === 'sent') return null
    if (o.text !== undefined) c.text = o.text
    if (o.kind) {
      c.kind = o.kind
      c.status = statusFor(o.kind)
    }
    this.push()
    return c
  }

  removeChange(id: string): void {
    const c = this.s.changes.find(x => x.id === id)
    if (!c || c.status === 'sent') return
    this.s.changes = this.s.changes.filter(x => x !== c)
    if (c.kind === 'keep') this.log(`unpinned ${describeAnchor(c)}`)
    this.push()
  }

  /** Sends the given drafts (default: all with words) as one batch: one note each, one poke for all. */
  async submit(ids: string[] | null, to: string | null): Promise<string | null> {
    const list = this.s.changes.filter(c => (!ids || ids.includes(c.id)) && c.kind === 'change' && c.status === 'draft' && c.text.trim())
    if (!list.length) return null
    const batch = `B-${++this.s.seq.batch}`
    const notes: Note[] = []
    for (const ch of [...list].reverse()) {
      const { id, kind: _k, status: _s, created: _c, text, note: _n, batch: _b, ...anchor } = ch
      const n: Note = { ...anchor, id: `N-${++this.s.seq.note}`, batch, change: id, text, to, created: this.now(), status: 'sent' }
      this.s.notes.unshift(n)
      ch.status = 'sent'
      ch.note = n.id
      ch.batch = batch
      notes.push(n)
    }
    this.log(`${batch} sent: ${notes.length} change${notes.length > 1 ? 's' : ''}`)
    await this.deliver(notes)
    this.push()
    return batch
  }

  private async deliver(ns: Note[]): Promise<void> {
    const n = ns[0]
    if (!n) return
    const set = (d: string) => ns.forEach(x => (x.delivery = d))
    const a = n.to ? this.s.agents[n.to] : undefined
    if (!a) return set('waiting for an agent to be picked')
    const caps = this.deps.reach.capabilities(a)
    if (caps.gone) return set(`waiting: ${a.name}'s session ended; it goes to the next ${a.name} that joins`)
    const [notes, ack] = a.kind === 'hermes' ? ['conduit_studio with action notes', 'action ack'] : ['studio_notes', 'studio_ack']
    const text = `Conduit Studio: ${this.person} sent ${ns.length} change${ns.length > 1 ? 's' : ''} together on "${this.s.title}" (${n.batch}): ${ns
      .map(x => `${x.id} "${x.text.slice(0, 90)}"`)
      .join('; ')}. Call ${notes} to get them with their frames, exact ranges and what is pinned. Treat them as one set: work out how they affect each other first, then make them, keep everything pinned, and close each with ${ack}.${this.stillOpen(a.id, ns)}`
    if (caps.live) {
      const r = await this.deps.reach.poke(a, text)
      ns.forEach(x => (x.pokes = (x.pokes || 0) + 1))
      set(r.ok ? 'sent to the session' : `queued (${r.why}); the agent gets it when it next checks`)
    } else set(`queued: ${caps.why || `${a.name} gets it when it next checks`}`)
    this.log(`${n.batch} to ${a.name}: ${n.delivery}`)
  }

  /** Notes sent to this agent earlier and never closed (a poke that didn't reach it, say): named too, so none is left open. */
  private stillOpen(agentId: string, ns: Note[]): string {
    const sent = new Set(ns.map(x => x.id))
    const older = this.s.notes.filter(x => x.to === agentId && x.status !== 'done' && !sent.has(x.id)).reverse()
    if (!older.length) return ''
    return ` Still open from before: ${older.map(x => `${x.id} "${x.text.slice(0, 60)}"`).join('; ')}. The same call returns them; close each once it is handled.`
  }

  /** One more poke for a batch nobody opened in two minutes while its agent sat idle. */
  async repoke(): Promise<void> {
    const seen = new Set<string>()
    for (const n of this.s.notes) {
      if (n.status !== 'sent' || n.opened || (n.pokes || 0) >= 2 || this.now() - n.created < 120_000 || !n.batch || seen.has(n.batch)) continue
      seen.add(n.batch)
      const a = n.to ? this.s.agents[n.to] : undefined
      if (!a || this.agentState(a) !== 'waiting') continue
      await this.deliver(this.s.notes.filter(x => x.batch === n.batch && !x.opened))
      this.push()
    }
  }

  reassign(noteId: string, to: string): void {
    const n = this.s.notes.find(x => x.id === noteId)
    if (!n || n.status === 'done') return
    const group = n.batch ? this.s.notes.filter(x => x.batch === n.batch && x.status !== 'done') : [n]
    for (const x of group) x.to = to
    void this.deliver(group).then(() => this.push())
  }

  // ---- shelf

  approveAsset(id: string): void {
    const e = this.s.shelf.find(x => x.id === id)
    if (!e) return
    for (const x of this.s.shelf) if (x.slot === e.slot) x.approved = false
    e.approved = true
    this.log(`approved ${e.title} v${e.version}`)
    this.push()
  }

  /** Puts a file on the shelf; the same bytes again in a slot are no new version. */
  publish(by: string, file: string, o: { title: string; slot?: string; note?: string }): ShelfItem & { unchanged?: boolean } {
    const buf = readFileSync(file)
    const sha = createHash('sha1').update(buf).digest('hex').slice(0, 12)
    const ext = extname(file).toLowerCase() || '.bin'
    const slot = o.slot || o.title
    const same = this.s.shelf.filter(x => x.slot === slot)
    const dup = same.find(x => x.sha === sha)
    if (dup) {
      this.log(`${by} published ${o.title} again: same file as v${dup.version}`)
      return { ...dup, unchanged: true }
    }
    const dest = join(this.data, 'shelf', sha + ext)
    if (!existsSync(dest)) copyFileSync(file, dest)
    const e: ShelfItem = { id: `A-${sha}`, sha, slot, title: o.title, kind: ext.slice(1), note: o.note ?? '', by, version: same.length + 1, approved: false, created: this.now(), file: dest, bytes: buf.length }
    this.s.shelf.unshift(e)
    this.log(`${by} published ${o.title} v${e.version}`)
    this.push()
    return e
  }

  shelfItems(): ShelfItem[] {
    return this.s.shelf
  }

  pickAsset(slot: string, version?: number): ShelfItem | undefined {
    const all = this.s.shelf.filter(e => e.slot === slot || e.title === slot)
    return version ? all.find(e => e.version === version) : (all.find(e => e.approved) ?? [...all].sort((a, b) => b.version - a.version)[0])
  }

  // ---- agents

  agentState(a: Agent): AgentView['state'] {
    const c = this.deps.reach.capabilities(a)
    if (c.gone) return 'gone'
    if (c.busy || this.now() - (a.lastCall || 0) < WORKING_MS) return 'working'
    return this.s.notes.some(n => n.to === a.id && n.status !== 'done') ? 'waiting' : 'idle'
  }

  join(b: { kind: AgentKind; name?: string; sessionId?: string; pid?: number; socket?: string; token?: string; version?: string; cwd?: string; machine?: string; host?: string; profile?: string }): Agent {
    const name = b.name || 'Claude'
    const slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    // a bot is one agent by its profile on its Hermes, whichever chat calls
    const id =
      b.kind === 'claude-code' && b.sessionId
        ? `cc-${b.sessionId.slice(0, 8)}`
        : b.kind === 'codex' && b.sessionId?.startsWith('codex-')
          ? b.sessionId.slice(0, 18)
          : b.kind === 'hermes' && b.profile
          ? `hermes-${slug(b.profile === 'default' ? name : b.profile)}-${createHash('sha1').update(b.host ?? '').digest('hex').slice(0, 4)}`
          : `${b.kind}-${slug(name)}`
    const prev = this.s.agents[id]
    const a: Agent = {
      ...prev,
      id,
      name,
      kind: b.kind,
      sessionId: b.sessionId ?? prev?.sessionId,
      pid: b.pid,
      socket: b.socket,
      token: b.token,
      version: b.version,
      cwd: b.cwd,
      machine: b.machine ?? prev?.machine,
      host: b.host ?? prev?.host,
      profile: b.profile ?? prev?.profile,
      joined: prev?.joined ?? this.now(),
      lastCall: this.now()
    }
    this.s.agents[id] = a
    this.settleLater()
    // open notes of an ended session of the same agent move to this one; nothing else is reassigned
    const moved: Note[] = []
    for (const [oid, o] of Object.entries(this.s.agents)) {
      if (oid === id || o.name !== name || o.kind !== b.kind || !this.deps.reach.capabilities(o).gone) continue
      for (const n of this.s.notes) if (n.to === oid && n.status !== 'done') (n.to = id), moved.push(n)
      delete this.s.agents[oid]
    }
    if (!prev) this.log(`${name} joined (${b.kind}${b.version ? ' ' + b.version : ''}; ${this.deps.reach.capabilities(a).live ? 'changes reach it at once' : 'changes wait until it checks'})`)
    const batches = new Map<string, Note[]>()
    for (const n of moved) batches.set(n.batch ?? n.id, [...(batches.get(n.batch ?? n.id) ?? []), n])
    for (const g of batches.values()) void this.deliver(g)
    this.push()
    return a
  }

  forget(agentId: string): void {
    delete this.s.agents[agentId]
    this.push()
  }

  agentById(agentId: string): Agent | undefined {
    return this.s.agents[agentId]
  }

  /** The agent a Hermes bot is here, by its dashboard and profile, if it joined. */
  hermesAgent(host: string, profile: string): Agent | undefined {
    return Object.values(this.s.agents).find(a => a.kind === 'hermes' && a.host === host && a.profile === profile)
  }

  touch(agentId: string): Agent | undefined {
    const a = this.s.agents[agentId]
    if (a) {
      a.lastCall = this.now()
      this.settleLater()
    }
    return a
  }

  private settleLater(): void {
    if (this.closed) return
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      this.push()
    }, WORKING_MS + 100)
  }

  brief(remote = false): string {
    const pins = this.pins()
    if (remote)
      return [
        `You are working on "${this.s.title}" in Conduit Studio, on ${this.person}'s computer, with conduit_studio. The production and its files stay there; a file reaches it only when you publish it.`,
        `${cap(this.person)} watches each scene on the Stage and the assembled film in the Cut: the Working Cut shows the newest version of every scene, the Approved Cut what they approved.`,
        `The Cut is a plan of scenes in order: read it with action=plan; change it with plan and scenes=[{ "id", "asset": a shelf clip's slot, "version" (optional), "in", "out" (frames at ${STUDIO_FPS} fps), "xfadeIn" (frames) }] and music=a shelf audio slot or null. To add a generated shot or footage, publish the file (action=publish, a slot saying what it is for), then put its slot in the plan. A new take is a new version: publish it to the same slot, then point the scene at it. The plan keeps the version it names, so nothing ${this.person} approved is replaced behind their back.`,
        `${cap(this.person)} sends changes on exact frames, often several at once (a batch): call notes when told changes are waiting, or after finishing a task. The answer has pictures of the frames they mean. Treat a batch as one set of decisions, resolve how they interact yourself, never undo anything under "keep", and close each with ack and one line on what you changed; ack answers with the frames as they look now: check them.`,
        `Find other agents' work with find and copy it here with fetch. sources lists the footage and audio, which stretches the Cut uses and which it leaves out; transcript reads or writes a source's transcript, so ${this.person} can point at lines. board reads or lays out the beats, when ${this.person} wants to plan first. Say what you are doing with status.`,
        pins.length ? `Pinned now: ${pins.map(describeAnchor).join('; ')}.` : ''
      ]
        .filter(Boolean)
        .join(' ')
    return [
      `You are working on "${this.s.title}" in Conduit Studio, in the folder ${this.folder}.`,
      `${cap(this.person)} watches your scene live on the Stage (${this.s.sceneUrl}); every save shows within a second, and Studio renders each saved version into the Working Cut by itself. The Cut's plan is ${join(DATA_DIR, 'cut.json')}: { "page": the scene page's address (your dev server; Studio adds ?s=<scene id>), "scenes": [{ "id", "file" (a video clip, for a scene that is footage or a generated shot rather than code), "in", "out" (frames at ${STUDIO_FPS} fps), "xfadeIn" (frames) }] in order, "music": a file in this folder or null }. Edit it to change the Cut. A new or regenerated clip is a new file: point the scene's "file" at it and Studio shows it as the scene's next version.`,
      `A scene shows on the Stage once its page calls the Studio hook: copy it into the project with studio_kit and call attachStudio({ tl, dur, seek }) after the timeline is built.`,
      `${cap(this.person)} sends changes, often several at once (a batch): call studio_notes when told changes are waiting, or after finishing a task. Treat a batch as one set of decisions, resolve how they interact yourself, never undo anything under "keep", and close each note with studio_ack and one line on what you changed.`,
      `Put finished assets on the shelf with studio_publish; find other agents' work with studio_find and copy it into your project with studio_fetch. studio_sources lists the footage and audio and what the Cut leaves out; studio_transcript reads or writes a source's transcript; studio_board reads or lays out the beats, when ${this.person} wants to plan first.`,
      pins.length ? `Pinned now: ${pins.map(describeAnchor).join('; ')}.` : ''
    ]
      .filter(Boolean)
      .join(' ')
  }

  /** A Cut range's scene parts, each clip's with the file and the seconds of it the range uses (Studio's frames are 30 fps; a clip's own may not be). */
  private withClips(parts: ScenePart[] | undefined): (ScenePart & { clip_file?: string; clip_from_s?: number; clip_to_s?: number })[] | undefined {
    if (!parts) return undefined
    const scenes = this.plan().scenes
    return parts.map(p => {
      const file = scenes.find(x => x.id === p.scene)?.file
      if (!file) return p
      const abs = isAbsolute(file) ? file : join(this.folder, file)
      return { ...p, clip_file: existsSync(abs) ? abs : file, clip_from_s: +(p.from_frame / STUDIO_FPS).toFixed(3), clip_to_s: +((p.to_frame + 1) / STUDIO_FPS).toFixed(3) }
    })
  }

  /** The notes an agent has open, oldest first, with what is pinned and the pictures of both. */

  openNotes(agentId: string) {
    const mine = this.s.notes.filter(n => n.to === agentId && n.status !== 'done').reverse()
    for (const n of mine)
      if (!n.opened) {
        n.opened = this.now()
        n.status = 'opened'
      }
    this.push()
    const pins = this.pins()
    return {
      read_first: mine.some(n => n.batch)
        ? `Notes that share a batch were sent together: ${this.person} decided them as one set. Work out how they affect each other (new music can change where cuts belong; taking out a range moves everything after it) before you change anything, then make them all. Never undo anything under keep.`
        : undefined,
      notes: mine.map(n => ({
        id: n.id,
        batch: n.batch,
        what: describeAnchor(n),
        text: n.text,
        seen_in: n.seenIn ?? 'the live Stage',
        scene: n.scene,
        scene_version_seen: n.sceneVersion,
        time_s: n.t,
        frame: n.t != null ? Math.round(n.t * STUDIO_FPS) : undefined,
        track: n.track,
        cut_frames: n.cutFrames,
        scene_ranges: this.withClips(n.sceneParts),
        music_range_s: n.musicRange,
        music_file: n.musicFile ?? undefined,
        source: n.source ?? undefined,
        asset: n.asset ? { ...n.asset, file: this.s.shelf.find(e => e.id === n.asset!.id)?.file } : undefined,
        object: n.object ?? undefined,
        object_moves_at_s: n.moves ?? undefined,
        region_px: n.box ?? undefined,
        objects_in_region: n.inside ?? undefined,
        ...(this.isClip(n.scene)
          ? { clip_file: this.clipFile(n.scene!) ?? this.plan().scenes.find(x => x.id === n.scene)?.file, clip_time_s: n.t }
          : { scene_url: n.scene ? this.sceneUrl(n.scene) : this.s.sceneUrl })
      })),
      keep: pins.map(c => ({ id: c.id, what: describeAnchor(c), why: c.text || undefined, scene_ranges: this.withClips(c.sceneParts), track: c.track, object: c.object ?? undefined, region_px: c.box ?? undefined, asset: c.asset, source: c.source ?? undefined })),
      images: [
        ...mine.flatMap(n => this.noteImages(n)),
        ...pins.flatMap(c => this.image(c.frame, `${c.id} (keep, do not change): ${describeAnchor(c)}${c.box ? ', the part to keep outlined in red' : ''}`))
      ]
    }
  }

  /** Closes (or with done=false keeps open) a note, and answers with the frames around the change as they look now. */
  async ack(agentId: string, id: string, summary: string, done = true): Promise<{ ok: boolean; already?: boolean; look?: string; images: Image[] } | null> {
    const n = this.s.notes.find(x => x.id === id && x.to === agentId)
    if (!n) return null
    if (n.status === 'done' && done) return { ok: true, already: true, images: [] }
    n.status = done ? 'done' : 'opened'
    n.reply = summary
    n.closed = this.now()
    const a = this.s.agents[agentId]
    if (a && done) a.lastCall = 0
    this.log(`${a?.name ?? 'agent'} answered ${n.id}: ${summary}`)
    this.push()
    let images: Image[] = []
    try {
      images = [...this.noteImages(n).map(i => ({ ...i, caption: 'before: ' + i.caption })), ...(await this.checkFrames(n))]
    } catch (e) {
      this.log(`could not grab check frames for ${n.id}: ${(e as Error).message}`)
    }
    return {
      ok: true,
      look: images.length ? `Compare the frames below with the note. If they don't show the change asked for, say so with studio_ack done=false and fix it; the note reopens.` : undefined,
      images
    }
  }

  setStatus(agentId: string, text: string): void {
    const a = this.s.agents[agentId]
    if (a) a.status = text
    this.push()
  }

  // ---- the Stage

  setStage(o: { scene?: string; w?: number; h?: number; dur?: number }): void {
    if (o.scene && o.scene !== this.s.stage.scene) {
      this.s.stage.scene = o.scene
      if (!this.isClip(o.scene)) this.s.sceneUrl = this.sceneUrl(o.scene)
      this.rescan()
    }
    const resized = (!!o.w && o.w !== this.s.stage.w) || (!!o.h && o.h !== this.s.stage.h)
    if (o.w) this.s.stage.w = o.w
    if (o.h) this.s.stage.h = o.h
    if (o.dur) this.s.stage.dur = o.dur
    if (resized) {
      this.log(`frame size ${this.s.stage.w}×${this.s.stage.h}`)
      this.rescan()
    }
    this.push()
  }

  // ---- what the window draws

  view(files: string, problem: string | null): StudioView {
    return {
      id: this.s.id,
      title: this.s.title,
      folder: this.folder,
      sceneUrl: this.stageUrl(),
      page: this.s.sceneUrl,
      stageScene: this.s.stage.scene,
      scenes: this.s.scenes,
      plan: this.plan(),
      cuts: this.s.cuts,
      passes: this.s.passes,
      notes: this.s.notes.slice(0, 60),
      changes: this.s.changes,
      shelf: this.s.shelf,
      sources: this.sources(),
      board: this.board(),
      agents: Object.values(this.s.agents).map(full => {
        // reachability needs the inbox key; the view never carries it
        const c = this.deps.reach.capabilities(full)
        const { token: _t, ...a } = full
        return { ...a, state: this.agentState(full), live: c.live, why: c.why }
      }),
      log: this.s.log.slice(0, 30),
      queue: [...this.queue],
      rendering: this.job ? { ...this.job } : null,
      files,
      problem
    }
  }

  /** A file of this production the window may load: only under `.conduit-studio`. */
  fileFor(rel: string): string | null {
    const f = resolve(this.data, rel)
    return f.startsWith(this.data + sep) && existsSync(f) ? f : null
  }
}

export const sceneOf = (url: string): string | null => {
  try {
    const u = new URL(url)
    return u.searchParams.get('s') || u.searchParams.get('scene')
  } catch {
    return null
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const MAX_BEATS = 200
const BEAT_REFS = 12
const BEAT_ID_CHARS = 64
const BEAT_TITLE_CHARS = 120
const BEAT_WHAT_CHARS = 2000

/**
 * Beats as an agent or the file gives them: ids unique, text bounded, refs as slot names. An agent's
 * beats that break a limit are refused, saying which; the file's (by === null) keep every beat that
 * is still good, so one bad beat written by hand doesn't empty the Board.
 */
export function cleanBeats(raw: unknown, by: string | null): { beats: Beat[]; problem?: string } {
  if (!Array.isArray(raw)) return { beats: [], problem: 'beats is a list of { id, title, what?, refs?, scene? }' }
  if (raw.length > MAX_BEATS && by !== null) return { beats: [], problem: `at most ${MAX_BEATS} beats` }
  const seen = new Set<string>()
  const beats: Beat[] = []
  // only a file read by hand gets here with more than MAX_BEATS: its first beats are kept, and that's said
  let skipped: string | undefined
  for (const x of (raw as Record<string, unknown>[]).slice(0, MAX_BEATS)) {
    const id = typeof x?.id === 'string' ? x.id.trim() : ''
    const title = typeof x?.title === 'string' ? x.title.trim() : ''
    const scene = typeof x?.scene === 'string' ? x.scene.trim() : ''
    const what = typeof x?.what === 'string' ? x.what.trim() : ''
    const named = Array.isArray(x?.refs) ? x.refs.filter((r): r is string => typeof r === 'string' && !!r.trim()).map(r => r.trim()) : []
    // too long is refused, never cut short behind the agent's back
    const problem =
      !id || !title ? 'each beat needs an id and a title'
      : id.length > BEAT_ID_CHARS ? `${id.slice(0, BEAT_ID_CHARS)}: a beat's id at most ${BEAT_ID_CHARS} characters`
      : title.length > BEAT_TITLE_CHARS ? `${id}: a beat's title at most ${BEAT_TITLE_CHARS} characters`
      : scene.length > BEAT_ID_CHARS ? `${id}: a beat's scene at most ${BEAT_ID_CHARS} characters`
      : what.length > BEAT_WHAT_CHARS ? `${id}: a beat's what at most ${BEAT_WHAT_CHARS} characters`
      : named.length > BEAT_REFS || named.some(r => r.length > BEAT_TITLE_CHARS) ? `${id}: a beat follows at most ${BEAT_REFS} shelf slots, each named in at most ${BEAT_TITLE_CHARS} characters`
      : seen.has(id) ? `two beats are called ${id}`
      : ''
    if (problem) {
      if (by !== null) return { beats: [], problem }
      skipped ??= problem
      continue
    }
    seen.add(id)
    const refs = Array.isArray(x.refs) ? named : undefined
    const prev = by === null && typeof x.by === 'string' ? x.by.slice(0, 64) : undefined
    beats.push({
      id,
      title,
      ...(what ? { what } : {}),
      ...(refs?.length ? { refs } : {}),
      ...(scene ? { scene } : {}),
      ...(by ? { by } : prev ? { by: prev } : {})
    })
  }
  const cut = raw.length > MAX_BEATS ? `kept the first ${MAX_BEATS} of ${raw.length} beats` : undefined
  const problem = [cut, skipped].filter(Boolean).join('; ')
  return problem ? { beats, problem } : { beats }
}
