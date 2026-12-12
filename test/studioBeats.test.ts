import { describe, expect, it } from 'vitest'
import { BEAT_SR, findBeats, nearest } from '../src/main/studio/beats'

/** A click track: a short decaying noise burst on every beat, louder on each bar's first, over quiet noise. */
function clicks(bpm: number, seconds: number, start = 0, seed = 7): Float32Array {
  const out = new Float32Array(Math.round(seconds * BEAT_SR))
  let s = seed
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  for (let i = 0; i < out.length; i++) out[i] = 0.01 * rnd()
  const step = 60 / bpm
  for (let k = 0, t = start; t < seconds; k++, t += step) {
    const at = Math.round(t * BEAT_SR)
    const amp = k % 4 === 0 ? 0.9 : 0.6
    for (let i = 0; i < 400 && at + i < out.length; i++) out[at + i] += amp * rnd() * Math.exp(-i / 80)
  }
  return out
}

describe('beats', () => {
  it('finds the tempo and lands each beat on its click', () => {
    for (const bpm of [96, 120, 140]) {
      const start = 0.37
      const b = findBeats(clicks(bpm, 20, start))
      expect(Math.abs(b.bpm - bpm)).toBeLessThan(1.5)
      expect(b.beats.length).toBeGreaterThan(((20 - start) * bpm) / 60 - 3)
      const step = 60 / bpm
      // every beat within 25 ms of a click
      for (const t of b.beats) {
        const k = Math.round((t - start) / step)
        expect(Math.abs(t - (start + k * step))).toBeLessThan(0.025)
      }
      expect(b.steadiness).toBeGreaterThan(0.5)
      expect(b.hits.length).toBeGreaterThan(10)
    }
  })

  it('counts a drum pattern in quarter notes, not its eighth-note hats', () => {
    const bpm = 100
    const seconds = 16
    const out = new Float32Array(seconds * BEAT_SR)
    let s = 11
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
    const step = 60 / bpm
    for (let k = 0; k * step < seconds; k++) {
      const at = Math.round(k * step * BEAT_SR)
      // kick on 1 and 3, snare on 2 and 4: low thump or noise burst
      for (let i = 0; i < 2000 && at + i < out.length; i++) out[at + i] += k % 2 === 0 ? 0.9 * Math.sin((2 * Math.PI * 60 * i) / BEAT_SR) * Math.exp(-i / 500) : 0.7 * rnd() * Math.exp(-i / 300)
      // hats on every eighth, quiet
      for (const h of [0, 0.5]) {
        const ha = Math.round((k + h) * step * BEAT_SR)
        for (let i = 0; i < 200 && ha + i < out.length; i++) out[ha + i] += 0.15 * rnd() * Math.exp(-i / 40)
      }
    }
    const b = findBeats(out)
    expect(Math.abs(b.bpm - bpm)).toBeLessThan(1.5)
    for (const t of b.beats) expect(Math.abs(t - Math.round(t / step) * step)).toBeLessThan(0.03)
  })

  it('finds no steady pulse in noise and nothing in silence', () => {
    const noise = new Float32Array(10 * BEAT_SR)
    let s = 3
    for (let i = 0; i < noise.length; i++) noise[i] = (((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1) * 0.3
    expect(findBeats(noise).steadiness).toBeLessThan(0.2)
    const quiet = findBeats(new Float32Array(BEAT_SR * 5))
    expect(quiet.beats).toEqual([])
    expect(findBeats(new Float32Array(100)).bpm).toBe(0)
  })

  it('snaps to the nearest time within a tolerance', () => {
    expect(nearest([0.5, 1, 1.5], 1.2)).toBe(1)
    expect(nearest([0.5, 1, 1.5], 1.3)).toBe(1.5)
    expect(nearest([0.5, 1, 1.5], 3, 0.2)).toBeUndefined()
    expect(nearest([], 1)).toBeUndefined()
  })
})
