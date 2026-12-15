// The host's engine opens every film it keeps, and each production renders on
// its own: FFmpeg runs share FF_SLOTS across films, so N films with work
// waiting never start N FFmpegs at once (notifier#1569).
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FF_SLOTS, ff, ffSlot } from '../src/main/studio/media'

const dir = mkdtempSync(join(tmpdir(), 'studio-ff-slots-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('FFmpeg slots', () => {
  it('runs at most FF_SLOTS at once and the rest in the order they asked', async () => {
    expect(FF_SLOTS).toBeGreaterThanOrEqual(2)
    expect(FF_SLOTS).toBeLessThanOrEqual(3)
    let running = 0
    let most = 0
    const started: number[] = []
    const ends: (() => void)[] = []
    const runs = Array.from({ length: FF_SLOTS * 3 }, (_, i) =>
      ffSlot(async () => {
        started.push(i)
        most = Math.max(most, ++running)
        await new Promise<void>(r => ends.push(r))
        running--
        return i
      })
    )
    const tick = () => new Promise(r => setTimeout(r, 5))
    while (started.length < runs.length) {
      await tick()
      expect(running).toBeLessThanOrEqual(FF_SLOTS)
      ends.shift()?.()
    }
    while (ends.length) ends.shift()!()
    expect(await Promise.all(runs)).toEqual(runs.map((_, i) => i))
    expect(most).toBe(FF_SLOTS)
    expect(started).toEqual(runs.map((_, i) => i))
  })

  it('gives its slot back when a run fails', async () => {
    const failed = Array.from({ length: FF_SLOTS + 1 }, () => ffSlot(() => Promise.reject(new Error('no'))))
    for (const f of failed) await expect(f).rejects.toThrow('no')
    const ok = await Promise.all(Array.from({ length: FF_SLOTS + 1 }, (_, i) => ffSlot(async () => i)))
    expect(ok.length).toBe(FF_SLOTS + 1)
  })

  it.skipIf(process.platform === 'win32')('holds real FFmpeg runs to the slots', async () => {
    // a stand-in FFmpeg that takes 300 ms: FF_SLOTS * 2 of them take two turns, not one
    const fake = join(dir, 'ffmpeg')
    writeFileSync(fake, '#!/bin/sh\nsleep 0.3\n')
    chmodSync(fake, 0o755)
    const t0 = Date.now()
    await Promise.all(Array.from({ length: FF_SLOTS * 2 }, () => ff({ ffmpeg: fake, ffprobe: fake }, ['-i', 'x', 'y'])))
    expect(Date.now() - t0).toBeGreaterThanOrEqual(550)
  })
})
