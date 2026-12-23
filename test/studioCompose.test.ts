// Studio's own editing operations (Eric, 2026-12-11: Studio owns speed, freezes, moves, shake, stills, layers
// with alpha and audio levels; everything else belongs to tools). Each frame is worked out exactly, so a change
// of one number gives the same frames every time. The FFmpeg part needs FFmpeg.
import { ChildProcess, execFileSync, spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { compose, crop, dip, draw, ease, flip, frameMap, shakeAt, valueAt } from '../src/main/studio/compose'
import { conform, encodeArgs, FF_SLOTS, ffSlot, probeFrames, probeSeconds, type Tools } from '../src/main/studio/media'
import type { PlanScene } from '../src/shared/studio'

vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>()
  return { ...actual, spawn: vi.fn(actual.spawn) }
})

const s = (v: number) => ({ value: v, rate: 1 })
const none = { scale: 1, x: 0, y: 0, rotate: 0, anchorX: 0, anchorY: 0, opacity: 1 }

describe('values and timing', () => {
  it('holds a constant, and eases between keys, holding the first and last values outside them', () => {
    expect(ease('linear', 0.25)).toBe(0.25)
    expect(ease('easeIn', 0.5)).toBeLessThan(0.5)
    expect(ease('easeOut', 0.5)).toBeGreaterThan(0.5)
    expect(ease('easeInOut', 0.5)).toBeCloseTo(0.5)
    expect(ease('hold', 0.99)).toBe(0)
    expect(valueAt(1.2, 5, 1)).toBe(1.2)
    expect(valueAt(undefined, 5, 7)).toBe(7)
    const keys = [{ t: 1, v: 1 }, { t: 3, v: 2, ease: 'easeIn' as const }, { t: 4, v: 0 }]
    expect(valueAt(keys, 0, 9)).toBe(1)
    expect(valueAt(keys, 2, 9)).toBeCloseTo(1.5)
    expect(valueAt(keys, 3.5, 9)).toBeCloseTo(1.75) // eased in by the key at 3 s: it leaves slowly
    expect(valueAt(keys, 9, 9)).toBe(0)
    expect(valueAt([{ t: 0, v: 0, ease: 'hold' as const }, { t: 1, v: 5 }], 0.9, 9)).toBe(0)
  })

  it('maps each frame to its source frame: speed, a ramp, reverse, freeze frames, a remap and a still', () => {
    const fps = 30
    const plain: PlanScene = { id: 'a', file: 'a.mp4', in: s(1), out: s(2) }
    expect(frameMap(plain, fps, 90)).toEqual(Array.from({ length: 30 }, (_, i) => 30 + i))
    const fast = frameMap({ ...plain, ops: [{ op: 'speed', rate: 2 }] }, fps, 90)
    expect(fast).toHaveLength(15)
    expect(fast.slice(0, 3)).toEqual([30, 32, 34])
    const slow = frameMap({ ...plain, ops: [{ op: 'speed', rate: 0.5 }] }, fps, 90)
    expect(slow).toHaveLength(60)
    expect(slow.slice(0, 4)).toEqual([30, 30, 31, 31])
    // a ramp from 1 to 3 over the first half second: frames come further apart
    const ramp = frameMap({ ...plain, ops: [{ op: 'speed', rate: [{ t: 0, v: 1 }, { t: 0.5, v: 3 }] }] }, fps, 90)
    expect(ramp[1] - ramp[0]).toBe(1)
    expect(ramp.at(-1)! - ramp.at(-2)!).toBeGreaterThanOrEqual(2)
    expect(frameMap({ ...plain, ops: [{ op: 'reverse' }] }, fps, 90).slice(0, 3)).toEqual([59, 58, 57])
    // a freeze at 1.5 s for half a second: 15 more frames of frame 45
    const held = frameMap({ ...plain, ops: [{ op: 'freeze', at: 1.5, for: 0.5 }] }, fps, 90)
    expect(held).toHaveLength(45)
    expect(held.slice(14, 32)).toEqual([44, ...new Array(16).fill(45), 46])
    // in their order: twice as fast, then frozen where the fast scene reaches frame 40
    const both = frameMap({ ...plain, ops: [{ op: 'speed', rate: 2 }, { op: 'freeze', at: 40 / 30, for: 0.1 }] }, fps, 90)
    expect(both.slice(4, 10)).toEqual([38, 40, 40, 40, 40, 42])
    // a remap: on, a hitstop, then back a little (it may go back)
    const r = frameMap({ id: 'r', file: 'r.mp4', ops: [{ op: 'remap', src: [{ t: 0, v: 0 }, { t: 1, v: 1 }, { t: 1 + 1 / 3, v: 1 }, { t: 2, v: 0.5 }] }] }, fps, 90)
    expect(r).toHaveLength(60)
    expect(r.slice(29, 42)).toEqual([29, ...new Array(11).fill(30), 29])
    // a still lasts its out, all of it frame 0
    expect(frameMap({ id: 'c', file: 'card.png', out: { value: 2, rate: 1 } }, 24, 1)).toEqual(new Array(48).fill(0))
  })

  it('shakes the same way every time, by its amount at each moment', () => {
    expect(shakeAt(0, 12, 0, 1)).toEqual({ x: 0, y: 0, r: 0 })
    const a = shakeAt(20, 12, 3, 1.05)
    expect(a).toEqual(shakeAt(20, 12, 3, 1.05))
    expect(a).not.toEqual(shakeAt(20, 12, 4, 1.05))
    expect(Math.hypot(a.x, a.y)).toBeGreaterThan(0)
    expect(Math.hypot(a.x, a.y)).toBeLessThanOrEqual(20 * Math.SQRT2)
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
    draw(f, W, H, red, { ...none, scale: 0.5, anchorX: -4, anchorY: -2 }) // about its top left corner, which stays put
    expect(px(f, 0, 0)).toEqual([200, 0, 0])
    expect(px(f, 3, 1)).toEqual([200, 0, 0])
    expect(px(f, 5, 2)).toEqual([0, 0, 0])
    f.fill(0)
    draw(f, W, H, red, { ...none, opacity: 0.5 })
    expect(px(f, 3, 1)[0]).toBeGreaterThan(95)
    expect(px(f, 3, 1)[0]).toBeLessThan(105)
  })

  it('lays a picture with alpha over the frame, clear where it is clear, in each blend mode', () => {
    const f = new Uint8Array(W * H * 3).fill(100)
    const logo = solid(4, 2, [0, 0, 250], 255)
    logo.data[3] = 0 // its top left pixel is clear
    draw(f, W, H, logo, none)
    expect(px(f, 0, 0)).toEqual([100, 100, 100]) // outside it
    expect(px(f, 3, 2)).toEqual([0, 0, 250])
    expect(px(f, 2, 1)[2]).toBeLessThan(250) // its clear corner lets the frame through
    const blend = (mode: 'add' | 'screen' | 'multiply') => {
      const g = new Uint8Array(W * H * 3).fill(100)
      draw(g, W, H, solid(W, H, [128, 128, 128], 255), { ...none, blend: mode })
      return px(g, 4, 2)[0]
    }
    expect(blend('add')).toBe(228)
    expect(blend('screen')).toBe(178)
    expect(blend('multiply')).toBe(50)
  })

  it('rotates about the centre, flips, crops and dips', () => {
    const f = new Uint8Array(W * H * 3)
    // a 2×6 bar turned a quarter: it lies across the middle row
    draw(f, W, H, solid(2, 6, [0, 255, 0]), { ...none, rotate: 90 })
    expect(px(f, 1, 2)[1]).toBeGreaterThan(200)
    expect(px(f, 4, 0)[1]).toBe(0)
    const g = new Uint8Array(W * H * 3)
    g.set([255, 0, 0], 0) // top left red
    flip(g, W, H, true, false)
    expect(px(g, 7, 0)).toEqual([255, 0, 0])
    flip(g, W, H, false, true)
    expect(px(g, 7, 3)).toEqual([255, 0, 0])
    const c = new Uint8Array(W * H * 3).fill(200)
    crop(c, W, H, 2, 0, 0, 1.5)
    expect(px(c, 1, 0)).toEqual([0, 0, 0])
    expect(px(c, 2, 0)).toEqual([200, 200, 200])
    expect(px(c, 4, 2)[0]).toBe(100) // half of that row is cropped
    expect(px(c, 4, 3)[0]).toBe(0)
    const d = new Uint8Array(W * H * 3).fill(0)
    dip(d, [255, 255, 255], 0.5)
    expect(px(d, 0, 0)[0]).toBe(127)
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

  it('waits for encoder startup before reporting the first buffered frame and allows a retry', async () => {
    // Reverse preloads the source, so a small frame can reach stdin before Node reports spawn failure.
    const base = counter('startup.mp4', 6, 24)
    const out = join(dir, 'startup-back.mp4')
    const events: ('spawn' | number)[] = []
    const scene: PlanScene = { id: 'a', file: 'startup.mp4', ops: [{ op: 'reverse' }] }
    const opts = { base, scene, files: {}, stage, fps: 24, onProgress: (p: number) => events.push(p) }
    let fail = true
    const real = (await vi.importActual<typeof import('node:child_process')>('node:child_process')).spawn
    const spy = vi.mocked(spawn).mockImplementation((cmd, args, options) => {
      if (args[args.indexOf('-i') + 1] !== '-') return real(cmd, args, options)
      if (fail) {
        const child = Object.assign(new ChildProcess(), { stdin: new PassThrough() })
        setImmediate(() => child.emit('error', new Error('encoder unavailable')))
        return child
      }
      const child = real(cmd, args, options)
      child.once('spawn', () => events.push('spawn'))
      return child
    })
    try {
      await expect(compose(tools, out, { ...opts, encoder: 'h264_nvenc' })).rejects.toMatchObject({
        message: 'encoder unavailable', encoder: 'h264_nvenc'
      })
      expect(events).toEqual([])
      fail = false
      expect(await compose(tools, out, opts)).toBe(6)
      expect(events).toEqual(['spawn', 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1])
      expect(await probeFrames(tools, out)).toBe(6)
      expect(await probeSeconds(tools, out)).toBeCloseTo(0.25)
      expect([frameNo(out, 0), frameNo(out, 5)]).toEqual([5, 0])
    } finally {
      spy.mockReset()
    }
  })

  it('retimes a clip on the exact source frames', async () => {
    const src = counter('count.mp4', 30, 30)
    const base = join(dir, 'base.mp4')
    expect(await conform(tools, src, base, stage, 30)).toBe(30)
    const out = join(dir, 'fast.mp4')
    const n = await compose(tools, out, { base, scene: { id: 'a', file: 'count.mp4', in: s(0.5), ops: [{ op: 'speed', rate: 2 }, { op: 'freeze', at: 0.6, for: 0.1 }] }, files: {}, stage, fps: 30 })
    // 15 source frames at double speed is 8 frames, and the freeze adds 3
    expect(n).toBe(11)
    expect(await probeFrames(tools, out)).toBe(11)
    expect([0, 1, 2, 3, 4, 5, 6].map(i => frameNo(out, i))).toEqual([15, 17, 19, 19, 19, 19, 21])
    // backwards: read from a copy of its stretch
    const back = join(dir, 'back.mp4')
    expect(await compose(tools, back, { base, scene: { id: 'a', file: 'count.mp4', in: s(0.2), out: s(0.5), ops: [{ op: 'reverse' }] }, files: {}, stage, fps: 30 })).toBe(9)
    expect([0, 4, 8].map(i => frameNo(back, i))).toEqual([14, 10, 6])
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
      scene: { id: 'm', file: 'grey.mp4', ops: [{ op: 'transform', id: 'move', x: [{ t: 0, v: 0 }, { t: 0.5, v: 32 }] }, { op: 'layer', id: 'logo', file: 'logo.png', at: 1 / 3, opacity: [{ t: 0, v: 1 }] }] },
      files: { logo },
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
    expect(await compose(tools, out, { base: card, scene: { id: 'c', file: 'card.png', out: s(0.5), ops: [{ op: 'flip', h: true }] }, files: {}, stage, fps: 24 })).toBe(12)
    expect(await probeFrames(tools, out)).toBe(12)
    expect(rgbOf(out, 11)[2]).toBeGreaterThan(160)
  })

  it('stops when the scene changes meanwhile', async () => {
    const out = join(dir, 'stale.mp4')
    let calls = 0
    expect(await compose(tools, out, { base: join(dir, 'base.mp4'), scene: { id: 'a', file: 'count.mp4' }, files: {}, stage, fps: 30, isStale: () => ++calls > 3 })).toBe('stale')
  })
})

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('compose and the FFmpeg slots', () => {
  it('finishes in one slot while every other slot is taken', async () => {
    // all slots but one held for the whole compose: a compose that queued its own FFmpeg on a second slot never ends
    const release: (() => void)[] = []
    const held = Array.from({ length: FF_SLOTS - 1 }, () => ffSlot(() => new Promise<void>(r => release.push(r))))
    const card = join(dir, 'slots-card.png')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2040c0:s=64x36', '-frames:v', '1', '-y', card])
    const logo = join(dir, 'slots-logo.png')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=8x8', '-frames:v', '1', '-y', logo])
    const out = join(dir, 'slots.mp4')
    const n = await Promise.race([
      compose(tools, out, { base: card, scene: { id: 'c', file: 'card.png', out: s(0.25), ops: [{ op: 'layer', id: 'logo', file: 'logo.png' }] }, files: { logo }, stage: { w: 64, h: 36 }, fps: 24 }),
      new Promise<'waited'>(r => setTimeout(() => r('waited'), 20_000))
    ])
    release.forEach(r => r())
    await Promise.all(held)
    expect(n).toBe(6)
  }, 30_000)

  it('a video compose reads its length before it takes its slot', async () => {
    // a video base made first; then all slots but one held: probing inside the slot would wait on a second one
    const clip = join(dir, 'slots-clip.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=64x36:r=24', '-frames:v', '12', ...encodeArgs(24), '-y', clip])
    const release: (() => void)[] = []
    const held = Array.from({ length: FF_SLOTS - 1 }, () => ffSlot(() => new Promise<void>(r => release.push(r))))
    const n = await Promise.race([
      compose(tools, join(dir, 'slots-clip-out.mp4'), { base: clip, scene: { id: 'v', file: 'slots-clip.mp4', ops: [{ op: 'flip', h: true }] }, files: {}, stage: { w: 64, h: 36 }, fps: 24 }),
      new Promise<'waited'>(r => setTimeout(() => r('waited'), 20_000))
    ])
    release.forEach(r => r())
    await Promise.all(held)
    expect(n).toBe(12)
  }, 30_000)

  it.skipIf(process.platform === 'win32')('fails, and gives its slot back, when its encoder dies mid-compose', async () => {
    // FFmpeg that dies at once when it would encode (reading frames from stdin), and is FFmpeg otherwise
    const dying = join(dir, 'ffmpeg-dies')
    writeFileSync(dying, '#!/bin/sh\nprev=\nfor a in "$@"; do [ "$prev" = "-i" ] && [ "$a" = "-" ] && exit 1; prev=$a; done\nexec ffmpeg "$@"\n')
    chmodSync(dying, 0o755)
    const card = join(dir, 'dies-card.png')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2040c0:s=640x360', '-frames:v', '1', '-y', card])
    // frames bigger than a pipe holds, so the first write waits on a drain that never comes
    const run = compose({ ffmpeg: dying, ffprobe: 'ffprobe' }, join(dir, 'dies.mp4'), { base: card, scene: { id: 'c', file: 'card.png', out: s(1) }, files: {}, stage: { w: 640, h: 360 }, fps: 24 })
    const got = await Promise.race([run.then(() => 'made', () => 'failed'), new Promise(r => setTimeout(() => r('waited'), 20_000))])
    expect(got).toBe('failed')
    let ran = false
    await Promise.all(Array.from({ length: FF_SLOTS }, () => ffSlot(async () => (ran = true))))
    expect(ran).toBe(true)
  }, 30_000)
})
