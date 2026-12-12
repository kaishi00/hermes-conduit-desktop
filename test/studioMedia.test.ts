// The Cut's assembly is frame-exact: cuts and crossfades land on the frames
// the plan names, whatever the GOP boundaries (Eric, 2026-12-10: preview may
// differ from export in quality, never in editorial timing). Needs FFmpeg.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { assemble, clipFrames, conform, cutKey, encodeArgs, layout, probeFrames, type Tools } from '../src/main/studio/media'

const FPS = 30
const ENCODE = encodeArgs(FPS)

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const tools: Tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
const dir = mkdtempSync(join(tmpdir(), 'studio-media-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const clip = (name: string, color: string, frames: number) => {
  const f = join(dir, name)
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=64x36:r=${FPS}`, '-frames:v', String(frames), ...ENCODE, '-y', f])
  return f
}
const rgbAt = (file: string, n: number) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  const mid = (18 * 64 + 32) * 3
  return [raw[mid], raw[mid + 1], raw[mid + 2]]
}

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('Cut assembly', () => {
  it('cuts and crossfades on the exact frames of the plan', async () => {
    const red = clip('red.mp4', 'red', 60)
    const blue = clip('blue.mp4', 'blue', 60)
    const items = [
      { file: red, in: 7, out: 52 },
      { file: blue, in: 3, out: 40, xfadeIn: 6 }
    ]
    const { starts, frames } = layout(items)
    expect(starts).toEqual([0, 39])
    expect(frames).toBe(45 + 37 - 6)
    const a = await assemble(tools, join(dir, 'parts'), join(dir, 'cuts'), items, null)
    expect(a.frames).toBe(frames)
    expect(await probeFrames(tools, a.file)).toBe(frames)
    const [r1, , b1] = rgbAt(a.file, 38)
    expect(r1).toBeGreaterThan(200)
    expect(b1).toBeLessThan(60)
    const [r2, , b2] = rgbAt(a.file, 39 + 6)
    expect(r2).toBeLessThan(60)
    expect(b2).toBeGreaterThan(200)
    // halfway through the crossfade it is neither
    const [r3, , b3] = rgbAt(a.file, 39 + 3)
    expect(r3).toBeGreaterThan(60)
    expect(b3).toBeGreaterThan(60)
    expect((await assemble(tools, join(dir, 'parts'), join(dir, 'cuts'), items, null)).reused).toBe(true)
  }, 60_000)

  it('conforms a 24 fps clip to Studio frames without changing its length', async () => {
    const src = join(dir, 'shot24.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=24', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src])
    const out = join(dir, 'shot24-conformed.mp4')
    expect(await conform(tools, src, out, { w: 1920, h: 1080 }, FPS)).toBe(2 * FPS)
    const dims = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).toString().trim()
    expect(dims).toBe('960,540')
    const [png] = await clipFrames(tools, src, [1], { size: { w: 1920, h: 1080 }, box: [100, 100, 200, 100], scale: 0.25 })
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    const [jpg] = await clipFrames(tools, src, [0.5], { size: { w: 1920, h: 1080 }, jpeg: true, scale: 0.25 })
    expect(jpg[0]).toBe(0xff)
  }, 60_000)
})

it('makes a new Cut key when the music file is replaced at the same path', () => {
  const song = join(dir, 'song.wav')
  writeFileSync(song, 'mix one')
  const items = [{ file: '/x/a.mp4', in: 0, out: 30 }]
  const k1 = cutKey(items, song)
  writeFileSync(song, 'mix number two')
  utimesSync(song, new Date(), new Date(Date.now() + 5000))
  expect(cutKey(items, song)).not.toBe(k1)
  expect(cutKey(items, null)).toBe(cutKey(items, null))
})
