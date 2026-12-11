/**
 * Studio's own editing operations (the tool compatibility ruling, Eric 2026-12-11): the few every editor has
 * and no outside tool can do without a render of its own. A scene that is retimed (speed, freeze frames, a
 * remap), moved (scale, position, rotation, opacity keys, shake), layered (pictures with alpha over it) or a
 * still is made here, frame by frame, from its picture: FFmpeg decodes, this file draws, FFmpeg encodes. Each
 * frame is worked out exactly, so a change of one number gives the same frames every time.
 *
 * Kept free of Electron so it is tested on its own.
 */
import { spawn } from 'node:child_process'
import { renameSync, rmSync } from 'node:fs'
import type { Readable, Writable } from 'node:stream'
import { framesAt, seconds, STILL, type Ease, type Layer, type MoveKey, type PlanScene, type Shake } from '../../shared/studio'
import { encodeArgs, GOP, previewSize, probeFrames, rateArg, type Tools } from './media'

// ---- time

/** How far along a move is at u (0..1) for an ease. */
export function ease(e: Ease | undefined, u: number): number {
  const x = Math.min(1, Math.max(0, u))
  switch (e) {
    case 'hold':
      return x < 1 ? 0 : 1
    case 'ease-in':
      return x * x * x
    case 'ease-out':
      return 1 - (1 - x) ** 3
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
    default:
      return x
  }
}

/** A keyed value at t seconds: between the keys that give it, eased by the earlier key; `dflt` with none. */
export function keyed<K extends { at: { value: number; rate: number }; ease?: Ease }>(keys: K[] | undefined, get: (k: K) => number | undefined, t: number, dflt: number): number {
  let prev: K | undefined
  let pv = 0
  for (const k of keys ?? []) {
    const v = get(k)
    if (v === undefined) continue
    const at = seconds(k.at)
    if (at >= t) {
      if (!prev) return v
      const p0 = seconds(prev.at)
      return at === p0 ? v : pv + (v - pv) * ease(prev.ease, (t - p0) / (at - p0))
    }
    prev = k
    pv = v
  }
  return prev ? pv : dflt
}

/**
 * Which source frame each of the scene's frames shows, the source counted in frames at the Cut's rate (its
 * conformed picture): in to out at its speed with its freeze frames, or its remap. A still is frame 0 throughout.
 */
export function frameMap(sc: PlanScene, fps: number, srcFrames: number): number[] {
  const last = Math.max(0, srcFrames - 1)
  const at = (s: number) => Math.min(last, Math.max(0, Math.floor(s * fps + 1e-6)))
  if (sc.file && STILL.test(sc.file)) {
    const n = Math.max(1, sc.out ? framesAt(sc.out, fps) - (sc.in ? framesAt(sc.in, fps) : 0) : fps * 3)
    return new Array<number>(n).fill(0)
  }
  if (sc.remap?.length) {
    const keys = sc.remap
    const n = Math.max(1, framesAt(keys[keys.length - 1].at, fps))
    return Array.from({ length: n }, (_, i) => at(keyed(keys, k => seconds(k.src), i / fps, 0)))
  }
  const a = sc.in ? seconds(sc.in) : 0
  const b = sc.out ? seconds(sc.out) : srcFrames / fps
  const speed = sc.speed && sc.speed > 0 ? sc.speed : 1
  const holds = [...(sc.holds ?? [])].sort((x, y) => seconds(x.at) - seconds(y.at))
  const out: number[] = []
  // whole frames of the scene: the source's stretch at its speed, each freeze adding its own frames
  const n = Math.max(1, Math.round(((b - a) * fps) / speed + 1e-6))
  let h = 0
  for (let i = 0; i < n; i++) {
    const s = a + (i * speed) / fps
    while (h < holds.length && seconds(holds[h].at) <= s + 1e-9) {
      const f = at(Math.max(a, seconds(holds[h].at)))
      for (let j = Math.max(1, framesAt(holds[h].for, fps)); j > 0; j--) out.push(f)
      h++
    }
    out.push(at(s))
  }
  return out
}

/** A shake's offset at t seconds: deterministic (the same frames every time), dying away over its length. */
export function shakeAt(shakes: Shake[] | undefined, t: number): { x: number; y: number; r: number } {
  let x = 0
  let y = 0
  let r = 0
  for (const s of shakes ?? []) {
    const a = seconds(s.at)
    const len = seconds(s.for)
    if (t < a || t >= a + len || len <= 0) continue
    const u = (t - a) / len
    const amp = s.amount * (1 - u) * (1 - u)
    const w = 2 * Math.PI * (s.freq && s.freq > 0 ? s.freq : 12) * (t - a)
    x += amp * (0.6 * Math.sin(w) + 0.4 * Math.sin(2.31 * w + 1.3))
    y += amp * (0.6 * Math.sin(1.37 * w + 2.1) + 0.4 * Math.sin(2.83 * w + 0.4))
    r += (amp / 40) * Math.sin(0.91 * w + 0.7)
  }
  return { x, y, r }
}

export interface Move {
  scale: number
  x: number
  y: number
  rotate: number
  opacity: number
}

export function moveAt(keys: MoveKey[] | undefined, shakes: Shake[] | undefined, t: number): Move {
  const s = shakeAt(shakes, t)
  return {
    scale: keyed(keys, k => k.scale, t, 1),
    x: keyed(keys, k => k.x, t, 0) + s.x,
    y: keyed(keys, k => k.y, t, 0) + s.y,
    rotate: keyed(keys, k => k.rotate, t, 0) + s.r,
    opacity: Math.min(1, Math.max(0, keyed(keys, k => k.opacity, t, 1)))
  }
}

// ---- pictures

export interface Picture {
  w: number
  h: number
  /** 3 (RGB) or 4 (RGBA) bytes a pixel. */
  ch: 3 | 4
  data: Uint8Array
}

/**
 * Draws `src` onto the RGB frame `dst` (dw×dh): centred, then moved by `m` (x and y already in dst's pixels),
 * bilinear, its alpha (if any) times the move's opacity over what is there.
 */
export function draw(dst: Uint8Array, dw: number, dh: number, src: Picture, m: Move): void {
  const op = m.opacity
  if (op <= 0 || m.scale <= 0) return
  const { w: sw, h: sh, ch, data: s } = src
  // the fast way, for a full-frame picture that doesn't move: a copy
  if (ch === 3 && sw === dw && sh === dh && m.scale === 1 && m.x === 0 && m.y === 0 && m.rotate === 0 && op === 1) {
    dst.set(s.subarray(0, dw * dh * 3))
    return
  }
  const th = (m.rotate * Math.PI) / 180
  const cos = Math.cos(th)
  const sin = Math.sin(th)
  const cx = dw / 2 + m.x
  const cy = dh / 2 + m.y
  // forward: d = c + R·S·(p - pc); the frame it covers
  const hw = (sw / 2) * m.scale
  const hh = (sh / 2) * m.scale
  const ex = Math.abs(hw * cos) + Math.abs(hh * sin)
  const ey = Math.abs(hw * sin) + Math.abs(hh * cos)
  const x0 = Math.max(0, Math.floor(cx - ex))
  const x1 = Math.min(dw, Math.ceil(cx + ex))
  const y0 = Math.max(0, Math.floor(cy - ey))
  const y1 = Math.min(dh, Math.ceil(cy + ey))
  // inverse: p = pc + S⁻¹·R⁻¹·(d - c), sampled at pixel centres
  const k = 1 / m.scale
  const a = cos * k
  const b = sin * k
  const pcx = sw / 2 - 0.5
  const pcy = sh / 2 - 0.5
  const opk = Math.round(op * 256)
  for (let y = y0; y < y1; y++) {
    const dy = y + 0.5 - cy
    let row = (y * dw + x0) * 3
    for (let x = x0; x < x1; x++, row += 3) {
      const dx = x + 0.5 - cx
      const u = pcx + a * dx + b * dy
      const v = pcy - b * dx + a * dy
      if (u <= -1 || v <= -1 || u >= sw || v >= sh) continue
      const iu = Math.floor(u)
      const iv = Math.floor(v)
      const fu = u - iu
      const fv = v - iv
      // the four pixels around it; one outside the picture counts as clear, so its edge is soft, not stepped
      const u0 = iu >= 0
      const u1 = iu + 1 < sw
      const v0 = iv >= 0
      const v1 = iv + 1 < sh
      const w00 = u0 && v0 ? (1 - fu) * (1 - fv) : 0
      const w10 = u1 && v0 ? fu * (1 - fv) : 0
      const w01 = u0 && v1 ? (1 - fu) * fv : 0
      const w11 = u1 && v1 ? fu * fv : 0
      const p00 = (iv * sw + iu) * ch
      const p10 = p00 + ch
      const p01 = p00 + sw * ch
      const p11 = p01 + ch
      let al: number
      let r: number
      let g: number
      let bl: number
      if (ch === 4) {
        const a00 = w00 && s[p00 + 3] * w00
        const a10 = w10 && s[p10 + 3] * w10
        const a01 = w01 && s[p01 + 3] * w01
        const a11 = w11 && s[p11 + 3] * w11
        al = a00 + a10 + a01 + a11
        if (al <= 0) continue
        // colour weighted by alpha (straight alpha in, so a clear pixel's colour never bleeds)
        r = ((a00 && s[p00] * a00) + (a10 && s[p10] * a10) + (a01 && s[p01] * a01) + (a11 && s[p11] * a11)) / al
        g = ((a00 && s[p00 + 1] * a00) + (a10 && s[p10 + 1] * a10) + (a01 && s[p01 + 1] * a01) + (a11 && s[p11 + 1] * a11)) / al
        bl = ((a00 && s[p00 + 2] * a00) + (a10 && s[p10 + 2] * a10) + (a01 && s[p01 + 2] * a01) + (a11 && s[p11 + 2] * a11)) / al
        al /= 255
      } else {
        al = w00 + w10 + w01 + w11
        if (al <= 0) continue
        r = ((w00 && s[p00] * w00) + (w10 && s[p10] * w10) + (w01 && s[p01] * w01) + (w11 && s[p11] * w11)) / al
        g = ((w00 && s[p00 + 1] * w00) + (w10 && s[p10 + 1] * w10) + (w01 && s[p01 + 1] * w01) + (w11 && s[p11 + 1] * w11)) / al
        bl = ((w00 && s[p00 + 2] * w00) + (w10 && s[p10 + 2] * w10) + (w01 && s[p01 + 2] * w01) + (w11 && s[p11 + 2] * w11)) / al
      }
      const t = Math.min(256, Math.round(al * opk))
      if (t >= 256) {
        dst[row] = r
        dst[row + 1] = g
        dst[row + 2] = bl
      } else if (t > 0) {
        dst[row] += ((r - dst[row]) * t) >> 8
        dst[row + 1] += ((g - dst[row + 1]) * t) >> 8
        dst[row + 2] += ((bl - dst[row + 2]) * t) >> 8
      }
    }
  }
}

// ---- FFmpeg in and out

/** Raw frames from FFmpeg, one at a time; null once it has no more. */
export class FrameReader {
  private bufs: Buffer[] = []
  private have = 0
  private ended = false
  private failed: Error | null = null
  private wake: (() => void) | null = null
  private err = ''
  private proc: ReturnType<typeof spawn>

  constructor(
    tools: Tools,
    args: string[],
    readonly size: number
  ) {
    this.proc = spawn(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const out = this.proc.stdout as Readable
    out.on('data', (d: Buffer) => {
      this.bufs.push(d)
      this.have += d.length
      // FFmpeg waits while three frames are unread: memory stays a few frames, however long the clip
      if (this.have > size * 3) out.pause()
      this.poke()
    })
    out.on('end', () => {
      this.ended = true
      this.poke()
    })
    this.proc.stderr?.on('data', d => (this.err += String(d)))
    this.proc.on('error', e => {
      this.failed = e
      this.poke()
    })
    this.proc.on('close', code => {
      if (code && !this.have && !this.failed) this.failed = new Error(`FFmpeg stopped (${code}): ${this.err.slice(-300).trim()}`)
      this.ended = true
      this.poke()
    })
  }

  private poke(): void {
    const w = this.wake
    this.wake = null
    w?.()
  }

  async next(): Promise<Buffer | null> {
    for (;;) {
      if (this.have >= this.size) {
        const out = Buffer.allocUnsafe(this.size)
        let off = 0
        while (off < this.size) {
          const b = this.bufs[0]
          const n = Math.min(b.length, this.size - off)
          b.copy(out, off, 0, n)
          off += n
          if (n === b.length) this.bufs.shift()
          else this.bufs[0] = b.subarray(n)
        }
        this.have -= this.size
        if (this.have <= this.size * 3) (this.proc.stdout as Readable).resume()
        return out
      }
      if (this.failed) throw this.failed
      if (this.ended) return null
      await new Promise<void>(r => (this.wake = r))
    }
  }

  stop(): void {
    this.proc.kill()
  }
}

/** An encoder taking RGB frames of `size`, at the Cut's rate, as Studio encodes every render. */
function rawEncoder(tools: Tools, out: string, size: { w: number; h: number }, fps: number) {
  const p = spawn(
    tools.ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${size.w}x${size.h}`, '-framerate', rateArg(fps), '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', ...encodeArgs(fps), '-an', '-movflags', '+faststart', out],
    { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }
  )
  let err = ''
  p.stderr?.on('data', d => (err += String(d)))
  const done = new Promise<void>((resolve, reject) => {
    p.on('error', reject)
    p.on('close', code => (code === 0 ? resolve() : reject(new Error(`FFmpeg stopped (${code}): ${err.slice(-400).trim()}`))))
  })
  done.catch(() => {})
  const stdin = p.stdin as Writable
  stdin.on('error', () => {})
  return {
    async frame(b: Uint8Array) {
      if (!stdin.write(b)) await new Promise(r => stdin.once('drain', r))
    },
    async finish() {
      stdin.end()
      await done
    },
    abort() {
      p.kill()
    }
  }
}

/** A picture's own size, and the decoder that keeps its alpha (FFmpeg's own VP8 and VP9 decoders drop it). */
export async function probePicture(tools: Tools, file: string): Promise<{ w: number; h: number; decoder: string[] }> {
  const out = await new Promise<string>((resolve, reject) => {
    const p = spawn(tools.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', file], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let s = ''
    let e = ''
    p.stdout.on('data', d => (s += String(d)))
    p.stderr.on('data', d => (e += String(d)))
    p.on('error', reject)
    p.on('close', code => (code === 0 ? resolve(s) : reject(new Error(e.slice(-300).trim() || `FFprobe stopped (${code})`))))
  })
  const st = (JSON.parse(out).streams ?? [])[0] as { width?: number; height?: number; codec_name?: string } | undefined
  if (!st?.width || !st.height) throw new Error('it has no picture FFprobe can read')
  const decoder = st.codec_name === 'vp9' ? ['-c:v', 'libvpx-vp9'] : st.codec_name === 'vp8' ? ['-c:v', 'libvpx'] : []
  return { w: st.width, h: st.height, decoder }
}

/** A layer as the compositor reads it: its file on disk, resolved. */
export type LayerIn = Layer & { abs: string }

export interface ComposeIn {
  /** The scene's picture: its conformed clip or render (preview size, the Cut's rate), or a still image. */
  base: string
  scene: PlanScene
  layers: LayerIn[]
  stage: { w: number; h: number }
  fps: number
  isStale?: () => boolean
  onProgress?: (p: number) => void
}

/** Makes a scene's frames from its picture; 'stale' when the scene changed meanwhile, else its frame count. */
export async function compose(tools: Tools, out: string, o: ComposeIn): Promise<number | 'stale'> {
  const size = previewSize(o.stage)
  const k = size.w / o.stage.w
  const fps = o.fps
  const still = STILL.test(o.base)
  const srcFrames = still ? 1 : await probeFrames(tools, o.base)
  const map = frameMap(o.scene, fps, srcFrames)
  const n = map.length
  const fb = size.w * size.h * 3
  const fit = `scale=${size.w}:${size.h}:force_original_aspect_ratio=decrease,pad=${size.w}:${size.h}:(ow-iw)/2:(oh-ih)/2,setsar=1`
  // the picture from the GOP its first frame is in (a scene late in a long clip doesn't decode the start)
  const g0 = still ? 0 : Math.floor(map[0] / GOP) * GOP
  const base = new FrameReader(
    tools,
    still
      ? ['-i', o.base, '-frames:v', '1', '-vf', `${fit},format=rgb24`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']
      : [...(g0 ? ['-ss', ((g0 - 0.5) / fps).toFixed(6)] : []), '-i', o.base, '-map', '0:v:0', '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    fb
  )
  // each layer: where it starts and how long it shows, in the scene's frames, read as it plays
  const layers = await Promise.all(
    o.layers.map(async l => {
      const lstill = STILL.test(l.abs)
      const pic = await probePicture(tools, l.abs)
      let w = Math.max(2, Math.round(pic.w * k))
      let h = Math.max(2, Math.round(pic.h * k))
      if (l.fit === 'contain' || l.fit === 'cover') {
        const r = (l.fit === 'contain' ? Math.min : Math.max)(size.w / pic.w, size.h / pic.h)
        w = Math.max(2, Math.round(pic.w * r))
        h = Math.max(2, Math.round(pic.h * r))
      }
      const from = l.at ? framesAt(l.at, fps) : 0
      const len = l.for ? framesAt(l.for, fps) : lstill ? n - from : Infinity
      const vf = `${lstill ? '' : `fps=${rateArg(fps)},`}scale=${w}:${h},format=rgba`
      const args = [...pic.decoder, ...(!lstill && l.in ? ['-ss', seconds(l.in).toFixed(6)] : []), '-i', l.abs, ...(lstill ? ['-frames:v', '1'] : []), '-map', '0:v:0', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']
      return { l, w, h, from, to: from + len, still: lstill, reader: null as FrameReader | null, args, cur: null as Buffer | null, done: false }
    })
  )
  const tmp = out + '.part.mp4'
  const enc = rawEncoder(tools, tmp, size, fps)
  const frame = new Uint8Array(fb)
  let cur: Buffer | null = null
  let at = g0 - 1
  let stopped = false
  try {
    for (let i = 0; i < n; i++) {
      if (o.isStale?.()) {
        stopped = true
        break
      }
      // the source frame this one shows: read on to it (the map never goes back)
      while (at < map[i]) {
        const f = await base.next()
        if (!f) break
        cur = f
        at++
      }
      if (!cur) throw new Error('its picture has no frames')
      const t = i / fps
      const m = moveAt(o.scene.keys, o.scene.shake, t)
      frame.fill(0)
      draw(frame, size.w, size.h, { w: size.w, h: size.h, ch: 3, data: cur }, { ...m, x: m.x * k, y: m.y * k })
      for (const L of layers) {
        if (i < L.from || i >= L.to || L.done) continue
        if (!L.reader) L.reader = new FrameReader(tools, L.args, L.w * L.h * 4)
        if (!L.still || !L.cur) {
          const f = await L.reader.next()
          if (!f) {
            // a layer shorter than its stretch ends where its file does
            L.done = true
            continue
          }
          L.cur = f
        }
        const lm = moveAt(L.l.keys, undefined, (i - L.from) / fps)
        draw(frame, size.w, size.h, { w: L.w, h: L.h, ch: 4, data: L.cur }, { ...lm, x: lm.x * k, y: lm.y * k })
      }
      await enc.frame(frame)
      o.onProgress?.((i + 1) / n)
      // the main process stays free between frames
      await new Promise(r => setImmediate(r))
    }
  } catch (e) {
    enc.abort()
    rmSync(tmp, { force: true })
    throw e
  } finally {
    base.stop()
    for (const L of layers) L.reader?.stop()
  }
  if (stopped) {
    enc.abort()
    rmSync(tmp, { force: true })
    return 'stale'
  }
  await enc.finish()
  renameSync(tmp, out)
  return n
}
