/**
 * Beats and hits in a song, found by Studio itself (the libraries that usually do this are GPL, which Conduit can't
 * ship). The method is the textbook one: an onset strength curve from spectral flux on a log spectrum, the tempo from
 * its autocorrelation (weighted toward 120 BPM, an octave either side), then beats placed by dynamic programming so
 * each lands on a strong onset while keeping close to that tempo (Ellis, "Beat Tracking by Dynamic Programming", 2007).
 * Hits are the curve's clear peaks: drums, stabs, the moments a cut can land on.
 */

export const BEAT_SR = 11025
const N = 1024
const HOP = 256

export interface Beats {
  /** Beats a minute, to a tenth. */
  bpm: number
  /** Seconds into the song. */
  beats: number[]
  /** Clear hits, seconds into the song, in time order: the strongest of each close cluster. */
  hits: number[]
  /** Twice or half bpm, when the song counts nearly as well that way (a fast song felt in half time, or the reverse). */
  alsoBpm?: number
  /** How clearly the song repeats at that tempo, 0 to 1: under about 0.2 it has no steady pulse to cut to. */
  steadiness: number
}

/** In-place radix-2 FFT of re/im (length a power of two). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const nr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = nr
      }
    }
  }
}

/** Onset strength per hop: the summed rise of a log-magnitude spectrum, its slow average taken away. */
export function onsetCurve(samples: Float32Array): Float64Array {
  const frames = Math.max(0, Math.floor((samples.length - N) / HOP) + 1)
  const bins = N / 2
  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  let prev = new Float64Array(bins)
  const flux = new Float64Array(frames)
  for (let f = 0; f < frames; f++) {
    const o = f * HOP
    for (let i = 0; i < N; i++) {
      re[i] = samples[o + i] * win[i]
      im[i] = 0
    }
    fft(re, im)
    const cur = new Float64Array(bins)
    let sum = 0
    // above about 30 Hz: the rumble under a song says nothing about its pulse
    for (let k = 3; k < bins; k++) {
      cur[k] = Math.log1p(1000 * Math.hypot(re[k], im[k]))
      const d = cur[k] - prev[k]
      if (d > 0 && f > 0) sum += d
    }
    flux[f] = sum
    prev = cur
  }
  // take away the average over about a third of a second, keep only rises, and scale to unit spread
  const half = Math.round((0.15 * BEAT_SR) / HOP)
  const out = new Float64Array(frames)
  let run = 0
  const pre = new Float64Array(frames + 1)
  for (let f = 0; f < frames; f++) pre[f + 1] = pre[f] + flux[f]
  for (let f = 0; f < frames; f++) {
    const a = Math.max(0, f - half)
    const b = Math.min(frames, f + half + 1)
    out[f] = Math.max(0, flux[f] - (pre[b] - pre[a]) / (b - a))
    run += out[f] * out[f]
  }
  const sd = Math.sqrt(run / Math.max(1, frames)) || 1
  for (let f = 0; f < frames; f++) out[f] /= sd
  return out
}

/** The beat period in hops, from the curve's autocorrelation between 50 and 220 BPM, weighted toward 120. */
export function period(env: Float64Array): number {
  const fps = BEAT_SR / HOP
  const lo = Math.floor((60 * fps) / 220)
  const hi = Math.ceil((60 * fps) / 50)
  // smoothed over about a hop either side, so a period between whole hops still lines its peaks up
  const sm = env.map((_, i) => 0.25 * (env[i - 1] ?? 0) + 0.5 * env[i] + 0.25 * (env[i + 1] ?? 0))
  const score = new Float64Array(hi + 2)
  for (let lag = lo; lag <= hi + 1; lag++) {
    let s = 0
    for (let i = lag; i < sm.length; i++) s += sm[i] * sm[i - lag]
    const bpm = (60 * fps) / lag
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 1) ** 2)
    score[lag] = (s / Math.max(1, env.length - lag)) * w
  }
  let best = lo
  for (let lag = lo; lag <= hi; lag++) if (score[lag] > score[best]) best = lag
  // a parabola through the peak and its neighbours places it between hops
  const a = score[best - 1] ?? 0
  const b = score[best]
  const c = score[best + 1] ?? 0
  const d = a - 2 * b + c
  return d < 0 ? best + (0.5 * (a - c)) / d : best
}

/** Beats as hops: each lands near an onset, spaced close to the period (tightness as in Ellis 2007). */
export function track(env: Float64Array, p: number, tightness = 100): number[] {
  const n = env.length
  if (n === 0 || !(p > 1)) return []
  const score = new Float64Array(n)
  const back = new Int32Array(n).fill(-1)
  const lo = Math.max(1, Math.round(p / 2))
  const hi = Math.round(2 * p)
  for (let t = 0; t < n; t++) {
    let best = 0
    let from = -1
    for (let q = t - hi; q <= t - lo; q++) {
      if (q < 0) continue
      const s = score[q] - tightness * Math.log((t - q) / p) ** 2
      if (from < 0 || s > best) {
        best = s
        from = q
      }
    }
    score[t] = env[t] + (from >= 0 ? Math.max(0, best) : 0)
    back[t] = from >= 0 && best > 0 ? from : -1
  }
  // end on the best-scoring beat in the last period
  let end = n - 1
  for (let t = Math.max(0, n - Math.round(p)); t < n; t++) if (score[t] > score[end]) end = t
  const beats: number[] = []
  for (let t = end; t >= 0; t = back[t]) beats.push(t)
  beats.reverse()
  // beats in the silence before the song starts or after it ends say nothing
  const strong = beats.map(b => Math.max(env[b - 1] ?? 0, env[b], env[b + 1] ?? 0))
  const mean = strong.reduce((x, y) => x + y, 0) / Math.max(1, strong.length)
  let a = 0
  let z = beats.length
  while (a < z && strong[a] < 0.25 * mean) a++
  while (z > a && strong[z - 1] < 0.25 * mean) z--
  return beats.slice(a, z)
}

/** Clear peaks of the curve: a local maximum over about 0.1 s and well above its neighbourhood. */
export function hitsOf(env: Float64Array): number[] {
  const w = Math.round((0.1 * BEAT_SR) / HOP)
  const avg = Math.round((0.5 * BEAT_SR) / HOP)
  const out: number[] = []
  for (let i = 0; i < env.length; i++) {
    let max = true
    for (let k = Math.max(0, i - w); k <= Math.min(env.length - 1, i + w); k++) if (env[k] > env[i] || (env[k] === env[i] && k < i)) max = false
    if (!max) continue
    let s = 0
    let c = 0
    for (let k = Math.max(0, i - avg); k <= Math.min(env.length - 1, i + avg); k++) (s += env[k]), c++
    if (env[i] > 1.5 && env[i] > 2.5 * (s / c)) out.push(i)
  }
  return out
}

/** How clearly the curve repeats at the period: its autocorrelation there against at no lag, 0 to 1. */
export function clarity(env: Float64Array, p: number): number {
  const mean = env.reduce((x, y) => x + y, 0) / Math.max(1, env.length)
  const at = (lag: number) => {
    let s = 0
    for (let i = lag; i < env.length; i++) s += (env[i] - mean) * (env[i - lag] - mean)
    return s / Math.max(1, env.length - lag)
  }
  const zero = at(0)
  if (!(zero > 0)) return 0
  const r = Math.max(at(Math.floor(p)), at(Math.ceil(p)))
  return +Math.max(0, Math.min(1, r / zero)).toFixed(2)
}

/** Twice or half the period, when the curve repeats there nearly as strongly (unweighted) as at the period. */
export function otherCount(env: Float64Array, p: number): number | undefined {
  const sm = env.map((_, i) => 0.25 * (env[i - 1] ?? 0) + 0.5 * env[i] + 0.25 * (env[i + 1] ?? 0))
  const at = (lag: number) => {
    const l = Math.round(lag)
    let s = 0
    for (let i = l; i < sm.length; i++) s += sm[i] * sm[i - l]
    return s / Math.max(1, sm.length - l)
  }
  const here = at(p)
  const fps = BEAT_SR / HOP
  for (const q of [p / 2, p * 2]) {
    const bpm = (60 * fps) / q
    if (bpm >= 40 && bpm <= 240 && at(q) >= 0.8 * here) return q
  }
  return undefined
}

/** Beats, tempo and hits of mono samples at BEAT_SR. */
export function findBeats(samples: Float32Array): Beats {
  const env = onsetCurve(samples)
  // a rise shows most in the frame after the one whose middle it falls near, a hop on
  const s = (hop: number) => +(((hop + 1) * HOP + N / 2) / BEAT_SR).toFixed(3)
  if (env.length < 16 || !env.some(v => v > 0)) return { bpm: 0, beats: [], hits: [], steadiness: 0 }
  const p = period(env)
  const beats = track(env, p)
  const q = otherCount(env, p)
  return { bpm: +((60 * BEAT_SR) / HOP / p).toFixed(1), ...(q ? { alsoBpm: +((60 * BEAT_SR) / HOP / q).toFixed(1) } : {}), beats: beats.map(s), hits: hitsOf(env).map(s), steadiness: beats.length < 4 ? 0 : clarity(env, p) }
}

/** The nearest of sorted times to t, or undefined when none is within tolerance. */
export function nearest(times: number[], t: number, tolerance = Infinity): number | undefined {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (times[m] < t) lo = m + 1
    else hi = m
  }
  const cands = [times[lo - 1], times[lo]].filter((x): x is number => x !== undefined)
  const best = cands.sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0]
  return best !== undefined && Math.abs(best - t) <= tolerance ? best : undefined
}
