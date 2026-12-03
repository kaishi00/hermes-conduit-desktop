// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  BACKGROUND_KEY,
  BLUR_MAX,
  DEFAULT_BACKGROUND,
  DIM_MAX,
  DIM_MIN,
  applyAnyway,
  applySaferShade,
  applyStoredBackground,
  backgroundReadability,
  backgroundStyle,
  isApplied,
  normalizeBackground,
  readBackground,
  saferPick,
  saveBackground,
  setGradient,
  setKind,
  setPicture,
  setSolid,
  swapGradient,
  TRANSLUCENT_FILLS,
  type Background
} from '../src/renderer/src/state/background'

const solid = (color: string, mode: 'dark' | 'light' = 'dark'): Background => setKind(setSolid(DEFAULT_BACKGROUND, mode, color), 'solid')

beforeEach(() => {
  localStorage.clear()
  document.head.innerHTML = ''
})

describe('what is read from storage', () => {
  it('is the default for nothing, for text that is not JSON and for the wrong shape', () => {
    expect(readBackground()).toEqual(DEFAULT_BACKGROUND)
    localStorage.setItem(BACKGROUND_KEY, '{nope')
    expect(readBackground()).toEqual(DEFAULT_BACKGROUND)
    for (const wrong of ['null', '7', '[]', '"solid"']) expect(normalizeBackground(JSON.parse(wrong))).toEqual(DEFAULT_BACKGROUND)
  })

  it('keeps a good pick, and writes a hex in capitals', () => {
    const background = normalizeBackground({ kind: 'solid', solid: { dark: { color: '#1a2b3c' }, light: { color: '#ffffff' } } })
    expect(background.kind).toBe('solid')
    expect(background.solid.dark.color).toBe('#1A2B3C')
    expect(background.solid.light.color).toBe('#FFFFFF')
  })

  it('takes the default for a bad hex, a bad kind and values of the wrong type', () => {
    const background = normalizeBackground({
      kind: 'wallpaper',
      solid: { dark: { color: 'red' }, light: { color: '#12345' } },
      gradient: { dark: { from: '#GGGGGG', to: 42, angle: 'steep' } }
    })
    expect(background.kind).toBe('glow')
    expect(background.solid.dark.color).toBe(DEFAULT_BACKGROUND.solid.dark.color)
    expect(background.solid.light.color).toBe(DEFAULT_BACKGROUND.solid.light.color)
    expect(background.gradient.dark).toEqual(DEFAULT_BACKGROUND.gradient.dark)
  })

  it('holds numbers to their ranges', () => {
    const low = normalizeBackground({ gradient: { dark: { angle: -50 } }, picture: { dim: 5, blur: -3, v: -1, width: -4 } })
    expect(low.gradient.dark.angle).toBe(0)
    expect(low.picture).toMatchObject({ dim: DIM_MIN, blur: 0, v: 0, width: 0 })
    const high = normalizeBackground({ gradient: { dark: { angle: 999 } }, picture: { dim: 100, blur: 500 } })
    expect(high.gradient.dark.angle).toBe(360)
    expect(high.picture).toMatchObject({ dim: DIM_MAX, blur: BLUR_MAX })
    expect(normalizeBackground({ picture: { dim: Infinity, blur: NaN } }).picture).toMatchObject({ dim: 70, blur: 8 })
    expect(normalizeBackground({ picture: { dim: 41.6 } }).picture.dim).toBe(42)
  })

  it('takes "Apply anyway" only as true, and drops it from a pick that reads', () => {
    const bad = { color: '#5A6AC9', acceptedLowContrast: 'yes' }
    expect(normalizeBackground({ solid: { dark: bad } }).solid.dark.acceptedLowContrast).toBe(false)
    expect(normalizeBackground({ solid: { dark: { ...bad, acceptedLowContrast: true } } }).solid.dark.acceptedLowContrast).toBe(true)
    expect(normalizeBackground({ solid: { dark: { color: '#1D2540', acceptedLowContrast: true } } }).solid.dark.acceptedLowContrast).toBe(false)
  })

  it('writes nothing for the default and the choice for anything else, and reads it back', () => {
    saveBackground(DEFAULT_BACKGROUND)
    expect(localStorage.getItem(BACKGROUND_KEY)).toBeNull()
    const picked = solid('#0B0D12')
    saveBackground(picked)
    expect(JSON.parse(localStorage.getItem(BACKGROUND_KEY)!).kind).toBe('solid')
    expect(readBackground()).toEqual(picked)
  })
})

describe('Apply anyway', () => {
  const low = () => solid('#5A6AC9')

  it('keeps a low pick as it is and sets the flag for that mode only', () => {
    const background = applyAnyway(low(), 'dark')
    expect(background.solid.dark).toEqual({ color: '#5A6AC9', acceptedLowContrast: true })
    expect(background.solid.light.acceptedLowContrast).toBe(false)
  })

  it('sets nothing for a pick that already reads', () => {
    expect(applyAnyway(solid('#0B0D12'), 'dark').solid.dark.acceptedLowContrast).toBe(false)
  })

  it('is cleared by a change of color', () => {
    const accepted = applyAnyway(low(), 'dark')
    expect(setSolid(accepted, 'dark', '#5A6ACA').solid.dark.acceptedLowContrast).toBe(false)
  })

  it('is cleared when the pick reaches 4.5:1, by a safer shade or by choosing a safe color', () => {
    const accepted = applyAnyway(low(), 'dark')
    const safer = applySaferShade(accepted, 'dark')
    expect(backgroundReadability(safer, 'dark')!.worst).toBeGreaterThanOrEqual(4.5)
    expect(safer.solid.dark.acceptedLowContrast).toBe(false)
    expect(setSolid(accepted, 'dark', '#0B0D12').solid.dark.acceptedLowContrast).toBe(false)
  })

  it('is cleared for a gradient by a stop or by the angle', () => {
    let background = setKind(setGradient(DEFAULT_BACKGROUND, 'dark', { from: '#FFFFFF', to: '#EEEEEE' }), 'gradient')
    background = applyAnyway(background, 'dark')
    expect(background.gradient.dark.acceptedLowContrast).toBe(true)
    expect(setGradient(background, 'dark', { angle: 90 }).gradient.dark.acceptedLowContrast).toBe(false)
    expect(setGradient(background, 'dark', { to: '#EFEFEF' }).gradient.dark.acceptedLowContrast).toBe(false)
    expect(swapGradient(background, 'dark').gradient.dark.acceptedLowContrast).toBe(false)
    const swapped = swapGradient(setGradient(DEFAULT_BACKGROUND, 'dark', { from: '#101010', to: '#202020' }), 'dark')
    expect(swapped.gradient.dark).toMatchObject({ from: '#202020', to: '#101010' })
  })

  it('stays set across a restart and a change of mode, and does not change the pick', () => {
    saveBackground(applyAnyway(low(), 'dark'))
    const after = readBackground()
    expect(after.solid.dark).toEqual({ color: '#5A6AC9', acceptedLowContrast: true })
    expect(isApplied(after, 'dark')).toBe(true)
  })
})

describe('what is drawn', () => {
  it('is nothing for glow, so theme.css and the profile glow stay as they are', () => {
    expect(backgroundStyle(DEFAULT_BACKGROUND)).toBe('')
    applyStoredBackground()
    expect(document.getElementById('conduit-background')!.textContent).toBe('')
  })

  it('replaces the canvas, and so the glow, and makes the surfaces solid, in the mode it is picked for', () => {
    const css = backgroundStyle(solid('#1D2540'))
    expect(css).toMatch(/prefers-color-scheme: dark\) \{ :root \{ --canvas: #1D2540;/)
    expect(css).toContain('body { background: #1D2540; }')
    for (const token of ['--bar', '--rail', '--list', '--composer', '--glass', '--glass-strong']) expect(css, token).toMatch(new RegExp(`${token}: #[0-9a-f]{6};`))
    expect(css).not.toContain('rgba(')
    expect(css).not.toContain('--glow')
  })

  it('makes the card fills (--surface, --surface-hover, --field, --code-bg) solid too, as the tint laid over --backdrop', () => {
    const dark = backgroundStyle(solid('#1D2540'))
    // 255 over #0b0d12 at 5%: (11 + 244 * .05, 13 + 242 * .05, 18 + 237 * .05) = (23, 25, 30).
    expect(dark).toContain('--surface: #17191e;')
    expect(dark).toMatch(/--surface-hover: #[0-9a-f]{6};/)
    expect(dark).toMatch(/--field: #[0-9a-f]{6};/)
    expect(dark).toMatch(/--code-bg: #[0-9a-f]{6};/)
    const light = backgroundStyle(setKind(setSolid(DEFAULT_BACKGROUND, 'light', '#E9EDF7'), 'solid'))
    // Black over #f5f5f7 at 4%: (245 * .96, 245 * .96, 247 * .96) = (235, 235, 237).
    expect(light).toContain('--surface: #ebebed;')
    for (const css of [dark, light]) expect(css).not.toMatch(/--(surface|field|code-bg)[a-z-]*: rgba/)
    const gradient = backgroundStyle(setKind(DEFAULT_BACKGROUND, 'gradient'))
    expect(gradient).toContain('--surface: #17191e;')
    expect(backgroundStyle(setKind(setPicture(DEFAULT_BACKGROUND, { v: 5 }), 'picture'))).toContain('--surface: #17191e;')
  })

  it('keeps the translucent fills it flattens the same as theme.css has them', () => {
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/theme.css'), 'utf8')
    const [dark, light] = css.split('@media (prefers-color-scheme: light)') as [string, string]
    for (const [mode, block] of [['dark', dark], ['light', light]] as const)
      for (const [name, [r, g, b, a]] of Object.entries(TRANSLUCENT_FILLS[mode])) {
        const found = new RegExp(`${name}:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\)`).exec(block)
        expect(found, `${mode} ${name}`).not.toBeNull()
        expect(found!.slice(1).map(Number), `${mode} ${name}`).toEqual([r, g, b, a])
      }
  })

  it('gives the quick window a solid as its color, which its background-image cannot take', () => {
    expect(backgroundStyle(solid('#1D2540'))).toContain("html[data-window='quick'] .quick.started { background-color: #1D2540; }")
    expect(backgroundStyle(setKind(DEFAULT_BACKGROUND, 'gradient'))).not.toContain('.quick.started')
  })

  it('gives each mode its own pick, and leaves a mode whose pick is only previewed to the glow', () => {
    const both = setSolid(solid('#1D2540'), 'light', '#E9EDF7')
    const css = backgroundStyle(both)
    expect(css).toMatch(/prefers-color-scheme: dark\) \{ :root \{ --canvas: #1D2540;/)
    expect(css).toMatch(/prefers-color-scheme: light\) \{ :root \{ --canvas: #E9EDF7;/)
    const lightOnly = backgroundStyle(applyAnyway(solid('#8899BB', 'light'), 'light'))
    expect(lightOnly).toMatch(/prefers-color-scheme: light\) \{ :root \{ --canvas: #8899BB;/)
    const previewed = backgroundStyle(setSolid(both, 'dark', '#5A6AC9'))
    expect(previewed).not.toContain('prefers-color-scheme: dark')
    expect(previewed).toContain('prefers-color-scheme: light')
  })

  it('only previews a pick that does not read, until it is applied anyway or made safe', () => {
    const low = solid('#5A6AC9')
    expect(isApplied(low, 'dark')).toBe(false)
    expect(backgroundStyle(low)).not.toContain('#5A6AC9')
    expect(backgroundStyle(applyAnyway(low, 'dark'))).toContain('--canvas: #5A6AC9;')
    expect(backgroundStyle(applySaferShade(low, 'dark'))).toContain('--canvas:')
  })

  it('draws a gradient at its angle', () => {
    const css = backgroundStyle(setKind(DEFAULT_BACKGROUND, 'gradient'))
    expect(css).toContain('--canvas: linear-gradient(135deg, #2A1F4D, #1C3D5A);')
  })

  it('draws a picture as a blurred layer under the page with the canvas clear, once one is chosen', () => {
    expect(backgroundStyle(setKind(DEFAULT_BACKGROUND, 'picture'))).toBe('')
    const picture = setKind(setPicture(DEFAULT_BACKGROUND, { v: 5, dim: 60, blur: 12, bright: '#202020', dark: '#101010' }), 'picture')
    const css = backgroundStyle(picture)
    expect(css).toContain('--canvas: transparent;')
    expect(css).toContain('url("conduit-file://background/wallpaper.png?v=5")')
    expect(css).toContain('filter: blur(12px)')
    expect(css).toContain('opacity: 0.6')
    expect(css).toContain("html:not([data-window='quick'])")
  })

  it('applies to the page', () => {
    saveBackground(solid('#0B0D12'))
    applyStoredBackground()
    expect(document.getElementById('conduit-background')!.textContent).toContain('--canvas: #0B0D12;')
  })
})

describe('the safer pick offered', () => {
  it('is a swatch and the ratio it reaches, at 4.5:1 or more', () => {
    const safe = saferPick(solid('#5A6AC9'), 'dark')!
    expect(safe.colors).toHaveLength(1)
    expect(safe.read.worst).toBeGreaterThanOrEqual(4.5)
    const gradient = saferPick(setKind(setGradient(DEFAULT_BACKGROUND, 'light', { from: '#202020', to: '#303030' }), 'gradient'), 'light')!
    expect(gradient.colors).toHaveLength(2)
    expect(gradient.read.worst).toBeGreaterThanOrEqual(4.5)
  })

  it('is nothing for glow or a picture', () => {
    expect(saferPick(DEFAULT_BACKGROUND, 'dark')).toBeNull()
    expect(saferPick(setKind(DEFAULT_BACKGROUND, 'picture'), 'dark')).toBeNull()
  })
})
