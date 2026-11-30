/**
 * The call orb's looks and motion, ported from the phone's LiquidOrbView
 * (hermes-conduit Conduit/Views/LiquidOrb/LiquidOrbView.swift) so a call
 * looks the same on both: Liquid Orb Editor's "Siri" liquid glass preset in
 * Conduit's gold and blue, calm at rest, a slow cool blue while it listens,
 * fast bright gold while Hermes speaks. CallOrb.tsx draws it with WebGL.
 *
 * Each look is the 136 floats the shader's uniform block holds (40 controls,
 * then 24 colours as vec4s), the editor's export copied from the phone. To
 * retune it, change the phone's seeds first and copy them here.
 */
import type { CallPhase } from './call'

export type LiquidOrbState = 'idle' | 'listening' | 'speaking'

/** Smoothed 0...1 levels the editor's audio response reads. */
export interface LiquidOrbAudio {
  low: number
  mid: number
  high: number
  all: number
}

export const UNIFORM_FLOATS = 136
/** Where the colours start: they blend in sRGB-linear space. */
export const COLOR_OFFSET = 40
/** Seconds to light up, and to settle back to idle. */
export const ACTIVATION_S = 0.22
export const SETTLE_S = 0.65

// Index of each control the motion changes, in the shader's Uniforms order.
const U = { width: 0, height: 1, time: 2, speed: 3, radius: 4, warp: 6, sheen: 10, exposure: 14, contourDeform: 21 } as const

const IDLE = [
  1, 1, 0, 0.2460000067949295, 0.7200000286102295, 0.3384000062942505, 1.6640000343322754, 0.23999999463558197,
  1.9800000190734863, 0.11999999731779099, 0.2800000011920929, 0.23999999463558197, 0.18000000715255737, 0.18000000715255737, 1.3600000143051147, 9,
  0.004999999888241291, 0, 0, 1, 0.4399999976158142, 0, 2, 0.41999998688697815,
  0.7699999809265137, 0.23000000417232513, 65, 0, 0, 1, 0.2199999988079071, 0.25,
  0.7200000286102295, 5, 0.41999998688697815, 1.25, 0.550000011920929, 0.30000001192092896, 1.2000000476837158, 0.699999988079071,
  0.7098039388656616, 0.6078431606292725, 0.4156862795352936, 1, 0.3686274588108063, 0.4588235318660736, 0.5960784554481506, 1,
  0.6039215922355652, 0.5058823823928833, 0.3450980484485626, 1, 0.33725491166114807, 0.40392157435417175, 0.6039215922355652, 1,
  0.7882353067398071, 0.7686274647712708, 0.7215686440467834, 1, 1, 1, 1, 1,
  0.7254902124404907, 0.8078431487083435, 1, 1, 0.9490196108818054, 0.8392156958580017, 0.6078431606292725, 1,
  1, 0.95686274766922, 0.8784313797950745, 1, 1, 0.9411764740943909, 0.8392156958580017, 1,
  0.04313725605607033, 0.05098039284348488, 0.07058823853731155, 1, 0.4313725531101227, 0.3921568691730499, 0.3137255012989044, 1,
  0.9686274528503418, 0.9843137264251709, 1, 1, 0.9372549057006836, 0.9647058844566345, 0.9921568632125854, 1,
  0.8784313797950745, 0.9333333373069763, 0.9764705896377563, 1, 0.8313725590705872, 0.9019607901573181, 0.9686274528503418, 1,
  0.7333333492279053, 0.8352941274642944, 0.9529411792755127, 1, 0.6509804129600525, 0.7803921699523926, 0.9411764740943909, 1,
  0.529411792755127, 0.6901960968971252, 0.9215686321258545, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
  0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
  0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
]
/** Thinking with colorA #8FB4FF, colorB #6194FA, colorC #C9D8FF, colorD #3F6FD8, glowColor #6194FA, speed 0.55, warp 2.6, exposure 1.8. */
const LISTENING = [
  1, 1, 0, 0.550000011920929, 0.7200000286102295, 0.36000001430511475, 2.5999999046325684, 0.5,
  2.200000047683716, 0.11999999731779099, 0.2800000011920929, 0.23999999463558197, 0.18000000715255737, 0.18000000715255737, 1.7999999523162842, 9,
  0.004999999888241291, 0, 0, 1, 0.4399999976158142, 0, 2, 0.41999998688697815,
  0.7699999809265137, 0.23000000417232513, 65, 0, 0, 1, 0.2199999988079071, 0.25,
  0.7200000286102295, 5, 0.41999998688697815, 1.25, 0.550000011920929, 0.30000001192092896, 1.2000000476837158, 0.699999988079071,
  0.5607843399047852, 0.7058823704719543, 1, 1, 0.3803921639919281, 0.5803921818733215, 0.9803921580314636, 1,
  0.7882353067398071, 0.8470588326454163, 1, 1, 0.24705882370471954, 0.43529412150382996, 0.8470588326454163, 1,
  1, 1, 1, 1, 1, 1, 1, 1,
  0.7254902124404907, 0.8078431487083435, 1, 1, 0.9490196108818054, 0.8392156958580017, 0.6078431606292725, 1,
  1, 0.95686274766922, 0.8784313797950745, 1, 1, 0.9411764740943909, 0.8392156958580017, 1,
  0.04313725605607033, 0.05098039284348488, 0.07058823853731155, 1, 0.3803921639919281, 0.5803921818733215, 0.9803921580314636, 1,
  0.9686274528503418, 0.9843137264251709, 1, 1, 0.9372549057006836, 0.9647058844566345, 0.9921568632125854, 1,
  0.8784313797950745, 0.9333333373069763, 0.9764705896377563, 1, 0.8313725590705872, 0.9019607901573181, 0.9686274528503418, 1,
  0.7333333492279053, 0.8352941274642944, 0.9529411792755127, 1, 0.6509804129600525, 0.7803921699523926, 0.9411764740943909, 1,
  0.529411792755127, 0.6901960968971252, 0.9215686321258545, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
  0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
  0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
]
/** Thinking with colorA #FAD47A, colorB #E0AB47, colorC #FFE3A3, colorD #C98A2E, glowColor #E0AB47, speed 1.2, warp 3.8, exposure 2.2. */
const SPEAKING = [
  1, 1, 0, 1.2000000476837158, 0.7200000286102295, 0.36000001430511475, 3.799999952316284, 0.5,
  2.200000047683716, 0.11999999731779099, 0.2800000011920929, 0.23999999463558197, 0.18000000715255737, 0.18000000715255737, 2.200000047683716, 9,
  0.004999999888241291, 0, 0, 1, 0.4399999976158142, 0, 2, 0.41999998688697815,
  0.7699999809265137, 0.23000000417232513, 65, 0, 0, 1, 0.2199999988079071, 0.25,
  0.7200000286102295, 5, 0.41999998688697815, 1.25, 0.550000011920929, 0.30000001192092896, 1.2000000476837158, 0.699999988079071,
  0.9803921580314636, 0.8313725590705872, 0.47843137383461, 1, 0.8784313797950745, 0.6705882549285889, 0.27843138575553894, 1,
  1, 0.8901960849761963, 0.6392157077789307, 1, 0.7882353067398071, 0.5411764979362488, 0.18039216101169586, 1,
  1, 1, 1, 1, 1, 1, 1, 1,
  0.7254902124404907, 0.8078431487083435, 1, 1, 0.9490196108818054, 0.8392156958580017, 0.6078431606292725, 1,
  1, 0.95686274766922, 0.8784313797950745, 1, 1, 0.9411764740943909, 0.8392156958580017, 1,
  0.04313725605607033, 0.05098039284348488, 0.07058823853731155, 1, 0.8784313797950745, 0.6705882549285889, 0.27843138575553894, 1,
  0.9686274528503418, 0.9843137264251709, 1, 1, 0.9372549057006836, 0.9647058844566345, 0.9921568632125854, 1,
  0.8784313797950745, 0.9333333373069763, 0.9764705896377563, 1, 0.8313725590705872, 0.9019607901573181, 0.9686274528503418, 1,
  0.7333333492279053, 0.8352941274642944, 0.9529411792755127, 1, 0.6509804129600525, 0.7803921699523926, 0.9411764740943909, 1,
  0.529411792755127, 0.6901960968971252, 0.9215686321258545, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
  0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
  0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1, 0.43529412150382996, 0.6196078658103943, 0.9098039269447327, 1,
]

export const ORB_SEEDS: Record<LiquidOrbState, readonly number[]> = { idle: IDLE, listening: LISTENING, speaking: SPEAKING }

/** What the orb shows for a call's phase: the phone's LiveVoiceOrb.liquidLook and its opacities. */
export interface CallOrbLook {
  state: LiquidOrbState
  /** How strongly it swells as if speaking, 0...1. */
  speech: number
  opacity: number
}

/** Every phase a call bar shows: Classic's (CallPhase) and the live calls'. */
export type CallOrbPhase = CallPhase | 'reconnecting' | 'ending'

/**
 * The phone's mapping: connecting and listening are the blue look, speaking
 * the gold, the rest idle. Classic voice's hearing and thinking stay blue,
 * as the call is still on your turn's words. A failed call draws no liquid
 * orb (null): the plain dot is the clearer sign, as the phone's red one is.
 */
export function callOrbLook(phase: CallOrbPhase, muted = false): CallOrbLook | null {
  if (phase === 'failed') return null
  if (muted || phase === 'muted' || phase === 'ready') return { state: 'idle', speech: 0, opacity: 0.8 }
  switch (phase) {
    case 'starting':
    case 'reconnecting':
      return { state: 'listening', speech: 0, opacity: 0.65 }
    case 'speaking':
      return { state: 'speaking', speech: 1, opacity: 1 }
    case 'ending':
      return { state: 'idle', speech: 0, opacity: 0.6 }
    default:
      return { state: 'listening', speech: 0, opacity: 1 }
  }
}

/**
 * A voice-like swell for when Hermes speaks: no engine shares a playback
 * level, so the motion is drawn rather than measured. Out-of-step sines per
 * band, so it reads as syllables, not a pulse.
 */
export function speechAudio(intensity: number, seconds: number): LiquidOrbAudio {
  if (!(intensity > 0)) return { low: 0, mid: 0, high: 0, all: 0 }
  const wave = (a: number, b: number, phase: number) => 0.5 + 0.3 * Math.sin(seconds * a + phase) + 0.2 * Math.sin(seconds * b + phase * 2.3)
  return {
    low: intensity * wave(3.1, 5.7, 0),
    mid: intensity * wave(5.3, 2.9, 1.2) * 0.85,
    high: intensity * wave(8.7, 6.1, 0.4) * 0.6,
    all: intensity * wave(4.2, 1.9, 0.7)
  }
}

/**
 * The microphone's level while the call listens, so you can see it hears
 * you (desktop#545; the phone's orb doesn't listen). One level for every
 * band, weighted as speechAudio weights them.
 */
export function micAudio(level: number): LiquidOrbAudio {
  const l = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0
  return { low: l, mid: l * 0.85, high: l * 0.6, all: l }
}

/** Two levels mixed by the louder of each band. */
export function louder(a: LiquidOrbAudio, b: LiquidOrbAudio): LiquidOrbAudio {
  return { low: Math.max(a.low, b.low), mid: Math.max(a.mid, b.mid), high: Math.max(a.high, b.high), all: Math.max(a.all, b.all) }
}

/**
 * The editor's mapping for the Siri style (strength 0.8): `all` lifts speed
 * and exposure, `mid` the warp, `low` the contour, `high` the sheen.
 */
export function applyAudio(values: number[], audio: LiquidOrbAudio): void {
  const strength = 0.8
  const level = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) * strength : 0)
  const modulate = (index: number, band: number, additive: number, proportional: number, ceiling: number) => {
    const amount = level(band)
    if (!(amount > 0)) return
    values[index] = Math.min(Math.max(ceiling, values[index]), values[index] * (1 + proportional * amount) + additive * amount)
  }
  modulate(U.speed, audio.all, 0, 0.7, 5)
  modulate(U.warp, audio.mid, 0.85, 0, 7)
  modulate(U.contourDeform, audio.low, 0.075, 0, 1)
  modulate(U.sheen, audio.high, 0.16, 0, 2)
  modulate(U.exposure, audio.all, 0, 0.12, 4)
}

/** Conduit's addition: the sphere itself breathes, up to 8%, skipping the editor's style strength. */
export function applyPulse(values: number[], audio: LiquidOrbAudio): void {
  const level = Number.isFinite(audio.all) ? Math.max(0, Math.min(1, audio.all)) : 0
  values[U.radius] *= 1 + 0.08 * level
}

const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
const linearToSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
const mixSrgb = (from: number, to: number, progress: number) => linearToSrgb(srgbToLinear(from) + (srgbToLinear(to) - srgbToLinear(from)) * progress)

/**
 * Moves the uniforms from one look to the next: lights up fast and eases
 * out, settles back to idle with a smoothstep. A still orb jumps.
 */
export class OrbTransition {
  private current: LiquidOrbState
  private from: number[]
  private target: number[]
  private readonly shown: number[]
  private startedAt = 0
  private duration = 0

  constructor(state: LiquidOrbState) {
    this.current = state
    this.from = [...ORB_SEEDS[state]]
    this.target = [...ORB_SEEDS[state]]
    this.shown = [...ORB_SEEDS[state]]
  }

  get state(): LiquidOrbState {
    return this.current
  }

  /** Heads for a look; `animates` false jumps there, and ends a move partway. */
  update(state: LiquidOrbState, now: number, animates: boolean): void {
    if (!animates && this.duration > 0) {
      this.from = [...this.target]
      this.duration = 0
    }
    if (state === this.current) return
    this.from = [...this.sample(now)]
    this.target = [...ORB_SEEDS[state]]
    this.startedAt = now
    this.duration = animates ? (state === 'idle' ? SETTLE_S : ACTIVATION_S) : 0
    this.current = state
  }

  /** The uniforms at `now` (seconds); the array is reused, so copy it before changing it. */
  sample(now: number): readonly number[] {
    const raw = this.duration === 0 ? 1 : Math.min(1, Math.max(0, (now - this.startedAt) / this.duration))
    const progress = this.current !== 'idle' ? 1 - Math.pow(1 - raw, 3) : raw * raw * (3 - 2 * raw)
    for (let i = 3; i < UNIFORM_FLOATS; i++) {
      const isColor = i >= COLOR_OFFSET && (i - COLOR_OFFSET) % 4 < 3
      this.shown[i] = isColor ? mixSrgb(this.from[i], this.target[i], progress) : this.from[i] + (this.target[i] - this.from[i]) * progress
    }
    return this.shown
  }
}

/**
 * One frame's uniforms: the look, the audio on top, the canvas size, and the
 * time as phase over speed, so a change of speed never jumps the motion.
 */
export function frameUniforms(look: readonly number[], audio: LiquidOrbAudio | null, width: number, height: number, motionPhase: number): Float32Array {
  const values = [...look]
  if (audio) {
    applyAudio(values, audio)
    applyPulse(values, audio)
  }
  values[U.width] = width
  values[U.height] = height
  values[U.time] = motionPhase / Math.max(values[U.speed], 0.001)
  return new Float32Array(values)
}

/** How far the motion moves in `delta` seconds at this look's speed (audio included). */
export function speedOf(look: readonly number[], audio: LiquidOrbAudio | null): number {
  if (!audio) return Math.max(look[U.speed], 0)
  const values = [...look]
  applyAudio(values, audio)
  return Math.max(values[U.speed], 0)
}

/** A renderer that draws on the CPU: SwiftShader, Mesa's llvmpipe or softpipe, Windows' Basic Render Driver. */
export const isSoftwareRenderer = (renderer: string) => /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)

/** Frames spent only where they show, as on the phone: 60 while Hermes speaks, 30 the rest of the call. */
export const framesPerSecond = (state: LiquidOrbState) => (state === 'speaking' ? 60 : 30)

/** "Animate the call orb" in Settings › Voice, on this computer (on by default), as on the phone. */
export const ANIMATE_CALL_ORB_KEY = 'conduit.voice.animateCallOrb'
/** Sent on the window when the switch changes, so an orb on a call follows it at once. */
export const ANIMATE_CALL_ORB_EVENT = 'conduit:animate-call-orb'
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>
export function animatesCallOrb(storage: Storage = localStorage): boolean {
  try {
    return storage.getItem(ANIMATE_CALL_ORB_KEY) !== 'off'
  } catch {
    return true
  }
}
export function setAnimatesCallOrb(on: boolean, storage: Storage = localStorage): void {
  try {
    storage.setItem(ANIMATE_CALL_ORB_KEY, on ? 'on' : 'off')
  } catch {
    // Private storage: the default stands.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ANIMATE_CALL_ORB_EVENT))
}
