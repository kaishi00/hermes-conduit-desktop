/**
 * A production's sources: every footage and audio file it has (the plan's
 * clips and music, the shelf's, and the ones in its folder), how long each
 * is, which stretches the Cut uses and which it leaves out, and the
 * transcripts agents write for them. Studio shows them so the person can see
 * what was used and what wasn't, and point at a different stretch; it never
 * cuts anything itself.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { STUDIO_FPS, type Plan, type Segment, type ShelfItem, type SourceInfo, type SourceUse } from '../../shared/studio'

export const VIDEO_FILE = /\.(mp4|mov|m4v|webm|mkv|avi)$/i
export const AUDIO_FILE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i
/** A stretch left out shorter than this isn't worth showing as unused. */
export const MIN_UNUSED_S = 1
const MAX_SEGMENTS = 20_000
const MAX_SEGMENT_CHARS = 2_000
/** A whole transcript's words: reading it back through a bot's plugin fits one answer. */
const MAX_TRANSCRIPT_CHARS = 2_000_000

/** A file as the plan writes it: relative to the folder when inside it, with forward slashes. */
export function planPath(folder: string, abs: string): string {
  const rel = relative(folder, abs)
  return rel.startsWith('..') || isAbsolute(rel) ? abs : rel.split(sep).join('/')
}

export function absOf(folder: string, f: string): string {
  return resolve(isAbsolute(f) ? f : join(folder, f))
}

/** The stretches of [0, seconds] no use covers, `min` seconds or longer. */
export function unusedRanges(seconds: number, uses: Pick<SourceUse, 'from_s' | 'to_s'>[], min = MIN_UNUSED_S): [number, number][] {
  const spans = uses.map(u => [Math.max(0, u.from_s), Math.min(seconds, u.to_s)] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  const out: [number, number][] = []
  let at = 0
  for (const [a, b] of spans) {
    if (a - at >= min) out.push([round(at), round(a)])
    at = Math.max(at, b)
  }
  if (seconds - at >= min) out.push([round(at), round(seconds)])
  return out
}

const round = (n: number) => Math.round(n * 1000) / 1000

export interface SourceInputs {
  folder: string
  plan: Plan
  shelf: ShelfItem[]
  /** Video and audio files found in the folder (absolute). */
  folderFiles: string[]
  /** Length in seconds by absolute path, where known. */
  seconds: (abs: string) => number | null
  /** The Working Cut's length in frames, for the music's used stretch. */
  cutFrames: number
  hasTranscript: (abs: string) => boolean
}

/** Every source, the plan's first (in its order), then the shelf's, then the rest of the folder's. */
export function listSources(i: SourceInputs): SourceInfo[] {
  const order: string[] = []
  const add = (abs: string) => {
    if (!order.includes(abs)) order.push(abs)
  }
  for (const sc of i.plan.scenes) if (sc.file && VIDEO_FILE.test(sc.file)) add(absOf(i.folder, sc.file))
  if (i.plan.music) add(absOf(i.folder, i.plan.music))
  for (const e of i.shelf) if (VIDEO_FILE.test(e.file) || AUDIO_FILE.test(e.file)) add(resolve(e.file))
  for (const f of [...i.folderFiles].sort()) if (VIDEO_FILE.test(f) || AUDIO_FILE.test(f)) add(resolve(f))
  return order
    .filter(abs => existsSync(abs))
    .map(abs => {
      const seconds = i.seconds(abs)
      const uses: SourceUse[] = []
      for (const sc of i.plan.scenes) {
        if (!sc.file || absOf(i.folder, sc.file) !== abs) continue
        const from = (sc.in ?? 0) / STUDIO_FPS
        const to = sc.out != null ? sc.out / STUDIO_FPS : (seconds ?? from)
        uses.push({ scene: sc.id, from_s: round(from), to_s: round(to) })
      }
      if (i.plan.music && absOf(i.folder, i.plan.music) === abs) {
        const from = Math.max(0, i.plan.musicIn ?? 0)
        const to = from + i.cutFrames / STUDIO_FPS
        uses.push({ scene: 'music', from_s: round(from), to_s: round(seconds != null ? Math.min(seconds, to) : to) })
      }
      const shelf = i.shelf.find(e => resolve(e.file) === abs)
      return {
        file: planPath(i.folder, abs),
        name: shelf ? shelf.title : basename(abs),
        kind: VIDEO_FILE.test(abs) ? 'video' : 'audio',
        seconds,
        asset: shelf ? { slot: shelf.slot, version: shelf.version, title: shelf.title } : undefined,
        uses,
        unused: seconds != null ? unusedRanges(seconds, uses) : [],
        transcript: i.hasTranscript(abs)
      }
    })
}

// ---- transcripts: one file each in .conduit-studio/transcripts, named by the source's path

function transcriptFile(data: string, folder: string, abs: string): string {
  return join(data, 'transcripts', `${createHash('sha1').update(planPath(folder, abs)).digest('hex').slice(0, 16)}.json`)
}

export function hasTranscript(data: string, folder: string, abs: string): boolean {
  return existsSync(transcriptFile(data, folder, abs))
}

export function readTranscript(data: string, folder: string, abs: string): { segments: Segment[]; by?: string; at?: number } | null {
  try {
    const t = JSON.parse(readFileSync(transcriptFile(data, folder, abs), 'utf8')) as { segments?: Segment[]; by?: string; at?: number }
    return Array.isArray(t.segments) ? { segments: t.segments, by: t.by, at: t.at } : null
  } catch {
    return null
  }
}

/** Checks an agent's segments and keeps them, in order. */
export function writeTranscript(data: string, folder: string, abs: string, raw: unknown, by: string, now: number): Segment[] {
  if (!Array.isArray(raw) || raw.length > MAX_SEGMENTS) throw new Error(`segments is a list of at most ${MAX_SEGMENTS} { start, end, text } in the source's seconds`)
  const segments = raw.map((x, n) => {
    const s = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const start = Number(s.start)
    const end = Number(s.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new Error(`segment ${n + 1}: start and end are seconds, end after start`)
    if (typeof s.text !== 'string') throw new Error(`segment ${n + 1}: text is the words`)
    const seg: Segment = { start: round(start), end: round(end), text: s.text.slice(0, MAX_SEGMENT_CHARS) }
    if (typeof s.speaker === 'string' && s.speaker.trim()) seg.speaker = s.speaker.trim().slice(0, 60)
    return seg
  })
  if (segments.reduce((n, x) => n + x.text.length + (x.speaker?.length ?? 0), 0) > MAX_TRANSCRIPT_CHARS)
    throw new Error(`that transcript is longer than ${MAX_TRANSCRIPT_CHARS.toLocaleString('en')} characters in all; split the source or write the part being worked on`)
  segments.sort((a, b) => a.start - b.start)
  const f = transcriptFile(data, folder, abs)
  mkdirSync(join(data, 'transcripts'), { recursive: true })
  writeFileSync(f, JSON.stringify({ file: planPath(folder, abs), by, at: now, segments }))
  return segments
}
