import { readFileSync } from 'fs'
import { join } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ACTIVATION_S,
  ANIMATE_CALL_ORB_KEY,
  COLOR_OFFSET,
  ORB_SEEDS,
  OrbTransition,
  SETTLE_S,
  UNIFORM_FLOATS,
  animatesCallOrb,
  applyAudio,
  callOrbLook,
  frameUniforms,
  framesPerSecond,
  isSoftwareRenderer,
  louder,
  micAudio,
  setAnimatesCallOrb,
  speechAudio,
  speedOf
} from '../src/renderer/src/state/liquidOrb'
import { LIQUID_ORB_COMMIT, LIQUID_ORB_FRAGMENT, LIQUID_ORB_VERTEX } from '../src/renderer/src/vendor/liquid-orb/shader'

const read = (path: string) => readFileSync(join(__dirname, '../src/renderer/src', path), 'utf8')
const memory = () => {
  const store = new Map<string, string>()
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
}

describe("the call orb: the phone's liquid glass orb on the desktop", () => {
  it("draws the phone's shader: the editor commit LiquidOrb.metal names, one std140 block of 136 floats", () => {
    expect(LIQUID_ORB_COMMIT).toBe('8d1736e')
    expect(LIQUID_ORB_VERTEX.startsWith('#version 300 es')).toBe(true)
    expect(LIQUID_ORB_FRAGMENT.startsWith('#version 300 es')).toBe(true)
    expect(LIQUID_ORB_FRAGMENT).toContain('layout(std140) uniform Uniforms_block_0Fragment')
    // The struct's fields: 40 floats (size is two) before the colours, then 24 vec4s.
    const struct = LIQUID_ORB_FRAGMENT.split('struct Uniforms {')[1].split('};')[0]
    const floats = (struct.match(/^\s+float \w+;/gm) ?? []).length + 2 * (struct.match(/^\s+vec2 \w+;/gm) ?? []).length
    const colors = (struct.match(/^\s+vec4 \w+;/gm) ?? []).length
    expect(floats).toBe(COLOR_OFFSET)
    expect(COLOR_OFFSET + colors * 4).toBe(UNIFORM_FLOATS)
    expect(struct.indexOf('vec4')).toBeGreaterThan(struct.lastIndexOf('float'))
  })

  it("keeps the phone's three looks: the editor's Siri preset in Conduit's gold and blue", () => {
    for (const seed of Object.values(ORB_SEEDS)) {
      expect(seed).toHaveLength(UNIFORM_FLOATS)
      expect(seed[15]).toBe(9) // the Siri style
    }
    const color = (seed: readonly number[], n: number) => seed.slice(COLOR_OFFSET + n * 4, COLOR_OFFSET + n * 4 + 3).map(v => Math.round(v * 255))
    expect(color(ORB_SEEDS.idle, 0)).toEqual([0xb5, 0x9b, 0x6a])
    expect(color(ORB_SEEDS.listening, 0)).toEqual([0x8f, 0xb4, 0xff])
    expect(color(ORB_SEEDS.speaking, 0)).toEqual([0xfa, 0xd4, 0x7a])
    expect([ORB_SEEDS.idle[3], ORB_SEEDS.listening[3], ORB_SEEDS.speaking[3]].map(v => +v.toFixed(3))).toEqual([0.246, 0.55, 1.2])
  })

  it("maps a call's phase as the phone's LiveVoiceOrb does", () => {
    expect(callOrbLook('starting')).toEqual({ state: 'listening', speech: 0, opacity: 0.65 })
    expect(callOrbLook('reconnecting')?.opacity).toBe(0.65)
    expect(callOrbLook('listening')).toEqual({ state: 'listening', speech: 0, opacity: 1 })
    expect(callOrbLook('hearing')?.state).toBe('listening')
    expect(callOrbLook('thinking')?.state).toBe('listening')
    expect(callOrbLook('speaking')).toEqual({ state: 'speaking', speech: 1, opacity: 1 })
    expect(callOrbLook('muted')).toEqual({ state: 'idle', speech: 0, opacity: 0.8 })
    expect(callOrbLook('listening', true)?.state).toBe('idle')
    expect(callOrbLook('ready')?.state).toBe('idle')
    expect(callOrbLook('ending')).toEqual({ state: 'idle', speech: 0, opacity: 0.6 })
    expect(callOrbLook('failed')).toBeNull()
  })

  it('lights up fast and settles slower, blending colours in linear light, and a still orb jumps', () => {
    const move = new OrbTransition('idle')
    move.update('speaking', 10, true)
    expect(move.sample(10)[3]).toBeCloseTo(ORB_SEEDS.idle[3])
    expect(move.sample(10 + ACTIVATION_S)[3]).toBeCloseTo(ORB_SEEDS.speaking[3])
    // Cubic ease-out: most of the way there by halfway.
    const half = move.sample(10 + ACTIVATION_S / 2)[3]
    expect((half - ORB_SEEDS.idle[3]) / (ORB_SEEDS.speaking[3] - ORB_SEEDS.idle[3])).toBeCloseTo(0.875)
    move.update('idle', 20, true)
    expect(move.sample(20 + SETTLE_S / 2)[3]).toBeCloseTo((ORB_SEEDS.idle[3] + ORB_SEEDS.speaking[3]) / 2)
    // A colour halfway in linear light is brighter than the sRGB average.
    const red = COLOR_OFFSET
    const mid = move.sample(20 + SETTLE_S / 2)[red]
    expect(mid).toBeGreaterThan((ORB_SEEDS.idle[red] + ORB_SEEDS.speaking[red]) / 2)
    const still = new OrbTransition('idle')
    still.update('listening', 5, false)
    expect(still.sample(5)[3]).toBeCloseTo(ORB_SEEDS.listening[3])
  })

  it("applies the editor's audio mapping, and breathes up to 8%", () => {
    const quiet = [...ORB_SEEDS.speaking]
    applyAudio(quiet, micAudio(0))
    expect(quiet).toEqual([...ORB_SEEDS.speaking])
    const loud = frameUniforms(ORB_SEEDS.speaking, micAudio(1), 100, 100, 0)
    expect(loud[3]).toBeCloseTo(1.2 * (1 + 0.7 * 0.8))
    expect(loud[4]).toBeCloseTo(0.72 * 1.08)
    expect(loud[6]).toBeCloseTo(3.8 + 0.85 * 0.85 * 0.8)
    expect(loud[0]).toBe(100)
    expect(speedOf(ORB_SEEDS.speaking, micAudio(1))).toBeCloseTo(loud[3])
    // Time is phase over speed, so a change of speed never jumps the motion.
    expect(frameUniforms(ORB_SEEDS.idle, null, 1, 1, 0.5)[2]).toBeCloseTo(0.5 / ORB_SEEDS.idle[3])
    expect(micAudio(Number.NaN)).toEqual({ low: 0, mid: 0, high: 0, all: 0 })
    expect(speechAudio(0, 3)).toEqual({ low: 0, mid: 0, high: 0, all: 0 })
    expect(louder(micAudio(0.2), micAudio(0.5)).all).toBe(0.5)
  })

  it('spends 60 frames a second only while Hermes speaks', () => {
    expect(framesPerSecond('speaking')).toBe(60)
    expect(framesPerSecond('listening')).toBe(30)
    expect(framesPerSecond('idle')).toBe(30)
  })

  it('leaves software renderers to the plain dot', () => {
    expect(isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toBe(true)
    expect(isSoftwareRenderer('llvmpipe (LLVM 17.0.6, 256 bits)')).toBe(true)
    expect(isSoftwareRenderer('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)')).toBe(true)
    expect(isSoftwareRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0)')).toBe(false)
    expect(isSoftwareRenderer('Apple M2')).toBe(false)
  })

  it('"Animate the call orb" is on until turned off, on this computer, under the phone\'s key', () => {
    const storage = memory()
    expect(ANIMATE_CALL_ORB_KEY).toBe('conduit.voice.animateCallOrb')
    expect(animatesCallOrb(storage)).toBe(true)
    setAnimatesCallOrb(false, storage)
    expect(animatesCallOrb(storage)).toBe(false)
    setAnimatesCallOrb(true, storage)
    expect(animatesCallOrb(storage)).toBe(true)
    expect(animatesCallOrb({ getItem: () => { throw new Error('private') }, setItem: () => undefined })).toBe(true)
  })

  it('is the liquid orb in every call bar, and the dot on a failed call', async () => {
    // A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
    const path = '../src/renderer/src/components/CallOrb.tsx'
    const { CallOrb } = (await import(/* @vite-ignore */ path)) as { CallOrb: (props: { phase: string }) => null }
    const speaking = renderToStaticMarkup(createElement(CallOrb, { phase: 'speaking' }))
    expect(speaking).toContain('voice-call-orb liquid building')
    expect(speaking).toContain('<canvas')
    expect(speaking).toContain('aria-hidden="true"')
    expect(renderToStaticMarkup(createElement(CallOrb, { phase: 'failed' }))).toBe('<span class="voice-call-orb" aria-hidden="true"></span>')
    for (const file of ['VoiceCall.tsx', 'GptLiveCall.tsx', 'GeminiLiveCall.tsx', 'GrokLiveCall.tsx', 'LocalLiveCall.tsx']) {
      const source = read(`components/${file}`)
      expect(source, file).not.toContain('className="voice-call-orb"')
      expect(/<CallOrb |<MicOrb /.test(source), file).toBe(true)
    }
    expect(read('components/VoiceModeSettings.tsx')).toContain('data-setting="voice.animateCallOrb"')
  })
})
