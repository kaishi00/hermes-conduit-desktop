/**
 * Conduit Studio's media work, all through FFmpeg: encoding a scene's frames,
 * assembling a Cut frame-exactly, one exact frame of a file, loudness for the
 * music lane. Kept free of Electron so it is tested on its own.
 *
 * Timing in a Cut is exactly the timing of its scenes (Eric, 2026-12-10:
 * preview may differ from export in resolution and quality, never in
 * editorial timing). Every scene render is encoded with a fixed GOP and no
 * B-frames, so a Cut is whole GOPs copied byte for byte, plus re-encoded
 * partial GOPs at in and out points, plus crossfades rendered as pieces of
 * their own, joined with the concat demuxer.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Writable } from 'node:stream'

export const FPS = 30
/** Frames per GOP: the smallest piece a Cut copies untouched. */
export const GOP = 15

export const ENCODE = [
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-r', String(FPS), '-g', String(GOP), '-keyint_min', String(GOP), '-sc_threshold', '0', '-bf', '0'
]

export interface Tools {
  ffmpeg: string
  ffprobe: string
}

/** Runs FFmpeg; `input` writes its stdin (frames), and the promise settles when FFmpeg exits. */
export function ff(tools: Tools, args: string[], input?: (stdin: Writable) => void | Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'], windowsHide: true })
    let err = ''
    p.stderr?.on('data', d => (err += String(d)))
    p.on('error', reject)
    p.on('close', code => (code === 0 ? resolve() : reject(new Error(`FFmpeg stopped (${code}): ${err.slice(-400).trim()}`))))
    if (input && p.stdin) void input(p.stdin)
  })
}

function capture(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const out: Buffer[] = []
    let err = ''
    p.stdout.on('data', d => out.push(d))
    p.stderr.on('data', d => (err += String(d)))
    p.on('error', reject)
    p.on('close', code => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.slice(-300).trim() || `exit ${code}`))))
  })
}

/** How many video frames a file has (counted, not estimated). */
export async function probeFrames(tools: Tools, file: string): Promise<number> {
  const out = await capture(tools.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file])
  const n = parseInt(String(out), 10)
  if (!(n >= 0)) throw new Error('FFprobe could not count the frames')
  return n
}

/** How long a file plays, in seconds. */
export async function probeSeconds(tools: Tools, file: string): Promise<number> {
  const out = await capture(tools.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
  const n = parseFloat(String(out))
  if (!(n > 0)) throw new Error('FFprobe could not read how long it is')
  return n
}

/** The version line of a tool, or null when it doesn't run. */
export async function toolVersion(cmd: string): Promise<string | null> {
  try {
    return String(await capture(cmd, ['-version'])).split('\n')[0]?.trim() || null
  } catch {
    return null
  }
}

/** Encoder for one scene render: write JPEG frames to `frame`, then `finish`. */
export function encoder(tools: Tools, out: string, size: { w: number; h: number }) {
  let stdin: Writable | null = null
  let ready!: () => void
  const opened = new Promise<void>(r => (ready = r))
  const done = ff(tools, ['-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-vf', `scale=${size.w}:${size.h}:out_color_matrix=bt709`, ...ENCODE, '-an', '-movflags', '+faststart', out], s => {
    stdin = s
    ready()
  })
  return {
    async frame(jpeg: Buffer) {
      await opened
      if (!stdin!.write(jpeg)) await new Promise(r => stdin!.once('drain', r))
    },
    async finish() {
      await opened
      stdin!.end()
      await done
    },
    async abort() {
      await opened
      stdin!.destroy()
      await done.catch(() => {})
    }
  }
}

/** Preview renders are at most this wide; the Cut may differ from export in size, never in timing. */
export const PREVIEW_W = 960

/** The size a preview render of a `size` frame is encoded at. */
export function previewSize(size: { w: number; h: number }): { w: number; h: number } {
  const w = Math.min(PREVIEW_W, size.w) & ~1
  return { w, h: Math.round((size.h * w) / size.w) & ~1 }
}

/** Fits any picture into a w×h frame, letterboxed, keeping its own timing. */
const fit = (w: number, h: number) => `scale=${w}:${h}:force_original_aspect_ratio=decrease:out_color_matrix=bt709,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`

/**
 * A clip as a Cut can use it: Studio's frame rate and GOP, the preview size,
 * no sound. The fps filter keeps the clip's timing (a 24 fps shot stays as
 * long), so a second on the Stage is a second on the Cut.
 */
export async function conform(tools: Tools, src: string, out: string, size: { w: number; h: number }): Promise<number> {
  const p = previewSize(size)
  const tmp = out + '.part.mp4'
  try {
    await ff(tools, ['-i', src, '-map', '0:v:0', '-vf', `${fit(p.w, p.h)},fps=${FPS}`, ...ENCODE, '-an', '-movflags', '+faststart', tmp])
    renameSync(tmp, out)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
  return probeFrames(tools, out)
}

/** Pictures of a clip at exact times (seconds), at the production's frame size, a region outlined in red. */
export async function clipFrames(tools: Tools, src: string, times: number[], o: { size: { w: number; h: number }; box?: number[] | null; scale?: number; jpeg?: boolean }): Promise<Buffer[]> {
  const w = Math.round(o.size.w * (o.scale ?? 1)) & ~1
  const h = Math.round(o.size.h * (o.scale ?? 1)) & ~1
  const k = w / o.size.w
  const b = o.box?.map(x => Math.round(x * k))
  const mark = b ? `,drawbox=x=${b[0]}:y=${b[1]}:w=${b[2]}:h=${b[3]}:color=0xff3b6b:t=${Math.max(2, Math.round(4 * k))}` : ''
  const out: Buffer[] = []
  for (const t of times) {
    out.push(
      await capture(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, t).toFixed(6), '-i', src, '-frames:v', '1', '-vf', fit(w, h) + mark, '-f', 'image2pipe', '-c:v', o.jpeg ? 'mjpeg' : 'png', ...(o.jpeg ? ['-q:v', '3'] : []), '-'])
    )
  }
  return out
}

// ---- assembly

async function gops(tools: Tools, dir: string, src: string): Promise<string> {
  const d = join(dir, basename(src, '.mp4') + '.gops')
  if (existsSync(join(d, 'done'))) return d
  mkdirSync(d, { recursive: true })
  // only keyframes up to the clip's length: a Windows command line stops at 32k characters
  const n = await probeFrames(tools, src)
  const at: number[] = []
  for (let i = GOP; i < n; i += GOP) at.push(i)
  await ff(tools, ['-i', src, '-c', 'copy', '-an', '-f', 'segment', '-segment_format', 'mp4', '-reset_timestamps', '1', ...(at.length ? ['-segment_frames', at.join(',')] : []), join(d, '%05d.mp4')])
  writeFileSync(join(d, 'done'), '')
  return d
}

/** Frames [a, b) of src, exactly, re-encoded. */
async function reencode(tools: Tools, dir: string, src: string, a: number, b: number): Promise<string> {
  const out = join(dir, `${basename(src, '.mp4')}_${a}_${b}.mp4`)
  if (existsSync(out)) return out
  const g0 = Math.floor(a / GOP) * GOP
  await ff(tools, ['-ss', (g0 / FPS).toFixed(6), '-i', src, '-vf', `trim=start_frame=${a - g0}:end_frame=${b - g0},setpts=PTS-STARTPTS`, ...ENCODE, '-an', out + '.tmp.mp4'])
  renameSync(out + '.tmp.mp4', out)
  return out
}

async function pieces(tools: Tools, dir: string, src: string, a: number, b: number): Promise<string[]> {
  if (b <= a) return []
  const k0 = Math.ceil(a / GOP) * GOP
  const k1 = Math.floor(b / GOP) * GOP
  if (k0 >= k1) return [await reencode(tools, dir, src, a, b)]
  const d = await gops(tools, dir, src)
  const out: string[] = []
  if (a < k0) out.push(await reencode(tools, dir, src, a, k0))
  for (let i = k0 / GOP; i < k1 / GOP; i++) out.push(join(d, String(i).padStart(5, '0') + '.mp4'))
  if (k1 < b) out.push(await reencode(tools, dir, src, k1, b))
  return out
}

async function crossfade(tools: Tools, dir: string, sx: string, bx: number, sy: string, cy: number, n: number): Promise<string> {
  const out = join(dir, `x_${basename(sx, '.mp4')}_${bx}_${basename(sy, '.mp4')}_${cy}_${n}.mp4`)
  if (existsSync(out)) return out
  const ax = await reencode(tools, dir, sx, bx - n, bx)
  const ay = await reencode(tools, dir, sy, cy, cy + n)
  await ff(tools, ['-i', ax, '-i', ay, '-filter_complex', `[0:v][1:v]xfade=transition=fade:duration=${(n / FPS).toFixed(6)}:offset=0,trim=end_frame=${n}`, ...ENCODE, '-an', out + '.tmp.mp4'])
  renameSync(out + '.tmp.mp4', out)
  return out
}

export interface AssemblyItem {
  file: string
  /** First frame used, and the frame after the last one. */
  in: number
  out: number
  /** Frames this item crossfades over the one before it. */
  xfadeIn?: number
}

/** Where each item starts in the Cut, and how long the Cut is, in frames. */
export function layout(items: Pick<AssemblyItem, 'in' | 'out' | 'xfadeIn'>[]): { starts: number[]; frames: number } {
  const starts: number[] = []
  let f = 0
  for (const it of items) {
    f -= it.xfadeIn || 0
    starts.push(f)
    f += it.out - it.in
  }
  return { starts, frames: f }
}

/** What a Cut is made of; the music by its file's size and time too, so a new mix at the same path is a new Cut. */
export function cutKey(items: AssemblyItem[], music: string | null, musicIn = 0): string {
  return createHash('sha1')
    .update(JSON.stringify([items.map(i => [basename(i.file), i.in, i.out, i.xfadeIn || 0]), music || '', musicStamp(music), ...(music && musicIn > 0 ? [musicIn] : [])]))
    .digest('hex')
    .slice(0, 12)
}

export function musicStamp(music: string | null): string {
  if (!music) return ''
  try {
    const st = statSync(music)
    return `${st.size}:${st.mtimeMs}`
  } catch {
    return 'missing'
  }
}

export interface Assembly {
  file: string
  frames: number
  starts: number[]
  key: string
  reused: boolean
  parts: number
  reencoded: number
}

/** A Cut from scene renders; the same items and music give the same file, made once. */
export async function assemble(tools: Tools, partsDir: string, outDir: string, items: AssemblyItem[], music: string | null, musicIn = 0): Promise<Assembly> {
  const key = cutKey(items, music, musicIn)
  const out = join(outDir, `cut-${key}.mp4`)
  const { starts, frames } = layout(items)
  if (existsSync(out)) return { file: out, frames, starts, key, reused: true, parts: 0, reencoded: 0 }
  mkdirSync(partsDir, { recursive: true })
  mkdirSync(outDir, { recursive: true })
  const parts: string[] = []
  for (let i = 0; i < items.length; i++) {
    const s = items[i]
    const nIn = s.xfadeIn || 0
    const nOut = items[i + 1]?.xfadeIn || 0
    if (nIn) parts.push(await crossfade(tools, partsDir, items[i - 1].file, items[i - 1].out, s.file, s.in, nIn))
    parts.push(...(await pieces(tools, partsDir, s.file, s.in + nIn, s.out - nOut)))
  }
  const list = out + '.txt'
  writeFileSync(list, parts.map(p => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'\n`).join(''))
  const video = music ? out + '.v.mp4' : out + '.tmp.mp4'
  try {
    await ff(tools, ['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', video])
    if (music) {
      // the score starts on frame 0 (from `musicIn` seconds into the song) and stops at the last frame; the video's bytes are copied untouched
      await ff(tools, ['-i', video, ...(musicIn > 0 ? ['-ss', musicIn.toFixed(3)] : []), '-i', music, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', (frames / FPS).toFixed(6), '-movflags', '+faststart', out + '.tmp.mp4'])
    }
    renameSync(out + '.tmp.mp4', out)
  } finally {
    rmSync(list, { force: true })
    if (music) rmSync(video, { force: true })
  }
  return { file: out, frames, starts, key, reused: false, parts: parts.length, reencoded: parts.filter(p => !p.includes('.gops')).length }
}

/** One exact frame of a file, as a PNG. */
export async function frameOf(tools: Tools, file: string, frame: number, out: string): Promise<string> {
  const g0 = Math.floor(frame / GOP) * GOP
  await ff(tools, ['-ss', (g0 / FPS).toFixed(6), '-i', file, '-vf', `select=eq(n\\,${frame - g0})`, '-frames:v', '1', out])
  return out
}

/** Loudness per frame (0..1) of a file's audio, for the music lane. */
export async function peaks(tools: Tools, file: string, frames: number): Promise<number[]> {
  const SR = 3000
  const b = await capture(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(SR), '-f', 's16le', '-'])
  const per = SR / FPS
  const out = new Array<number>(frames).fill(0)
  for (let i = 0; i < b.length >> 1; i++) {
    const f = Math.floor(i / per)
    if (f >= frames) break
    const v = Math.abs(b.readInt16LE(i * 2)) / 32768
    if (v > out[f]) out[f] = v
  }
  return out.map(v => Math.round(v * 100) / 100)
}
