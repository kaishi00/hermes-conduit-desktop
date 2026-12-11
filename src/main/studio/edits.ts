/**
 * The plan's editing operations as an agent sends them and as cut.json keeps them: checked, with an error that
 * says what to send instead (strict, for an agent's change), or the parts that don't hold up left out (lenient,
 * for a cut.json edited by hand). Times are seconds or { value, rate }, kept as given.
 */
import { seconds, STUDIO_EASES, type AudioClip, type Ease, type Hold, type Layer, type MoveKey, type Plan, type PlanScene, type RationalTime, type RemapKey, type Shake } from '../../shared/studio'

export const LIMITS = { keys: 200, holds: 50, remap: 200, shake: 50, layers: 8, audio: 200 } as const

/** Thrown for an agent's field that doesn't hold up; the message says what it should be. */
export class EditError extends Error {}

/** Names a file the plan uses: a shelf slot (asset) or a file; returns the plan's path for it. */
export type FileOf = (x: { file?: unknown; asset?: unknown; version?: unknown }, what: 'picture' | 'sound', label: string) => string

type Raw = Record<string, unknown>

/** A time in a block: seconds (a number) or { value, rate }; never negative. */
export function blockTime(v: unknown): RationalTime | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? { value: Math.round(v * 1e6) / 1e6, rate: 1 } : undefined
  if (!v || typeof v !== 'object') return undefined
  const t = v as Raw
  const value = Number(t.value)
  const rate = Number(t.rate)
  return Number.isFinite(value) && value >= 0 && Number.isFinite(rate) && rate > 0 && rate < 1e6 ? { value, rate } : undefined
}

class Checker {
  constructor(
    readonly strict: boolean,
    readonly fileOf?: FileOf
  ) {}

  fail(msg: string): undefined {
    if (this.strict) throw new EditError(msg)
    return undefined
  }

  num(x: Raw, k: string, label: string, lo: number, hi: number, what: string): number | undefined {
    const v = x[k]
    if (v === undefined || v === null) return undefined
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return this.fail(`${label}: ${k} is ${what}`)
    return v
  }

  time(x: Raw, k: string, label: string, required = false): RationalTime | undefined {
    if (x[k] === undefined || x[k] === null) return required ? this.fail(`${label}: ${k} is needed (seconds, or { value, rate })`) : undefined
    return blockTime(x[k]) ?? this.fail(`${label}: ${k} is seconds, 0 or more, or { value, rate }`)
  }

  ease(x: Raw, label: string): Ease | undefined {
    if (x.ease === undefined || x.ease === null) return undefined
    return (STUDIO_EASES as readonly string[]).includes(x.ease as string) ? (x.ease as Ease) : this.fail(`${label}: ease is ${STUDIO_EASES.join(', ')}`)
  }

  list(v: unknown, label: string, max: number): Raw[] | undefined {
    if (v === undefined || v === null) return undefined
    if (!Array.isArray(v) || v.length > max) return this.fail(`${label} is a list of at most ${max}`)
    return v.filter(e => (e && typeof e === 'object' && !Array.isArray(e) ? true : !!this.fail(`${label}: each one is an object`))) as Raw[]
  }

  /** Keys in time order; a key with nothing in it, or two at one moment, doesn't hold up. */
  keys(v: unknown, label: string): MoveKey[] | undefined {
    const raw = this.list(v, label, LIMITS.keys)
    if (!raw) return undefined
    const out: MoveKey[] = []
    for (const [i, x] of raw.entries()) {
      const l = `${label} ${i + 1}`
      const at = this.time(x, 'at', l, true)
      if (!at) continue
      const k: MoveKey = { at }
      const set = <K extends 'scale' | 'x' | 'y' | 'rotate' | 'opacity'>(n: K, lo: number, hi: number, what: string) => {
        const val = this.num(x, n, l, lo, hi, what)
        if (val !== undefined) k[n] = val
      }
      set('scale', 0.01, 20, '0.01 to 20 (1 is the picture as it fits the frame)')
      set('x', -20000, 20000, "pixels of the production's frame, right of the centre")
      set('y', -20000, 20000, "pixels of the production's frame, down from the centre")
      set('rotate', -3600, 3600, 'degrees, clockwise')
      set('opacity', 0, 1, '0 to 1')
      const e = this.ease(x, l)
      if (e) k.ease = e
      if (Object.keys(k).length === 1 || (Object.keys(k).length === 2 && k.ease)) {
        this.fail(`${l}: a key sets scale, x, y, rotate or opacity`)
        continue
      }
      out.push(k)
    }
    out.sort((a, b) => seconds(a.at) - seconds(b.at))
    for (let i = 1; i < out.length; i++) if (seconds(out[i].at) === seconds(out[i - 1].at)) return this.fail(`${label}: two keys at ${seconds(out[i].at)} s; put their values in one`)
    return out.length ? out : undefined
  }

  holds(v: unknown, label: string): Hold[] | undefined {
    const raw = this.list(v, label, LIMITS.holds)
    if (!raw) return undefined
    const out: Hold[] = []
    for (const [i, x] of raw.entries()) {
      const at = this.time(x, 'at', `${label} ${i + 1}`, true)
      const len = this.time(x, 'for', `${label} ${i + 1}`, true)
      if (at && len && len.value > 0) out.push({ at, for: len })
      else if (at && len) this.fail(`${label} ${i + 1}: for is longer than 0`)
    }
    return out.length ? out.sort((a, b) => seconds(a.at) - seconds(b.at)) : undefined
  }

  remap(v: unknown, label: string): RemapKey[] | undefined {
    const raw = this.list(v, label, LIMITS.remap)
    if (!raw) return undefined
    const out: RemapKey[] = []
    for (const [i, x] of raw.entries()) {
      const l = `${label} ${i + 1}`
      const at = this.time(x, 'at', l, true)
      const src = this.time(x, 'src', l, true)
      if (!at || !src) continue
      const k: RemapKey = { at, src }
      const e = this.ease(x, l)
      if (e) k.ease = e
      out.push(k)
    }
    out.sort((a, b) => seconds(a.at) - seconds(b.at))
    if (out.length === 1) return this.fail(`${label}: a remap needs two keys or more (the last is the scene's end)`)
    for (let i = 1; i < out.length; i++) {
      if (seconds(out[i].at) <= seconds(out[i - 1].at)) return this.fail(`${label}: two keys at ${seconds(out[i].at)} s`)
      // the picture is read forward only: a reverse is a render of its own (a command, or a reversed clip)
      if (seconds(out[i].src) < seconds(out[i - 1].src)) return this.fail(`${label}: src only goes forward (key ${i + 1} goes back); render a reverse as a clip of its own`)
    }
    return out.length ? out : undefined
  }

  shake(v: unknown, label: string): Shake[] | undefined {
    const raw = this.list(v, label, LIMITS.shake)
    if (!raw) return undefined
    const out: Shake[] = []
    for (const [i, x] of raw.entries()) {
      const l = `${label} ${i + 1}`
      const at = this.time(x, 'at', l, true)
      const len = this.time(x, 'for', l, true)
      const amount = x.amount === undefined ? this.fail(`${l}: amount is needed (pixels)`) : this.num(x, 'amount', l, 0, 500, 'pixels, up to 500')
      const freq = this.num(x, 'freq', l, 0.1, 60, 'shakes a second, 0.1 to 60')
      if (!at || !len || amount === undefined) continue
      out.push({ at, for: len, amount, ...(freq !== undefined ? { freq } : {}) })
    }
    return out.length ? out : undefined
  }

  layers(v: unknown, label: string): Layer[] | undefined {
    const raw = this.list(v, label, LIMITS.layers)
    if (!raw) return undefined
    const out: Layer[] = []
    for (const [i, x] of raw.entries()) {
      const l = `${label} ${i + 1}`
      let file: string | undefined
      if (this.fileOf) file = this.fileOf(x, 'picture', l)
      else if (typeof x.file === 'string' && x.file) file = x.file
      if (!file) {
        this.fail(`${l}: file (or asset) is the picture`)
        continue
      }
      const layer: Layer = { file }
      for (const k of ['at', 'in', 'for'] as const) {
        const t = this.time(x, k, l)
        if (t) layer[k] = t
      }
      if (x.fit !== undefined && x.fit !== null) {
        if (x.fit === 'none' || x.fit === 'contain' || x.fit === 'cover') {
          if (x.fit !== 'none') layer.fit = x.fit
        } else this.fail(`${l}: fit is none, contain or cover`)
      }
      const keys = this.keys(x.keys, `${l} keys`)
      if (keys) layer.keys = keys
      out.push(layer)
    }
    return out.length ? out : undefined
  }

  audio(v: unknown, label: string, scenes: string[]): AudioClip[] | undefined {
    const raw = this.list(v, label, LIMITS.audio)
    if (!raw) return undefined
    const out: AudioClip[] = []
    for (const [i, x] of raw.entries()) {
      const l = `${label} ${i + 1}`
      let file: string | undefined
      if (this.fileOf) file = this.fileOf(x, 'sound', l)
      else if (typeof x.file === 'string' && x.file) file = x.file
      if (!file) {
        this.fail(`${l}: file (or asset) is the sound`)
        continue
      }
      const c: AudioClip = { file }
      for (const k of ['at', 'in', 'out', 'fadeIn', 'fadeOut'] as const) {
        const t = this.time(x, k, l)
        if (t && (t.value > 0 || k === 'in' || k === 'at')) c[k] = t
      }
      if (c.in && c.out && seconds(c.out) <= seconds(c.in)) {
        this.fail(`${l}: out comes after in`)
        continue
      }
      if (typeof x.scene === 'string' && x.scene) {
        if (!scenes.includes(x.scene)) {
          this.fail(`${l}: there is no scene ${x.scene}; at counts from a scene's start in the Cut, or from the Cut's first frame without one`)
          continue
        }
        c.scene = x.scene
      }
      const gain = this.num(x, 'gain', l, -60, 24, 'dB, -60 to 24 (0 as it is)')
      if (gain) c.gain = gain
      out.push(c)
    }
    return out.length ? out : undefined
  }
}

const OPS = ['speed', 'holds', 'remap', 'keys', 'shake', 'layers'] as const

/**
 * A scene's editing operations from `x` over `sc` (strict: an agent's fields, null taking one away; lenient: a
 * scene from cut.json). Returns the scene with them.
 */
export function sceneOps(sc: PlanScene, x: Raw, o: { strict: boolean; fileOf?: FileOf }): PlanScene {
  const c = new Checker(o.strict, o.fileOf)
  const out: PlanScene = { ...sc }
  const label = `scene ${sc.id}`
  for (const k of OPS) {
    if (x[k] === undefined) continue
    if (x[k] === null) {
      delete out[k]
      continue
    }
    if (k === 'speed') {
      const v = c.num(x, 'speed', label, 0.1, 10, 'how many times as fast, 0.1 to 10 (1 as it is)')
      if (v === undefined || v === 1) delete out.speed
      else out.speed = v
      continue
    }
    const v = k === 'holds' ? c.holds(x[k], `${label} holds`) : k === 'remap' ? c.remap(x[k], `${label} remap`) : k === 'keys' ? c.keys(x[k], `${label} keys`) : k === 'shake' ? c.shake(x[k], `${label} shake`) : c.layers(x[k], `${label} layers`)
    if (v) (out as unknown as Record<string, unknown>)[k] = v
    else delete out[k]
  }
  if (out.remap && (out.speed || out.holds) && o.strict) throw new EditError(`${label}: a remap sets the timing itself; take speed and holds away (null) to use one`)
  return out
}

/** The plan's sound fields from `x` over `plan`. */
export function planSound(plan: Plan, x: Raw, o: { strict: boolean; fileOf?: FileOf }): Plan {
  const c = new Checker(o.strict, o.fileOf)
  const out: Plan = { ...plan }
  if (x.musicGain !== undefined) {
    const g = x.musicGain === null ? 0 : c.num(x, 'musicGain', 'music', -60, 24, 'dB, -60 to 24 (0 as it is)')
    if (g) out.musicGain = g
    else delete out.musicGain
  }
  for (const k of ['musicFadeIn', 'musicFadeOut'] as const) {
    if (x[k] === undefined) continue
    const v = x[k] === null ? 0 : c.num(x, k, 'music', 0, 600, 'seconds, 0 or more')
    if (v) out[k] = Math.round(v * 1000) / 1000
    else delete out[k]
  }
  if (x.audio !== undefined) {
    const a = x.audio === null ? undefined : c.audio(x.audio, 'audio', plan.scenes.map(s => s.id))
    if (a) out.audio = a
    else delete out.audio
  }
  return out
}
