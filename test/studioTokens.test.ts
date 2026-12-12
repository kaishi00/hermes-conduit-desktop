import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrast, parseHex } from '../src/renderer/src/state/appearance'
import { STRIP_PX_H } from '../src/renderer/src/studio/layout'

// Studio's colours as studio.css sets them (its first :root block)
const css = readFileSync(join(__dirname, '../src/renderer/src/studio/studio.css'), 'utf8')
const root = /:root\s*{([^}]*)}/.exec(css)![1]
const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(root)
  if (!m) throw new Error(`studio.css sets no --${name}`)
  return m[1].trim()
}
/** Channels from 0 to 1, as appearance.ts counts them. */
type RGB = [number, number, number]
const rgb = (name: string): RGB => {
  const value = token(name)
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`--${name} is not a hex colour: ${value}`)
  return parseHex(value)
}
/** A see-through colour laid over a backdrop. */
const over = (value: string, under: RGB): RGB => {
  const m = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(value)!
  const a = Number(m[4])
  return [1, 2, 3].map((k, i) => (Number(m[k]) / 255) * a + under[i] * (1 - a)) as RGB
}

describe('Studio colours', () => {
  const panels = ['room', 'screen', 'panel', 'raised', 'raised-2']

  it('keeps every readable text colour at 6:1 or more on every panel colour', () => {
    for (const text of ['ink', 'ink-2', 'ink-3'])
      for (const bg of panels) expect(contrast(rgb(text), rgb(bg)), `--${text} on --${bg}`).toBeGreaterThanOrEqual(6)
  })

  it('keeps gold, blue, sound and problem readable as text on every panel colour', () => {
    for (const text of ['gold', 'gold-text', 'blue', 'blue-text', 'sound', 'problem'])
      for (const bg of panels) expect(contrast(rgb(text), rgb(bg)), `--${text} on --${bg}`).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps text on the glass over footage readable even over a white frame', () => {
    for (const frame of [[1, 1, 1], [0, 0, 0], [224 / 255, 171 / 255, 71 / 255]] as RGB[]) {
      const glass = over(token('overlay'), frame)
      for (const text of ['ink', 'ink-2', 'blue-text', 'gold-text']) expect(contrast(rgb(text), glass), `--${text} on the overlay over ${frame}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps gold ink readable on a gold button', () => {
    expect(contrast(rgb('gold-ink'), rgb('gold'))).toBeGreaterThanOrEqual(7)
  })

  it('draws the strip at the height its stills are cut for', () => {
    // Filmstrip sizes and crops each still for STRIP_PX_H: a taller or shorter strip would show them misplaced
    const rule = /\n\.strip \{[^}]*\}/.exec(css)?.[0] ?? ''
    expect(rule).toContain(`height: ${STRIP_PX_H}px`)
  })
})
