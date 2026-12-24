// @vitest-environment happy-dom
/**
 * Every looping animation moves 30 times a second on one beat (state/motionBeat.ts): at every refresh of a 120 Hz
 * screen they starved a video playing beside a working bot's chat.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BEAT_MS, beatOf, keepLoopsOnBeat } from '../src/renderer/src/state/motionBeat'

const renderer = join(__dirname, '../src/renderer')
const sheets = readdirSync(renderer, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.css') && !f.includes('node_modules'))

describe('looping animations', () => {
  it('are each stepped in the stylesheets, one step a beat', () => {
    const css = sheets.map(f => readFileSync(join(renderer, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const loops = [...css.matchAll(/animation:([^;}]*\binfinite\b[^;}]*)/g)].map(m => m[1].trim())
    expect(loops.length).toBeGreaterThan(10)
    expect(css).not.toMatch(/animation-iteration-count:\s*infinite/)
    for (const loop of loops) {
      const [, name, seconds, steps] = /^([\w-]+) ([\d.]+)s steps\((\d+)\) infinite$/.exec(loop) ?? []
      expect(steps, `${loop}: write it as "name 1.4s steps(n) infinite", each step a 30th of a second`).toBeDefined()
      // the steps run between keyframes, so a loop with a middle one has them twice
      const body = new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?\\})\\s*\\}`).exec(css)?.[1] ?? ''
      const stretches = /\b50%/.test(body) ? 2 : 1
      expect((Number(seconds) * 1000) / stretches / Number(steps), loop).toBeCloseTo(BEAT_MS, 1)
    }
  })

  let stop = () => {}
  afterEach(() => stop())

  /** An element whose animations are these, telling the page that `name` started on it. */
  const starts = (name: string, animations: object[]) => {
    const element = document.createElement('i')
    document.body.append(element)
    Object.assign(element, { getAnimations: () => animations })
    element.dispatchEvent(Object.assign(new Event('animationstart', { bubbles: true }), { animationName: name }))
  }
  const animation = (animationName: string, startTime: number | null, iterations = Infinity) => ({ animationName, startTime, effect: { getTiming: () => ({ iterations }) } })

  it('start on the beat, wherever they began, so they all change at the same refresh', () => {
    stop = keepLoopsOnBeat()
    const [a, b] = [animation('pulse', 1010), animation('pulse', 1027.4)]
    starts('pulse', [a, b])
    for (const one of [a, b]) {
      expect(one.startTime! / BEAT_MS).toBeCloseTo(Math.round(one.startTime! / BEAT_MS), 6)
      expect(one.startTime).toBeLessThanOrEqual(1027.4)
    }
    expect(beatOf(a.startTime! + 0.001)).toBe(beatOf(1010))
  })

  it('leave an animation that ends, one not started and another’s alone', () => {
    stop = keepLoopsOnBeat()
    const [once, waiting, other] = [animation('pulse', 1010, 1), animation('pulse', null), animation('spin', 1010)]
    starts('pulse', [once, waiting, other])
    expect([once.startTime, waiting.startTime, other.startTime]).toEqual([1010, null, 1010])
  })
})
