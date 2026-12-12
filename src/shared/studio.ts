/**
 * Conduit Studio's shapes, shared by the engine (src/main/studio) and the
 * Studio window (src/renderer/src/studio). Studio is where a person and
 * their agents make a video together: the person watches the work live on
 * the Stage, reviews it in the Cut, and says what they want as changes; the
 * agents do the editing (hermes-conduit's feature map entry "Conduit Studio").
 *
 * The person's words are decisions, never editing operations (Eric,
 * 2026-12-10): a selection on the Cut, the music or the Stage composes a
 * change, collected with the others and sent together, or at once.
 */

/** The Cut's frame rate when the plan names none (every production before rates were a setting). */
export const STUDIO_FPS = 30

/** The frame rates a Cut can have: film, PAL, NTSC (as their exact fractions) and their doubles. */
export const STUDIO_RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60] as const

/**
 * A point or length in time, as OpenTimelineIO's RationalTime: `value` units at `rate` units a second. A source
 * frame is { value: 37, rate: 24 }, a second is { value: 1.5, rate: 1 }, a Cut frame { value: 46, rate: <the Cut's> }.
 * The plan keeps each time as it was given, so nothing is rounded until a Cut is made at its own rate.
 */
export interface RationalTime {
  value: number
  rate: number
}

/** The exact rate for one written short (23.976 is 24000/1001); null for a rate a Cut can't have. */
export function cutRate(n: unknown): number | null {
  const v = Number(n)
  if (!Number.isFinite(v)) return null
  return STUDIO_RATES.find(r => Math.abs(r - v) < 0.01) ?? null
}

/** The Cut's frame rate. */
export const fpsOf = (plan: Pick<Plan, 'rate'> | null | undefined): number => cutRate(plan?.rate) ?? STUDIO_FPS

/** A time in seconds. */
export const seconds = (t: RationalTime): number => t.value / t.rate

/** A time as whole frames at `fps`: exact when the rates agree, else the nearest frame. */
export const framesAt = (t: RationalTime, fps: number): number => Math.round((t.value * fps) / t.rate + 1e-9)

/**
 * A command that renders a scene: Studio fills in {out} {fps} {w} {h} {from} {to} {scene}, runs it in the
 * production's folder once the person has allowed that command line, and takes the file it writes as the scene's
 * next version. inputs are the files it reads: when one changes, the scene renders again.
 */
export interface RenderSpec {
  cmd: string
  args: string[]
  inputs?: string[]
  /** The file the command writes, when not an MP4. */
  ext?: 'mov' | 'webm' | 'mkv'
}

/** How a keyed value moves from one key to the next (hold stays until the next key). */
export const STUDIO_EASES = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'] as const
export type Ease = (typeof STUDIO_EASES)[number]

/** A key of a value: at t seconds (into the scene, the layer or the sound it belongs to) it is v. */
export interface ParamKey {
  t: number
  v: number
  ease?: Ease
}

/** Every number an operation takes: a constant, or keys it moves through (holding before the first and after the last). */
export type Param = number | ParamKey[]

/** Where a picture sits and how it moves: in the production's pixels, from the frame's centre; scale 1 as it fits. */
export interface Placement {
  x?: Param
  y?: Param
  scale?: Param
  /** Degrees, clockwise. */
  rotate?: Param
  /** The point it scales and turns about, in the production's pixels from the picture's centre. */
  anchorX?: Param
  anchorY?: Param
  /** 0 to 1. */
  opacity?: Param
}

export const STUDIO_BLENDS = ['normal', 'add', 'screen', 'multiply'] as const
export type Blend = (typeof STUDIO_BLENDS)[number]

/**
 * One of Studio's own operations on a scene (Eric, 2026-12-11: Studio owns the operations every editor has;
 * colour, keying, text and effects belong to tools). A scene's ops are a stack: the timing ones (speed, reverse,
 * freeze, remap) decide which source frame each frame shows, in their order; the picture ones (flip, crop,
 * transform, shake, dip, layer) then work on the frame, in theirs. Each has an id, so one value is changed alone.
 */
export type Op =
  | { op: 'speed'; id?: string; rate: Param }
  | { op: 'reverse'; id?: string }
  /** The source's frame at `at` (seconds in it) held for `for` seconds. */
  | { op: 'freeze'; id?: string; at: number; for: number }
  /** Where the source is (seconds in it) at each moment of the scene: keys, the last one the scene's end. */
  | { op: 'remap'; id?: string; src: Param }
  | { op: 'flip'; id?: string; h?: boolean; v?: boolean }
  /** Pixels taken off each edge (the production's), black where they were. */
  | { op: 'crop'; id?: string; left?: Param; right?: Param; top?: Param; bottom?: Param }
  | ({ op: 'transform'; id?: string } & Placement)
  /** Camera shake of up to `amount` pixels, `freq` times a second; key the amount to make it die away. */
  | { op: 'shake'; id?: string; amount: Param; freq?: Param; seed?: number }
  /** The frame mixed toward a colour (#rrggbb): a flash, or a dip to black between scenes. */
  | { op: 'dip'; id?: string; color: string; amount: Param }
  /**
   * A picture over the frame so far: a video (with alpha: ProRes 4444, WebM VP9, PNG MOV) or a still, from `at`
   * (seconds into the scene), its own `in`, for `for` (its length, or to the scene's end for a still). Its
   * placement's keys count from its own start.
   */
  | ({ op: 'layer'; id?: string; file: string; at?: number; in?: number; for?: number; fit?: 'none' | 'contain' | 'cover'; blend?: Blend } & Placement)

export type OpName = Op['op']
export const TIMING_OPS: readonly OpName[] = ['speed', 'reverse', 'freeze', 'remap']

/**
 * A sound under the Cut: a stretch of an audio (or video) file starting at `at` seconds, on the Cut's time, or the
 * scene's when `scene` names one (so it moves with the scene); `gain` in dB (keys count from its own start),
 * faded in and out.
 */
export interface AudioClip {
  id?: string
  file: string
  at?: number
  scene?: string
  in?: number
  out?: number
  gain?: Param
  fadeIn?: number
  fadeOut?: number
}

/** A command line a production wants to run, and whether the person allowed it (null: not asked yet). */
export interface CommandAsk {
  key: string
  line: string
  allowed: boolean | null
  /** The scenes that use it. */
  scenes: string[]
}

/** A scene in the Cut's plan. In and out are in the scene's own time: a clip's from its first frame, a code scene's from its start. */
export interface PlanScene {
  id: string
  /** A video clip (under the production's folder, or an absolute path) for a scene that is footage or a generated shot; none for a scene written in code. */
  file?: string
  /** The first moment used. */
  in?: RationalTime
  /** The moment after the last one used. */
  out?: RationalTime
  /** How long this scene crossfades over the one before it. */
  xfadeIn?: RationalTime
  /** A command renders it (a scene from another tool); none for a clip or a scene written in code here. */
  render?: RenderSpec
  /** Studio's own operations on it, in order. */
  ops?: Op[]
}

export interface Plan {
  /** The scene page's address (a dev server); Studio adds ?s=<scene id> to show one scene. */
  page?: string | null
  scenes: PlanScene[]
  /** A music file under the production's folder (or an absolute path), started on the Cut's first frame. */
  music?: string | null
  /** Seconds into the music file the Cut's first frame plays: where the song was cut in. */
  musicIn?: number
  /** The Cut's frame rate (STUDIO_RATES); STUDIO_FPS when none. */
  rate?: number
  /** The music's level in dB (0 as it is; keys count from the Cut's first frame), and its fades in and out, in seconds. */
  musicGain?: Param
  musicFadeIn?: number
  musicFadeOut?: number
  /** Sounds under the Cut: effects, a voice, room tone. */
  audio?: AudioClip[]
}

/** Whether a scene is made by Studio from its picture: moved, retimed, layered or a still (a picture file). */
export const STILL = /\.(png|jpe?g|webp|bmp|tiff?)$/i
export const composes = (sc: PlanScene): boolean => !!sc.ops?.length || (!!sc.file && STILL.test(sc.file))

/** A beat on the Board: what happens there, the shelf pictures it leans on, and the scene that makes it once there is one. */
export interface Beat {
  id: string
  title: string
  /** What happens, or the line said, in a sentence or two. */
  what?: string
  /** Shelf slots this beat follows (a reference, a product photo, a style frame). */
  refs?: string[]
  /** The plan's scene for this beat, once one is made. */
  scene?: string
  by?: string
}

/** A stretch of a source file, in the source's own seconds. */
export interface SourceUse {
  /** The scene that uses it, 'music' for the Cut's music, or a sound under the Cut by its id (and its scene). */
  scene: string
  from_s: number
  to_s: number
}

/** A footage or audio file the production has: in the plan, on the shelf, or in its folder. */
export interface SourceInfo {
  /** As the plan writes it: relative to the production's folder, or absolute. */
  file: string
  name: string
  kind: 'video' | 'audio'
  /** Its length, once FFprobe has read it. */
  seconds: number | null
  /** FFprobe couldn't read its length (or there is no FFmpeg): it won't come by waiting. */
  lengthUnknown?: true
  /** A video's own frame rate, once FFprobe has read it: the rate its frames count in. */
  rate?: number
  /** Files marked as the same clip as this one (another export, an upscale), left out of the list. */
  copies?: string[]
  asset?: { slot: string; version: number; title: string }
  uses: SourceUse[]
  /** The stretches no scene uses, a second or longer. */
  unused: [number, number][]
  transcript: boolean
}

/** One stretch of a source's transcript: seconds in the source, the words, who speaks if known. */
export interface Segment {
  start: number
  end: number
  text: string
  speaker?: string
}

export interface Render {
  /** The content hash of the scene's files this render shows. */
  hash: string
  version: number
  file: string
  frames: number
  /** The frame rate it was made at (STUDIO_FPS when none): a Cut at another rate doesn't use it. */
  fps?: number
  at: number
  /** For a scene Studio makes from its picture: that picture's version, and its frames. */
  base?: string
  baseFrames?: number
  /** Its filmstrip (`stripOf(file)`): every `every`th frame from the first, `count` tiles of STRIP_W×STRIP_H in one row. */
  strip?: { every: number; count: number }
}

/** A filmstrip tile: small enough that a five-minute Cut's strip is a few megabytes of JPEG. */
export const STRIP_W = 128
export const STRIP_H = 72

/** Where a render's filmstrip is kept: beside it. */
export const stripOf = (file: string): string => `${file}.strip.jpg`

/** The tile of a render's filmstrip nearest a frame of the render. */
export function stripTile(strip: { every: number; count: number }, frame: number): number {
  return Math.max(0, Math.min(strip.count - 1, Math.round(frame / strip.every)))
}

export interface SceneState {
  id: string
  /** The scene's files now. */
  hash: string
  /** Counts distinct contents seen, starting at 1. */
  version: number
  renders: Render[]
  /** The approved render's hash. */
  approved: string | null
  error: string | null
  versionAt: number
}

export interface CutItem {
  id: string
  hash: string
  version: number
  in: number
  out: number
  xfadeIn: number
  /** Working Cut only: the scene's files are newer than this render. */
  behind?: boolean
  broken?: boolean
}

export interface CutState {
  key?: string
  file?: string
  frames?: number
  /** The frame rate it was assembled at (STUDIO_FPS when none): its frames, starts and items count in it. */
  fps?: number
  /** The music it was assembled with (the plan's slot or path) and where the song was cut in, seconds. */
  music?: string
  musicIn?: number
  starts?: number[]
  items: CutItem[]
  missing: string[]
  at: number
}

export interface Pass extends CutState {
  id: string
  name: string
}

export type ChangeKind = 'change' | 'keep' | 'look'
export type Track = 'picture' | 'music' | 'sound'

/** Where a change points: what the person had selected, as they saw it. */
export interface Anchor {
  seenIn?: string
  scene?: string
  sceneVersion?: number
  /** The scene's content hash when the change was made. */
  sceneHash?: string
  /** Seconds in the scene. */
  t?: number
  box?: number[] | null
  object?: string | null
  moves?: number[][] | null
  inside?: { object: string; moves: number[][] }[] | null
  /** Which Cut ('working', 'approved' or a pass id) and its key then. */
  cut?: string
  cutKey?: string
  /** First and last frame selected in that Cut. */
  cutFrames?: [number, number]
  /** The Cut's frame rate then, which its frames count in (STUDIO_FPS when none). */
  fps?: number
  sceneParts?: ScenePart[]
  track?: Track
  musicRange?: [number, number]
  musicFile?: string | null
  asset?: { id: string; slot: string; title: string; version: number; kind: string; by: string }
  /** A beat on the Board the person pointed at. */
  beat?: { id: string; title: string }
  /** A stretch of a source file the person picked: footage, a take, the original song. */
  source?: { file: string; name: string; asset?: { slot: string; version: number }; from_s: number; to_s: number; used_by: string[]; in_cut?: { scene: string; cut_s: number }[]; scene?: string }
  /** The frame the person saw (a file in the production), and the last frame of a range. */
  frame?: string | null
  frame2?: string | null
  /** What the person marked on a held frame of a Cut, in that Cut's pixels (drawn on `frame` too). */
  mark?: FrameMark
  /** The join the person picked: the shot before it and the shot after. */
  join?: [string, string]
  /** A note on the whole film, not one place in it. */
  film?: boolean
  /** The sounds under the Cut a range on its sound lane covers, by their place in the plan's audio and where they play, in the Cut's seconds. */
  sounds?: { id?: string; file: string; from_s: number; to_s: number }[]
}

export const MARK_TOOLS = ['point', 'circle', 'draw', 'region'] as const
export type MarkTool = (typeof MARK_TOOLS)[number]

/**
 * A mark on a held frame: a point (one point), a circle (the box it fills, two corners), a drawn line (its
 * points) or a region (two corners), in the pixels of a frame `w` by `h`.
 */
export interface FrameMark {
  tool: MarkTool
  pts: number[][]
  w: number
  h: number
}

/** A mark as the window may send it: a known tool, finite points inside the frame, at most 400 of them. */
export function cleanMark(m: unknown): FrameMark | null {
  const x = m as Partial<FrameMark> | null
  if (!x || !MARK_TOOLS.includes(x.tool as MarkTool)) return null
  const w = Math.round(Number(x.w))
  const h = Math.round(Number(x.h))
  if (!(w > 0 && h > 0 && w <= 16384 && h <= 16384) || !Array.isArray(x.pts)) return null
  const pts = x.pts
    .slice(0, 400)
    .filter(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(p => [Math.round(Math.max(0, Math.min(w, p[0]))), Math.round(Math.max(0, Math.min(h, p[1])))])
  const need = x.tool === 'point' ? 1 : 2
  if (pts.length < need) return null
  return { tool: x.tool as MarkTool, pts: x.tool === 'point' ? pts.slice(0, 1) : x.tool === 'draw' ? pts : pts.slice(0, 2), w, h }
}

/** A mark's bounding box, [x, y, w, h] in its frame's pixels. */
export function markBox(m: FrameMark): number[] {
  const xs = m.pts.map(p => p[0])
  const ys = m.pts.map(p => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y]
}

/** A mark in words: what an agent reads beside the picture it is drawn on. */
export function describeMark(m: FrameMark): string {
  const [x, y, w, h] = markBox(m)
  if (m.tool === 'point') return `a point at ${x},${y}`
  if (m.tool === 'circle') return `a circle around ${Math.round(x + w / 2)},${Math.round(y + h / 2)} (${w}×${h})`
  if (m.tool === 'region') return `the region ${w}×${h} at ${x},${y}`
  return `a line drawn over ${w}×${h} at ${x},${y}`
}

export interface ScenePart {
  scene: string
  version: number
  render: string
  from_frame: number
  to_frame: number
}

export interface Change extends Anchor {
  id: string
  kind: ChangeKind
  text: string
  created: number
  /** draft (a change not sent yet), kept (a pin in force), parked (just looking), sent. */
  status: 'draft' | 'kept' | 'parked' | 'sent'
  note?: string
  batch?: string
}

export interface Note extends Anchor {
  id: string
  batch?: string
  change?: string
  text: string
  to: string | null
  created: number
  status: 'sent' | 'opened' | 'done'
  opened?: number
  closed?: number
  reply?: string
  delivery?: string
  pokes?: number
}

export interface ShelfItem {
  id: string
  sha: string
  slot: string
  title: string
  kind: string
  note: string
  by: string
  version: number
  approved: boolean
  created: number
  file: string
  bytes: number
}

/** The version of a shelf slot that stands for it: the approved one, else the newest. */
export const slotVersion = (all: ShelfItem[]): ShelfItem | undefined =>
  all.find(e => e.approved) ?? all.reduce<ShelfItem | undefined>((b, e) => (!b || e.version > b.version ? e : b), undefined)

export type AgentKind = 'claude-code' | 'hermes' | 'mcp' | 'codex'

export interface Agent {
  id: string
  name: string
  kind: AgentKind
  sessionId?: string
  pid?: number
  socket?: string
  token?: string
  version?: string
  cwd?: string
  machine?: string
  /** A Hermes bot's dashboard and profile, which its pokes go through. */
  host?: string
  profile?: string
  joined: number
  lastCall: number
  status?: string | null
  /** The agent's plan for the piece of work it's on, in order, as it last said (studio_status). */
  steps?: AgentStep[]
  /** When it started on that piece of work. */
  since?: number
}

/** One step of what an agent is doing: done, the one it's on now (with how far, 0 to 1, when it knows), or next. */
export interface AgentStep {
  text: string
  state: 'done' | 'now' | 'next'
  progress?: number
}

/** Steps as an agent may send them: at most 12, each a line of words in a known state; anything else is left out. */
export function cleanSteps(x: unknown): AgentStep[] | undefined {
  if (!Array.isArray(x)) return undefined
  return x
    .filter((s): s is { text: string; state?: unknown; progress?: unknown } => !!s && typeof s === 'object' && typeof (s as { text?: unknown }).text === 'string' && !!(s as { text: string }).text.trim())
    .slice(0, 12)
    .map(s => {
      const state = s.state === 'done' || s.state === 'now' || s.state === 'next' ? s.state : 'next'
      const p = Number(s.progress)
      return { text: s.text.trim().slice(0, 140), state, ...(state === 'now' && s.progress != null && Number.isFinite(p) ? { progress: Math.max(0, Math.min(1, p)) } : {}) }
    })
}

/**
 * Whether an agent is on a piece of work: calling Studio now, or with steps it hasn't finished (a long step goes
 * minutes between calls, and its steps stay up until it says they're done or it leaves).
 */
export const onWork = (a: { state: AgentView['state']; steps?: AgentStep[] }): boolean =>
  a.state === 'working' || (a.state !== 'gone' && !!a.steps?.some(x => x.state !== 'done'))

/** How an agent shows: working while it is on a piece of work (see onWork), else its own state. */
export const shownState = (a: { state: AgentView['state']; steps?: AgentStep[] }): AgentView['state'] => (onWork(a) ? 'working' : a.state)

/** The agent the Stage names while the film plays: the first on a piece of work that says what it is doing. */
export const liveAgent = <A extends { state: AgentView['state']; steps?: AgentStep[]; status?: string | null }>(agents: A[]): A | undefined =>
  agents.find(a => onWork(a) && !!a.status)

/** Where an agent is in its steps: the step underway and how many there are, or how many are done when none is. */
export function stepCount(steps: AgentStep[]): { n: number; m: number } {
  const done = steps.filter(x => x.state === 'done').length
  const now = steps.findIndex(x => x.state === 'now')
  return { n: now >= 0 ? now + 1 : done, m: steps.length }
}

export interface AgentView extends Omit<Agent, 'token'> {
  state: 'working' | 'idle' | 'waiting' | 'gone'
  /** Whether a note reaches it at once, and why not. */
  live: boolean
  why: string
}

/** What the Studio window draws. Files are addresses on Studio's local server. */
export interface StudioView {
  id: string
  title: string
  folder: string
  /** What the Stage loads now: the scene page, or a clip's player. */
  sceneUrl: string
  /** The scene page address code scenes are served from. */
  page: string
  stageScene: string | null
  scenes: Record<string, SceneState>
  plan: Plan
  cuts: { working?: CutState; approved?: CutState }
  passes: Pass[]
  notes: Note[]
  changes: Change[]
  shelf: ShelfItem[]
  sources: SourceInfo[]
  board: Beat[]
  /** The film in a sentence or two, as an agent put it on the Board ('' when none). */
  idea: string
  agents: AgentView[]
  log: { t: number; m: string }[]
  queue: string[]
  rendering: { id: string; progress: number } | null
  /** Base address of the production's files on Studio's server, with its key. */
  files: string
  /** FFmpeg missing, or what else stops renders. */
  problem: string | null
  /** The render commands the plan names, each with the person's answer. */
  commands: CommandAsk[]
}

export interface ProductionEntry {
  id: string
  title: string
  folder: string
  opened: number
}

/** What Home shows of a production, read from its saved state. */
export interface ProductionGlance {
  title: string
  /** Shots in the Working Cut (rendered or not), and how many of them have their current render approved. */
  shots: number
  approved: number
  seconds: number
  /** Changes written and not sent yet. */
  drafts: number
  passes: number
  /** When Studio last saved it, and when its poster was made (null: none yet). */
  edited: number
  poster: number | null
}

/** A production on Home: the list's entry, what it holds, and (while it is open) what is happening in it now. */
export interface ProductionCard extends ProductionEntry {
  open: boolean
  missing: boolean
  glance: ProductionGlance | null
  /** Open productions only: what Studio is rendering, and the agents working now. */
  rendering?: { id: string; progress: number } | null
  working?: { id: string; name: string; doing?: string }[]
}

/** Seconds as the Studio shows them, for a frame at `fps`. */
export const secs = (frame: number, fps: number = STUDIO_FPS): string => (frame / fps).toFixed(2)

/** Which scene a Cut frame falls in: the last item that starts at or before it. */
export function itemAt(cut: Pick<CutState, 'starts' | 'items'>, frame: number): { i: number; item: CutItem; offset: number } | null {
  const starts = cut.starts ?? []
  if (!starts.length || !cut.items.length) return null
  let i = starts.length - 1
  while (i > 0 && starts[i] > frame) i--
  return { i, item: cut.items[i], offset: frame - starts[i] }
}

/**
 * The plan's sounds under a Cut, each on the frames it plays (the one after its last), as the Cut assembles them: one
 * on a scene starts with that scene, the rest count from the Cut's first frame. A sound plays its file from `in` to
 * `out`, or to the file's end (`secondsOf`, null while unread). A sound with no `out` whose length isn't read yet waits,
 * rather than seem to run to the Cut's end; one whose scene isn't in this Cut is left out, as the Cut leaves it out.
 */
export function soundsIn(
  plan: Pick<Plan, 'audio'>,
  cut: Pick<CutState, 'starts' | 'items' | 'frames' | 'fps'>,
  secondsOf: (file: string) => number | null
): { i: number; id?: string; file: string; from: number; to: number }[] {
  const fps = cut.fps ?? STUDIO_FPS
  const end = cut.frames ?? 0
  const out: { i: number; id?: string; file: string; from: number; to: number }[] = []
  ;(plan.audio ?? []).forEach((c, i) => {
    const k = c.scene ? cut.items.findIndex(x => x.id === c.scene) : -1
    if (c.scene && k < 0) return
    const from = (k >= 0 ? (cut.starts?.[k] ?? 0) : 0) + Math.round((c.at ?? 0) * fps)
    const until = c.out ?? secondsOf(c.file)
    if (until == null) return
    const to = Math.min(end, from + Math.max(1, Math.round((until - (c.in ?? 0)) * fps)))
    if (from >= end || to <= from) return
    out.push({ i, ...(c.id ? { id: c.id } : {}), file: c.file, from, to })
  })
  return out
}

/** The scenes and scene frames a range of Cut frames covers (both ends included). */
export function scenePartsOf(cut: Pick<CutState, 'starts' | 'items'>, f0: number, f1: number): ScenePart[] {
  if (f1 < f0) [f0, f1] = [f1, f0]
  const parts: ScenePart[] = []
  cut.items.forEach((it, i) => {
    const s = cut.starts?.[i] ?? 0
    const e = s + (it.out - it.in)
    const a = Math.max(f0, s)
    const b = Math.min(f1, e - 1)
    if (b >= a) parts.push({ scene: it.id, version: it.version, render: it.hash, from_frame: a - s + it.in, to_frame: b - s + it.in })
  })
  return parts
}

/** One line on what a change or note points at, for people and agents alike. */
export function describeAnchor(c: Anchor): string {
  if (c.beat) return `the beat “${c.beat.title}” (${c.beat.id}) on the Board${c.scene ? `, made by the scene ${c.scene}${c.sceneVersion ? ` v${c.sceneVersion}` : ''}` : ', not made yet'}`
  if (c.source) {
    const s = c.source
    const when = s.to_s > s.from_s ? `${s.from_s.toFixed(2)}–${s.to_s.toFixed(2)} s` : `${s.from_s.toFixed(2)} s`
    const where = s.asset ? `${s.asset.slot} v${s.asset.version} on the shelf` : s.file
    const used = s.in_cut?.length
      ? s.in_cut.map(u => `used in ${u.scene}, at ${u.cut_s.toFixed(2)} s of the Working Cut`).join('; ')
      : s.used_by.length
        ? `used in ${s.used_by.join(', ')}`
        : 'not in the Cut'
    return `${when} of the source ${s.name} (${where}; ${used})${s.scene ? `, for ${s.scene}` : ''}`
  }
  if (c.asset) return `${c.asset.title} v${c.asset.version} from the shelf`
  if (c.film) return `the whole film (${c.seenIn ?? 'the Cut'})`
  if (c.cutFrames) {
    const [a, b] = c.cutFrames
    const named = c.sounds?.length ? `the sound${c.sounds.length > 1 ? 's' : ''} ${c.sounds.map(x => x.id ?? x.file).join(', ')} at ` : 'the sound at '
    const track = c.track === 'music' ? 'the music at ' : c.track === 'sound' ? named : ''
    const fps = c.fps ?? STUDIO_FPS
    const when = a === b ? `${secs(a, fps)} s` : `${secs(a, fps)}–${secs(b + 1, fps)} s`
    const parts = (c.sceneParts ?? []).map(p => `${p.scene} v${p.version} frames ${p.from_frame}${p.to_frame > p.from_frame ? '–' + p.to_frame : ''}`).join(', ')
    const what = c.join ? `the join from ${c.join[0]} into ${c.join[1]}, ` : c.mark ? `${describeMark(c.mark)} on the frame at ` : ''
    return `${what}${track}${when} of ${c.seenIn ?? 'the Cut'}${parts ? ` (${parts})` : ''}`
  }
  return `${c.object || (c.box ? 'a region' : 'the frame')} at ${(c.t ?? 0).toFixed(2)} s of ${c.scene} v${c.sceneVersion} on the Stage`
}

/** A change's status for its kind: a pin is in force at once, a look is parked, a change waits to be sent. */
export const statusFor = (kind: ChangeKind): Change['status'] => (kind === 'keep' ? 'kept' : kind === 'look' ? 'parked' : 'draft')

/** The address of one of the production's own files (a render, a Cut, a frame, a shelf asset) on Studio's server. */
export function studioFileUrl(v: Pick<StudioView, 'folder' | 'files'>, abs: string | null | undefined): string | null {
  if (!abs) return null
  const norm = (p: string) => p.replace(/\\/g, '/')
  const root = norm(v.folder).replace(/\/$/, '') + '/.conduit-studio/'
  const f = norm(abs)
  if (!f.startsWith(root)) return null
  const [base, query] = v.files.split('?')
  return `${base}/${f.slice(root.length).split('/').map(encodeURIComponent).join('/')}${query ? '?' + query : ''}`
}

/** Where a window plays a Cut: Studio's own server on this computer, with the production's key. */
export function cutFileUrl(v: Pick<StudioView, 'files'>, c: Pick<CutState, 'file'> | undefined): string | null {
  if (!c?.file) return null
  const rel = c.file.replace(/\\/g, '/').split('/.conduit-studio/')[1]
  if (!rel) return null
  const [base, q] = v.files.split('?')
  return `${base}/${rel.split('/').map(encodeURIComponent).join('/')}?${q}`
}
