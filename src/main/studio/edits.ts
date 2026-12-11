/**
 * A scene's operations and the Cut's sounds as an agent sends them and as cut.json keeps them: checked, with an
 * error that says what to send instead (strict, for an agent's change), or the parts that don't hold up left
 * out (lenient, for a cut.json edited by hand). The Studio window writes the same shapes.
 */
import { STUDIO_BLENDS, STUDIO_EASES, type AudioClip, type Blend, type Op, type OpName, type Param, type ParamKey, type Plan, type PlanScene } from '../../shared/studio'

export const LIMITS = { ops: 32, keys: 500, audio: 200 } as const

/** Thrown for an agent's field that doesn't hold up; the message says what it should be. */
export class EditError extends Error {}

/** Names a file the plan uses: a shelf slot (asset) or a file; returns the plan's path for it. */
export type FileOf = (x: { file?: unknown; asset?: unknown; version?: unknown }, what: 'picture' | 'sound', label: string) => string

type Raw = Record<string, unknown>

interface Range {
  lo: number
  hi: number
  what: string
}

const PX: Range = { lo: -20000, hi: 20000, what: "the production's pixels" }
const EDGE: Range = { lo: 0, hi: 20000, what: "the production's pixels, 0 or more" }
const PLACEMENT: Record<string, Range> = {
  x: PX,
  y: PX,
  scale: { lo: 0.01, hi: 20, what: '0.01 to 20 (1 as it fits the frame)' },
  rotate: { lo: -3600, hi: 3600, what: 'degrees, clockwise' },
  anchorX: PX,
  anchorY: PX,
  opacity: { lo: 0, hi: 1, what: '0 to 1' }
}
/** Each operation's numbers, and what each may be. */
const PARAMS: Record<OpName, Record<string, Range>> = {
  speed: { rate: { lo: 0.05, hi: 20, what: 'how many times as fast, 0.05 to 20 (1 as it is)' } },
  reverse: {},
  freeze: {},
  remap: { src: { lo: 0, hi: 1e6, what: 'seconds in the source, 0 or more' } },
  flip: {},
  crop: { left: EDGE, right: EDGE, top: EDGE, bottom: EDGE },
  transform: PLACEMENT,
  shake: { amount: { lo: 0, hi: 500, what: 'pixels, up to 500' }, freq: { lo: 0.1, hi: 60, what: 'shakes a second, 0.1 to 60' } },
  dip: { amount: { lo: 0, hi: 1, what: '0 (none) to 1 (all colour)' } },
  layer: PLACEMENT
}
/** The fields each operation takes that aren't numbers. */
const FIELDS: Record<OpName, string[]> = { speed: [], reverse: [], freeze: ['at', 'for'], remap: [], flip: ['h', 'v'], crop: [], transform: [], shake: ['seed'], dip: ['color'], layer: ['file', 'asset', 'version', 'at', 'in', 'for', 'fit', 'blend'] }

export const OP_NAMES = Object.keys(PARAMS) as OpName[]

class Checker {
  constructor(
    readonly strict: boolean,
    readonly fileOf?: FileOf
  ) {}

  fail(msg: string): undefined {
    if (this.strict) throw new EditError(msg)
    return undefined
  }

  /** A constant or keys: [{ t, v, ease }], t in seconds, in time order, at most one key a moment. */
  param(v: unknown, label: string, r: Range): Param | undefined {
    if (typeof v === 'number') return Number.isFinite(v) && v >= r.lo && v <= r.hi ? v : this.fail(`${label} is ${r.what}`)
    if (!Array.isArray(v)) return this.fail(`${label} is a number (${r.what}) or keys: [{ "t": seconds, "v": value, "ease": "easeInOut" }]`)
    if (!v.length || v.length > LIMITS.keys) return this.fail(`${label}: 1 to ${LIMITS.keys} keys`)
    const out: ParamKey[] = []
    for (const [i, k] of v.entries()) {
      const x = (k && typeof k === 'object' ? k : {}) as Raw
      if (typeof x.t !== 'number' || !Number.isFinite(x.t) || x.t < 0) return this.fail(`${label} key ${i + 1}: t is seconds, 0 or more`)
      if (typeof x.v !== 'number' || !Number.isFinite(x.v) || x.v < r.lo || x.v > r.hi) return this.fail(`${label} key ${i + 1}: v is ${r.what}`)
      const key: ParamKey = { t: Math.round(x.t * 1e6) / 1e6, v: x.v }
      if (x.ease !== undefined && x.ease !== null) {
        if (!(STUDIO_EASES as readonly string[]).includes(x.ease as string)) return this.fail(`${label} key ${i + 1}: ease is ${STUDIO_EASES.join(', ')}`)
        if (x.ease !== 'linear') key.ease = x.ease as ParamKey['ease']
      }
      out.push(key)
    }
    out.sort((a, b) => a.t - b.t)
    for (let i = 1; i < out.length; i++) if (out[i].t === out[i - 1].t) return this.fail(`${label}: two keys at ${out[i].t} s`)
    return out
  }

  secs(x: Raw, k: string, label: string, required = false): number | undefined {
    const v = x[k]
    if (v === undefined || v === null) return required ? this.fail(`${label}: ${k} is needed (seconds)`) : undefined
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 1e6) / 1e6 : this.fail(`${label}: ${k} is seconds, 0 or more`)
  }

  op(x: Raw, label: string): Op | undefined {
    const name = x.op as OpName
    if (!OP_NAMES.includes(name)) return this.fail(`${label}: op is one of ${OP_NAMES.join(', ')}`)
    const out: Raw = { op: name }
    if (x.id !== undefined && x.id !== null) {
      if (typeof x.id !== 'string' || !/^[\w-]{1,40}$/.test(x.id)) return this.fail(`${label}: id is 1 to 40 letters, digits, - or _`)
      out.id = x.id
    }
    for (const [k, r] of Object.entries(PARAMS[name])) {
      if (x[k] === undefined || x[k] === null) continue
      const p = this.param(x[k], `${label} ${k}`, r)
      if (p === undefined) return undefined
      out[k] = p
    }
    switch (name) {
      case 'speed':
        if (out.rate === undefined) return this.fail(`${label}: speed needs rate`)
        break
      case 'remap':
        if (!Array.isArray(out.src) || out.src.length < 2) return this.fail(`${label}: a remap's src is keys, two or more (the last key is the scene's end)`)
        break
      case 'freeze': {
        const at = this.secs(x, 'at', label, true)
        const len = this.secs(x, 'for', label, true)
        if (at === undefined || len === undefined) return undefined
        if (!(len > 0)) return this.fail(`${label}: for is longer than 0`)
        Object.assign(out, { at, for: len })
        break
      }
      case 'flip':
        if (x.h === true) out.h = true
        if (x.v === true) out.v = true
        if (!out.h && !out.v) return this.fail(`${label}: flip h (left to right), v (upside down), or both`)
        break
      case 'shake':
        if (out.amount === undefined) return this.fail(`${label}: shake needs amount (pixels)`)
        if (x.seed !== undefined && x.seed !== null) {
          if (typeof x.seed !== 'number' || !Number.isInteger(x.seed)) return this.fail(`${label}: seed is a whole number`)
          out.seed = x.seed
        }
        break
      case 'dip':
        if (typeof x.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(x.color)) return this.fail(`${label}: color is #rrggbb`)
        if (out.amount === undefined) return this.fail(`${label}: dip needs amount (0 to 1; keys make a flash or a dip)`)
        out.color = x.color.toLowerCase()
        break
      case 'layer': {
        const file = this.fileOf ? this.fileOf(x, 'picture', label) : typeof x.file === 'string' && x.file ? x.file : undefined
        if (!file) return this.fail(`${label}: file (or asset) is the picture`)
        out.file = file
        for (const k of ['at', 'in', 'for'] as const) {
          const v = this.secs(x, k, label)
          if (v === undefined) {
            if (x[k] !== undefined && x[k] !== null) return undefined
            continue
          }
          if (k !== 'for' || v > 0) out[k] = v
        }
        if (x.fit !== undefined && x.fit !== null && x.fit !== 'none') {
          if (x.fit !== 'contain' && x.fit !== 'cover') return this.fail(`${label}: fit is none, contain or cover`)
          out.fit = x.fit
        }
        if (x.blend !== undefined && x.blend !== null && x.blend !== 'normal') {
          if (!(STUDIO_BLENDS as readonly string[]).includes(x.blend as string)) return this.fail(`${label}: blend is ${STUDIO_BLENDS.join(', ')}`)
          out.blend = x.blend as Blend
        }
        break
      }
    }
    return out as unknown as Op
  }

  /** A stack of ops; each gets an id (its op and a number) if it has none, so a change can name it. */
  ops(v: unknown, label: string): Op[] | undefined {
    if (v === undefined || v === null) return undefined
    if (!Array.isArray(v) || v.length > LIMITS.ops) return this.fail(`${label}s are a list of at most ${LIMITS.ops}`)
    const out: Op[] = []
    for (const [i, x] of v.entries()) {
      const o = x && typeof x === 'object' && !Array.isArray(x) ? this.op(x as Raw, `${label} ${i + 1}`) : this.fail(`${label} ${i + 1} is an object with op`)
      if (o) out.push(o)
    }
    const ids = new Set<string>()
    for (const o of out) {
      if (o.id && ids.has(o.id)) return this.fail(`${label}s: two called ${o.id}`)
      if (o.id) ids.add(o.id)
    }
    for (const o of out) {
      if (o.id) continue
      let n = 1
      while (ids.has(`${o.op}${n}`)) n++
      o.id = `${o.op}${n}`
      ids.add(o.id)
    }
    if (out.filter(o => o.op === 'remap').length > 1) return this.fail(`${label}s: one remap at most`)
    return out.length ? out : undefined
  }

  audio(v: unknown, label: string, scenes: string[]): AudioClip[] | undefined {
    if (v === undefined || v === null) return undefined
    if (!Array.isArray(v) || v.length > LIMITS.audio) return this.fail(`${label} is a list of at most ${LIMITS.audio}`)
    const out: AudioClip[] = []
    for (const [i, raw] of v.entries()) {
      const l = `${label} ${i + 1}`
      const x = (raw && typeof raw === 'object' ? raw : {}) as Raw
      const file = this.fileOf ? this.fileOf(x, 'sound', l) : typeof x.file === 'string' && x.file ? x.file : undefined
      if (!file) {
        this.fail(`${l}: file (or asset) is the sound`)
        continue
      }
      const c: AudioClip = { file }
      if (x.id !== undefined && x.id !== null) {
        if (typeof x.id !== 'string' || !/^[\w-]{1,40}$/.test(x.id)) {
          this.fail(`${l}: id is 1 to 40 letters, digits, - or _`)
          continue
        }
        c.id = x.id
      }
      for (const k of ['at', 'in', 'out', 'fadeIn', 'fadeOut'] as const) {
        const t = this.secs(x, k, l)
        if (t !== undefined && (t > 0 || k === 'in' || k === 'at')) c[k] = t
      }
      if (c.in !== undefined && c.out !== undefined && c.out <= c.in) {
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
      if (x.gain !== undefined && x.gain !== null) {
        const g = this.param(x.gain, `${l} gain`, { lo: -60, hi: 24, what: 'dB, -60 to 24 (0 as it is)' })
        if (g !== undefined && g !== 0) c.gain = g
      }
      out.push(c)
    }
    const ids = new Set<string>()
    for (const c of out) {
      if (c.id && ids.has(c.id)) return this.fail(`${label}: two sounds called ${c.id}`)
      if (c.id) ids.add(c.id)
    }
    let n = 1
    for (const c of out) {
      if (c.id) continue
      while (ids.has(`sound${n}`)) n++
      c.id = `sound${n}`
      ids.add(c.id)
    }
    return out.length ? out : undefined
  }
}

/** A scene's ops from `x.ops` over `sc` (strict: an agent's, null taking them away; lenient: from cut.json). */
export function sceneOps(sc: PlanScene, x: Raw, o: { strict: boolean; fileOf?: FileOf }): PlanScene {
  if (x.ops === undefined) return sc
  const out: PlanScene = { ...sc }
  const ops = new Checker(o.strict, o.fileOf).ops(x.ops, `scene ${sc.id} op`)
  if (ops) out.ops = ops
  else delete out.ops
  return out
}

/** The plan's sound fields from `x` over `plan`. */
export function planSound(plan: Plan, x: Raw, o: { strict: boolean; fileOf?: FileOf }): Plan {
  const c = new Checker(o.strict, o.fileOf)
  const out: Plan = { ...plan }
  if (x.musicGain !== undefined) {
    const g = x.musicGain === null ? 0 : c.param(x.musicGain, 'musicGain', { lo: -60, hi: 24, what: 'dB, -60 to 24 (0 as it is)' })
    if (g) out.musicGain = g
    else delete out.musicGain
  }
  for (const k of ['musicFadeIn', 'musicFadeOut'] as const) {
    if (x[k] === undefined) continue
    const v = x[k] === null ? 0 : c.secs(x, k, 'music')
    if (v) out[k] = v
    else delete out[k]
  }
  if (x.audio !== undefined) {
    const a = x.audio === null ? undefined : c.audio(x.audio, 'audio', plan.scenes.map(s => s.id))
    if (a) out.audio = a
    else delete out.audio
  }
  return out
}

/**
 * Values changed alone: `{ scene, op (its id), param, value }` for an operation's, `{ sound (its id), param, value }`
 * for a sound's; value a constant, keys or (where it may be left out) null. Checked as the whole would be.
 */
export function applySet(plan: Plan, sets: unknown, o: { fileOf?: FileOf }): Plan {
  const list = Array.isArray(sets) ? sets : [sets]
  if (!list.length || list.length > 200) throw new EditError('set is one change, or a list of at most 200')
  const out: Plan = { ...plan, scenes: plan.scenes.map(s => ({ ...s, ...(s.ops ? { ops: [...s.ops] } : {}) })), ...(plan.audio ? { audio: [...plan.audio] } : {}) }
  for (const [i, raw] of list.entries()) {
    const x = (raw && typeof raw === 'object' ? raw : {}) as Raw
    const l = `set ${i + 1}`
    const param = typeof x.param === 'string' ? x.param : ''
    if (!param || param === 'op' || param === 'id') throw new EditError(`${l}: param names the value to change (scale, x, rate…)`)
    if (x.value === undefined) throw new EditError(`${l}: value is the new value (a number, keys, or null to take it away)`)
    const naming = param === 'file' || param === 'asset' || param === 'version'
    if (typeof x.sound === 'string') {
      const at = out.audio?.findIndex(s => s.id === x.sound) ?? -1
      if (at < 0) throw new EditError(`${l}: there is no sound ${x.sound}; plan lists them with their ids`)
      const cur = out.audio![at] as unknown as Raw
      const next: Raw = naming ? { ...cur, file: undefined, [param]: x.value } : { ...cur, [param]: x.value }
      if (x.value === null) delete next[param]
      out.audio![at] = new Checker(true, naming ? o.fileOf : undefined).audio([next], l, out.scenes.map(s => s.id))![0]
      continue
    }
    const sc = out.scenes.find(s => s.id === x.scene)
    if (!sc) throw new EditError(`${l}: there is no scene ${String(x.scene)}; plan lists them`)
    const at = sc.ops?.findIndex(op => op.id === x.op) ?? -1
    if (at < 0) throw new EditError(`${l}: scene ${sc.id} has no operation ${String(x.op)}${sc.ops?.length ? ` (it has ${sc.ops.map(op => op.id).join(', ')})` : ''}; add one with edit`)
    const cur = sc.ops![at] as unknown as Raw
    const name = cur.op as OpName
    const known = [...Object.keys(PARAMS[name]), ...FIELDS[name]]
    if (!known.includes(param)) throw new EditError(`${l}: ${name} has no ${param}${known.length ? ` (it takes ${known.join(', ')})` : ''}`)
    // a layer keeps the picture the plan names unless the change names another
    const next: Raw = naming ? { ...cur, file: undefined, [param]: x.value } : { ...cur, [param]: x.value }
    if (x.value === null) delete next[param]
    sc.ops![at] = new Checker(true, naming ? o.fileOf : undefined).op(next, `${l} (${sc.id} ${String(cur.id)})`)!
  }
  return out
}
