import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrast, parseHex } from '../src/renderer/src/state/appearance'
import {
  GRADIENT_PRESETS,
  INK,
  READABLE,
  SAFE_SHADES,
  dimToRead,
  gradientReadability,
  gradientStops,
  levelOf,
  pictureReadability,
  readability,
  saferGradient,
  saferShade,
  showRatio,
  solidReadability,
  type Mode
} from '../src/renderer/src/state/backgroundContrast'

const MODES: Mode[] = ['dark', 'light']

describe('readability levels', () => {
  it('is ok from 4.5, amber from 3 and red under 3', () => {
    expect(levelOf(21)).toBe('ok')
    expect(levelOf(4.5)).toBe('ok')
    expect(levelOf(4.4999)).toBe('amber')
    expect(levelOf(3)).toBe('amber')
    expect(levelOf(2.9999)).toBe('red')
    expect(levelOf(1)).toBe('red')
  })

  it('shows a ratio cut to one decimal, never rounded up to a pass', () => {
    expect(showRatio(4.46)).toBe('4.4')
    expect(showRatio(4.5)).toBe('4.5')
    expect(showRatio(15.19)).toBe('15.1')
  })

  it('judges white text on near-black as ok and on a mid blue as not', () => {
    expect(solidReadability('#0B0D12', 'dark').level).toBe('ok')
    expect(solidReadability('#1D2540', 'dark').level).toBe('ok')
    expect(solidReadability('#5A6AC9', 'dark').level).not.toBe('ok')
  })

  it('judges dark text on white as ok and on a mid tone as not', () => {
    expect(solidReadability('#FFFFFF', 'light').level).toBe('ok')
    expect(solidReadability('#8899BB', 'light').level).not.toBe('ok')
  })

  it('goes red when text nearly matches the ground, and names the weaker of the two texts', () => {
    const red = solidReadability('#FFFFFF', 'dark')
    expect(red.level).toBe('red')
    expect(red.worst).toBeLessThan(3)
    const amber = solidReadability('#505A78', 'dark')
    expect(amber.weakest).toBe('secondary')
    expect(amber.secondary).toBeLessThan(amber.text)
  })

  it('reads a gradient by its worst stop', () => {
    const readable = gradientReadability('#14301F', '#2B4A2E', 'dark')
    const light = gradientReadability('#14301F', '#FFFFFF', 'dark')
    expect(readable.level).toBe('ok')
    expect(light.level).toBe('red')
    expect(light.worst).toBeCloseTo(solidReadability('#FFFFFF', 'dark').worst, 5)
    expect(gradientStops(parseHex('#000000'), parseHex('#FFFFFF'), 3)[1]).toEqual([0.5, 0.5, 0.5])
  })
})

describe('the text colors the check uses', () => {
  const css = readFileSync(join(__dirname, '../src/renderer/src/styles/theme.css'), 'utf8')
  const [dark, light] = css.split('@media (prefers-color-scheme: light)') as [string, string]
  const token = (block: string, name: string): number[] => {
    const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(block)![1]!.trim()
    const hex = /^#([0-9a-f]{6})$/i.exec(value)
    if (hex) return [...parseHex(`#${hex[1]}`), 1]
    const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value)!
    return [Number(rgba[1]) / 255, Number(rgba[2]) / 255, Number(rgba[3]) / 255, Number(rgba[4])]
  }

  it('match --text and --text-2 in theme.css, dark and light', () => {
    for (const [mode, block] of [['dark', dark], ['light', light]] as const) {
      expect(INK[mode].text.map(v => Number(v.toFixed(4)))).toEqual(token(block, 'text').map(v => Number(v.toFixed(4))))
      expect(INK[mode].secondary.map(v => Number(v.toFixed(4)))).toEqual(token(block, 'text-2').map(v => Number(v.toFixed(4))))
    }
  })
})

describe('what is offered reads', () => {
  it('has every safe shade at 4.5:1 or more in its mode', () => {
    for (const mode of MODES) for (const shade of SAFE_SHADES[mode]) expect(solidReadability(shade, mode).worst, `${mode} ${shade}`).toBeGreaterThanOrEqual(READABLE)
  })

  it('has every gradient preset at 4.5:1 or more in each mode', () => {
    expect(GRADIENT_PRESETS).toHaveLength(5)
    for (const preset of GRADIENT_PRESETS)
      for (const mode of MODES) {
        const [from, to] = preset[mode]
        expect(gradientReadability(from, to, mode).worst, `${preset.id} ${mode}`).toBeGreaterThanOrEqual(READABLE)
      }
  })

  it('has the defaults at 4.5:1 or more', () => {
    expect(solidReadability('#1D2540', 'dark').level).toBe('ok')
    expect(solidReadability('#E9EDF7', 'light').level).toBe('ok')
  })
})

describe('a safer shade', () => {
  // A spread of colors across the cube, from a seeded sequence so a failure repeats.
  const colors = (() => {
    let seed = 7
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const out = ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#808080', '#7F7F7F']
    for (let i = 0; i < 300; i++) out.push(`#${[next(), next(), next()].map(v => Math.floor(v * 256).toString(16).padStart(2, '0')).join('')}`.toUpperCase())
    return out
  })()

  it('reaches 4.5:1 for any color, in both modes', () => {
    for (const mode of MODES) for (const color of colors) expect(solidReadability(saferShade(color, mode), mode).worst, `${mode} ${color}`).toBeGreaterThanOrEqual(READABLE)
  })

  it('keeps a color that already reads, and keeps the hue of one that does not', () => {
    expect(saferShade('#1D2540', 'dark')).toBe('#1D2540')
    const [r, g, b] = parseHex(saferShade('#5A6AC9', 'dark'))
    expect(b).toBeGreaterThan(r)
    expect(b).toBeGreaterThan(g)
  })

  it('reaches 4.5:1 across a whole gradient, whatever its two colors', () => {
    for (const mode of MODES)
      for (let i = 0; i + 1 < colors.length; i += 3) {
        const safe = saferGradient(colors[i]!, colors[i + 1]!, mode)
        expect(gradientReadability(safe.from, safe.to, mode).worst, `${mode} ${colors[i]} ${colors[i + 1]}`).toBeGreaterThanOrEqual(READABLE)
      }
  })

  it('moves the lighter way in light mode and the darker way in dark', () => {
    expect(contrast(parseHex(saferShade('#7788AA', 'dark')), [0, 0, 0])).toBeLessThan(contrast(parseHex('#7788AA'), [0, 0, 0]))
    expect(contrast(parseHex(saferShade('#7788AA', 'light')), [1, 1, 1])).toBeLessThan(contrast(parseHex('#7788AA'), [1, 1, 1]))
  })
})

describe('a picture', () => {
  const sunset = { bright: '#F8E0B0', dark: '#20103A' }

  it('reads its brightest area under light text and its darkest under dark text', () => {
    expect(pictureReadability(sunset, 30, 'dark').worst).toBeLessThan(pictureReadability(sunset, 90, 'dark').worst)
    expect(pictureReadability(sunset, 30, 'light').worst).toBeLessThan(pictureReadability(sunset, 90, 'light').worst)
    expect(pictureReadability(sunset, 30, 'dark').worst).toBeLessThan(pictureReadability({ bright: '#202020', dark: '#101010' }, 30, 'dark').worst)
  })

  it('finds the least dim at which it reads, or none', () => {
    const dim = dimToRead(sunset, 'dark', 30, 90)!
    expect(dim).toBeGreaterThan(30)
    expect(pictureReadability(sunset, dim, 'dark').worst).toBeGreaterThanOrEqual(READABLE)
    expect(pictureReadability(sunset, dim - 1, 'dark').worst).toBeLessThan(READABLE)
    expect(dimToRead({ bright: '#202020', dark: '#101010' }, 'dark', 30, 90)).toBe(30)
    expect(dimToRead({ bright: '#FFFFFF', dark: '#FFFFFF' }, 'dark', 30, 30)).toBeNull()
  })
})

describe('a gradient is checked between its stops too', () => {
  it('has a safer gradient that reads at 1001 samples, not only at the 101 it is searched with', () => {
    const colors = ['#FFFFFF', '#FFD0D0', '#808080', '#3355CC', '#FF8800', '#000000', '#E0E000']
    for (const mode of MODES)
      for (let i = 0; i < colors.length; i++) {
        const safe = saferGradient(colors[i]!, colors[(i + 3) % colors.length]!, mode)
        const dense = readability(gradientStops(parseHex(safe.from), parseHex(safe.to), 1001), mode)
        expect(dense.worst, `${mode} ${colors[i]}`).toBeGreaterThanOrEqual(READABLE)
      }
  })
})

