import { readFileSync } from 'fs'
import { join } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ANIMATE_CALL_KEY,
  animatesCall,
  barLevel,
  glowBreath,
  levelMotion,
  levelMoves,
  levelPhase,
  levelTint,
  micFraction,
  setAnimatesCall
} from '../src/renderer/src/state/callLevel'

const read = (path: string) => readFileSync(join(__dirname, '../src/renderer/src', path), 'utf8')
const memory = () => {
  const store = new Map<string, string>()
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
}

describe("a call's level bars, the phone's V2 call screen", () => {
  it("maps the desktop's phases onto the phone's", () => {
    expect(levelPhase('starting')).toBe('connecting')
    expect(levelPhase('reconnecting')).toBe('connecting')
    expect(levelPhase('listening')).toBe('listening')
    expect(levelPhase('hearing')).toBe('listening')
    expect(levelPhase('thinking')).toBe('listening')
    expect(levelPhase('speaking')).toBe('speaking')
    expect(levelPhase('speaking', true)).toBe('muted')
    expect(levelPhase('muted')).toBe('muted')
    expect(levelPhase('ready')).toBe('idle')
    expect(levelPhase('ending')).toBe('ending')
    expect(levelPhase('failed', true)).toBe('failed')
  })

  it("colours and moves them as the phone's LiveVoiceOrb.motion does", () => {
    expect(levelTint('listening')).toBe('var(--aura)')
    expect(levelTint('connecting')).toBe('var(--aura)')
    expect(levelTint('speaking')).toBe('var(--accent)')
    expect(levelTint('muted')).toBe('var(--text-4)')
    expect(levelTint('failed')).toBe('var(--danger)')
    expect(levelMotion('speaking')).toEqual({ amplitude: 0.06, speed: 4.6, opacity: 1 })
    expect(levelMotion('connecting').opacity).toBe(0.65)
    expect(levelMotion('muted')).toEqual({ amplitude: 0, speed: 0, opacity: 0.8 })
    expect(levelMoves('speaking', true)).toBe(true)
    expect(levelMoves('speaking', false)).toBe(false)
    expect(levelMoves('muted', true)).toBe(false)
    expect(levelMoves('failed', true)).toBe(false)
  })

  it('draws an arch, taller in the middle, that ripples within 0.06...1', () => {
    const still = Array.from({ length: 12 }, (_, i) => barLevel(i, 12, 0, 'listening', false))
    expect(still[0]).toBeCloseTo(0.15)
    expect(Math.max(...still)).toBeLessThan(0.45 + 1e-9)
    expect(still[5]).toBeGreaterThan(still[0])
    expect(barLevel(4, 12, 0, 'muted', false)).toBe(0.08)
    expect(barLevel(4, 12, 0, 'idle', false)).toBe(0.08)
    for (let t = 0; t < 5; t += 0.37)
      for (let i = 0; i < 12; i++) {
        const value = barLevel(i, 12, t, 'speaking', true)
        expect(value).toBeGreaterThanOrEqual(0.06)
        expect(value).toBeLessThanOrEqual(1)
      }
    expect(barLevel(3, 12, 1, 'speaking', true)).not.toBeCloseTo(barLevel(3, 12, 1.2, 'speaking', true))
  })

  it('rises with your voice while it listens', () => {
    const quiet = barLevel(5, 12, 1, 'listening', true, 0)
    const loud = barLevel(5, 12, 1, 'listening', true, 1)
    expect(loud).toBeGreaterThan(quiet * 3)
    expect(barLevel(5, 12, 1, 'listening', true, Number.NaN)).toBe(barLevel(5, 12, 1, 'listening', true))
    expect(glowBreath(0, false)).toBe(0.5)
    // The phone's dBFS mapping: quiet speech shows.
    expect(micFraction(0)).toBe(0)
    expect(micFraction(-1)).toBe(0)
    expect(micFraction(1)).toBe(1)
    expect(micFraction(0.001)).toBeCloseTo(0)
    expect(micFraction(0.02)).toBeCloseTo(0.434, 2)
    expect(micFraction(Infinity)).toBe(1)
  })

  it('"Animate the call orb" is on until turned off, on this computer, under the phone\'s key', () => {
    const storage = memory()
    expect(ANIMATE_CALL_KEY).toBe('conduit.voice.animateCallOrb')
    expect(animatesCall(storage)).toBe(true)
    setAnimatesCall(false, storage)
    expect(animatesCall(storage)).toBe(false)
    setAnimatesCall(true, storage)
    expect(animatesCall(storage)).toBe(true)
    expect(animatesCall({ getItem: () => { throw new Error('private') }, setItem: () => undefined })).toBe(true)
  })

  it('is in every call bar, hidden from screen readers, in the phase colour', async () => {
    // A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
    const path = '../src/renderer/src/components/CallLevelBars.tsx'
    const { CallLevelBars, CALL_BARS } = (await import(/* @vite-ignore */ path)) as { CallLevelBars: (props: { phase: string }) => null; CALL_BARS: number }
    const speaking = renderToStaticMarkup(createElement(CallLevelBars, { phase: 'speaking' }))
    expect(speaking).toContain('voice-call-bars level-speaking')
    expect(speaking).toContain('--tint:var(--accent)')
    expect(speaking).toContain('aria-hidden="true"')
    expect(speaking.match(/class="voice-call-bar"/g)).toHaveLength(CALL_BARS)
    expect(renderToStaticMarkup(createElement(CallLevelBars, { phase: 'failed' }))).toContain('--tint:var(--danger)')
    for (const file of ['VoiceCall.tsx', 'GptLiveCall.tsx', 'GeminiLiveCall.tsx', 'GrokLiveCall.tsx', 'LocalLiveCall.tsx']) {
      const source = read(`components/${file}`)
      expect(source, file).not.toContain('voice-call-orb')
      expect(/<CallLevelBars |<MicLevelBars /.test(source), file).toBe(true)
    }
    expect(read('styles/app.css')).not.toContain('.voice-call-orb')
    expect(read('components/VoiceCallsSettings.tsx')).toContain('data-setting="voice.animateCallOrb"')
    // The switch flipped in another window reaches a call there, and the switch itself.
    expect(read('components/CallLevelBars.tsx')).toMatch(/addEventListener\('storage'/)
    expect(read('components/VoiceCallsSettings.tsx')).toMatch(/addEventListener\('storage', follow\)/)
  })
})
