// Studio's own editing operations (Eric, 2026-12-11: Studio owns speed, freezes, moves, shake, stills, layers
// with alpha and audio levels; everything else belongs to tools). Each frame is worked out exactly, so a change
// of one number gives the same frames every time. The FFmpeg part needs FFmpeg.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { compose, draw, ease, frameMap, keyed, moveAt, shakeAt } from '../src/main/studio/compose'
import { conform, encodeArgs, probeFrames, type Tools } from '../src/main/studio/media'
import type { PlanScene } from '../src/shared/studio'

const s = (v: number) => ({ value: v, rate: 1 })
const none = { scale: 1, x: 0, y: 0, rotate: 0, opacity: 1 }

describe('timing', () => {
  it('eases between keys, holding the first and last values outside them', () => {
    expect(ease('linear', 0.25)).toBe(0.25)
    expect(ease('ease-in', 0.5)).toBeLessThan(0.5)
    expect(ease('ease-out', 0.5)).toBeGreaterThan(0.5)
    expect(ease('ease-in-out', 0.5)).toBeCloseTo(0.5)
    expect(ease('hold', 0.99)).toBe(0)
    const keys = [{ at: s(1), scale: 1 }, { at: s(2), x: 50 }, { at: s(3), scale: 2, ease: 'ease-in' as const }]
    expect(keyed(keys, k => k.scale, 0, 1)).toBe(1)
    expect(keyed(keys, k => k.scale, 2, 1)).toBeCloseTo(1.5) // the key at 2 s has no scale: it moves on through
    expect(keyed(keys, k => k.scale, 4, 1)).toBe(2)
    expect(keyed(keys, k => k.x, 0, 0)).toBe(50)
    expect(keyed(undefined, k => (k as { x?: number }).x, 1, 7)).toBe(7)
  })

  it('maps each frame of a scene to its source frame: speed, freeze frames, a remap and a still', () => {
    const fps = 30
    const plain: PlanScene = { id: 'a', file: 'a.mp4', in: s(1), out: s(2) }
    expect(frameMap(plain, fps, 90)).toEqual(Array.from({ length: 30 }, (_, i) => 30 + i))
    const fast = frameMap({ ...plain, speed: 2 }, fps, 90)
    expect(fast).toHaveLength(15)
    expect(fast.slice(0, 3)).toEqual([30, 32, 34])
    const slow = frameMap({ ...plain, speed: 0.5 }, fps, 90)
    expect(slow).toHaveLength(60)
    expect(slow.slice(0, 4)).toEqual([30, 30, 31, 31])
    // a freeze at 1.5 s for half a second: 15 frames of frame 45, then on
    const held = frameMap({ ...plain, holds: [{ at: s(1.5), for: s(0.5) }] }, fps, 90)
    expect(held).toHaveLength(45)
    expect(held.slice(14, 32)).toEqual([44, ...new Array(15).fill(45), 45, 46])
    // a remap: a hitstop (the source stops for 10 frames), then on at double speed
    const r = frameMap({ id: 'r', file: 'r.mp4', remap: [{ at: s(0), src: s(0) }, { at: s(1), src: s(1) }, { at: s(1 + 1 / 3), src: s(1) }, { at: s(2 + 1 / 3), src: s(3) }] }, fps, 90)
    expect(r).toHaveLength(70)
    expect(r.slice(29, 42)).toEqual([29, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 32])
    expect(r.at(-1)).toBe(88) // the last frame is a frame before the source's 3 s
    // a still lasts its out, all of it frame 0
    expect(frameMap({ id: 'c', file: 'card.png', out: s(2) }, 24, 1)).toEqual(new Array(48).fill(0))
  })

  it('shakes the same way every time, dying away, and nowhere outside its stretch', () => {
    const sh = [{ at: s(1), for: s(0.5), amount: 20 }]
    expect(shakeAt(sh, 0.9)).toEqual({ x: 0, y: 0, r: 0 })
    expect(shakeAt(sh, 1.6)).toEqual({ x: 0, y: 0, r: 0 })
    const a = shakeAt(sh, 1.05)
    expect(a).toEqual(shakeAt(sh, 1.05))
    expect(Math.hypot(a.x, a.y)).toBeGreaterThan(0)
    expect(Math.hypot(a.x, a.y)).toBeLessThanOrEqual(20 * Math.SQRT2)
    const late = Math.max(...[1.4, 1.42, 1.44, 1.46, 1.48].map(t => Math.abs(shakeAt(sh, t).x)))
    expect(late).toBeLessThan(2)
    expect(moveAt([{ at: s(0), opacity: 0 }, { at: s(1), opacity: 1 }], undefined, 0.5).opacity).toBeCloseTo(0.5)
  })
})

describe('drawing', () => {
  const W = 8
  const H = 4
  const solid = (w: number, h: number, rgb: number[], a?: number) => {
    const ch = a === undefined ? 3 : 4
    const d = new Uint8Array(w * h * ch)
    for (let i = 0; i < w * h; i++) d.set(a === undefined ? rgb : [...rgb, a], i * ch)
    return { w, h, ch: ch as 3 | 4, data: d }
  }
  const px = (f: Uint8Array, x: number, y: number) => Array.from(f.subarray((y * W + x) * 3, (y * W + x) * 3 + 3))

  it('copies a frame that does not move, and moves, scales and fades one that does', () => {
    const red = solid(W, H, [200, 0, 0])
    const f = new Uint8Array(W * H * 3)
    draw(f, W, H, red, none)
    expect(px(f, 0, 0)).toEqual([200, 0, 0])
    f.fill(0)
    draw(f, W, H, red, { ...none, x: 4 }) // moved right half the frame: the left half is black
    expect(px(f, 1, 1)).toEqual([0, 0, 0])
    expect(px(f, 6, 1)).toEqual([200, 0, 0])
    f.fill(0)
    draw(f, W, H, red, { ...none, scale: 0.5 }) // half size, centred
    expect(px(f, 0, 0)).toEqual([0, 0, 0])
    expect(px(f, 4, 2)).toEqual([200, 0, 0])
    f.fill(0)
    draw(f, W, H, red, { ...none, opacity: 0.5 })
    expect(px(f, 3, 1)[0]).toBeGreaterThan(95)
    expect(px(f, 3, 1)[0]).toBeLessThan(105)
  })

  it('lays a picture with alpha over the frame, clear where it is clear', () => {
    const f = new Uint8Array(W * H * 3).fill(100)
    const logo = solid(4, 2, [0, 0, 250], 255)
    logo.data[3] = 0 // its top left pixel is clear
    draw(f, W, H, logo, none)
    expect(px(f, 0, 0)).toEqual([100, 100, 100]) // outside it
    expect(px(f, 3, 2)).toEqual([0, 0, 250])
    expect(px(f, 2, 1)[2]).toBeLessThan(250) // its clear corner lets the frame through
    const half = new Uint8Array(W * H * 3).fill(100)
    draw(half, W, H, solid(W, H, [0, 0, 0], 128), none)
    expect(px(half, 4, 2)[0]).toBeGreaterThan(45)
    expect(px(half, 4, 2)[0]).toBeLessThan(55)
  })

  it('rotates about the centre', () => {
    const f = new Uint8Array(W * H * 3)
    // a 2×6 bar turned a quarter: it lies across the middle row
    draw(f, W, H, solid(2, 6, [0, 255, 0]), { ...none, rotate: 90 })
    expect(px(f, 1, 2)[1]).toBeGreaterThan(200)
    expect(px(f, 4, 0)[1]).toBe(0)
  })
})

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const tools: Tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
const dir = mkdtempSync(join(tmpdir(), 'studio-compose-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A clip whose frame n is grey level 8n: a frame's number can be read back from its picture. */
const counter = (name: string, frames: number, fps: number) => {
  const f = join(dir, name)
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=s=64x36:r=${fps}`, '-vf', "format=rgb24,geq=r='8*N':g='8*N':b='8*N'", '-frames:v', String(frames), ...encodeArgs(fps), '-y', f])
  return f
}
const rgbOf = (file: string, n: number, x = 32, y = 18) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  const w = 64
  const i = (y * w + x) * 3
  return [raw[i], raw[i + 1], raw[i + 2]]
}
const frameNo = (file: string, n: number) => Math.round(rgbOf(file, n)[0] / 8)

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('composing a scene', () => {
  const stage = { w: 64, h: 36 }

  it('retimes a clip on the exact source frames', async () => {
    const src = counter('count.mp4', 30, 30)
    const base = join(dir, 'base.mp4')
    expect(await conform(tools, src, base, stage, 30)).toBe(30)
    const out = join(dir, 'fast.mp4')
    const n = await compose(tools, out, { base, scene: { id: 'a', file: 'count.mp4', in: s(0.5), speed: 2, holds: [{ at: s(0.6), for: s(0.1) }] }, layers: [], stage, fps: 30 })
    // 15 source frames at double speed is 8 frames, and the freeze adds 3
    expect(n).toBe(11)
    expect(await probeFrames(tools, out)).toBe(11)
    expect([0, 1, 2, 3, 4, 5, 6].map(i => frameNo(out, i))).toEqual([15, 17, 18, 18, 18, 19, 21])
  })

  it('moves the picture and lays a still with alpha over it, its keys in its own time', async () => {
    const grey = join(dir, 'grey.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=64x36:r=30', '-frames:v', '20', ...encodeArgs(30), '-y', grey])
    const logo = join(dir, 'logo.png')
    // a 16×16 white square with a clear border
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white@1:s=16x16,format=rgba,geq=r=255:g=255:b=255:a=\'if(lt(X,2)+lt(Y,2)+gt(X,13)+gt(Y,13),0,255)\'', '-frames:v', '1', '-y', logo])
    const out = join(dir, 'moved.mp4')
    const n = await compose(tools, out, {
      base: grey,
      scene: { id: 'm', file: 'grey.mp4', keys: [{ at: s(0), x: 0 }, { at: s(0.5), x: 32 }] },
      layers: [{ file: 'logo.png', abs: logo, at: s(1 / 3), keys: [{ at: s(0), opacity: 1 }] }],
      stage,
      fps: 30
    })
    expect(n).toBe(20)
    // frame 0: grey everywhere; frame 15 (0.5 s): moved half the frame right, black on the left
    expect(rgbOf(out, 0, 10)[0]).toBeGreaterThan(110)
    expect(rgbOf(out, 15, 10)[0]).toBeLessThan(20)
    expect(rgbOf(out, 15, 50)[0]).toBeGreaterThan(110)
    // the logo from frame 10 on, white in the middle
    expect(rgbOf(out, 9, 32, 18)[0]).toBeLessThan(160) // the grey picture
    expect(rgbOf(out, 12, 32, 18)[0]).toBeGreaterThan(230)
  })

  it('makes a still into a scene as long as its out', async () => {
    const card = join(dir, 'card.png')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2040c0:s=128x72', '-frames:v', '1', '-y', card])
    const out = join(dir, 'card.mp4')
    expect(await compose(tools, out, { base: card, scene: { id: 'c', file: 'card.png', out: s(0.5) }, layers: [], stage, fps: 24 })).toBe(12)
    expect(await probeFrames(tools, out)).toBe(12)
    expect(rgbOf(out, 11)[2]).toBeGreaterThan(160)
  })

  it('stops when the scene changes meanwhile', async () => {
    const out = join(dir, 'stale.mp4')
    let calls = 0
    expect(await compose(tools, out, { base: join(dir, 'base.mp4'), scene: { id: 'a', file: 'count.mp4' }, layers: [], stage, fps: 30, isStale: () => ++calls > 3 })).toBe('stale')
  })
})
