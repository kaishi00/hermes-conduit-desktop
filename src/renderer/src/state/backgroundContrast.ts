/**
 * The readability check behind Settings > Appearance > Background (desktop#1053):
 * the WCAG contrast of the app's text (--text) and secondary text (--text-2)
 * against what a background puts behind it, in the mode it's drawn in. A
 * solid is one color; a gradient is its worst sampled stop; a picture is its
 * brightest area under light text and its darkest under dark text, once
 * dimmed. Three levels: ok (4.5:1 and up, WCAG AA), amber (3 to 4.5) and red
 * (under 3). A safer shade keeps a color's hue and saturation and moves its
 * lightness just far enough to read. Pure, so it's tested on its own.
 */
import { GROUND_BYTES } from '../../../shared/backgroundRules'
import { adjusted, contrast, fromHsl, hsl, hex, parseHex, type RGB } from './appearance'

export type Mode = 'dark' | 'light'
export type Level = 'ok' | 'amber' | 'red'

export const READABLE = 4.5
const HARD = 3

export const levelOf = (ratio: number): Level => (ratio >= READABLE ? 'ok' : ratio >= HARD ? 'amber' : 'red')

/** A ratio as shown: cut, not rounded, to one decimal, so "4.5" is never shown for 4.46. */
export const showRatio = (ratio: number) => (Math.floor(ratio * 10 + 1e-9) / 10).toFixed(1)

type RGBA = [number, number, number, number]
/**
 * The app's text colors in each mode, as styles/theme.css has them (--text,
 * --text-2); test/backgroundContrast.test.ts reads theme.css and fails when
 * these drift from it. --text-2 is see-through, so it's laid over the ground.
 */
export const INK: Record<Mode, { text: RGBA; secondary: RGBA }> = {
  dark: { text: [1, 1, 1, 1], secondary: [235 / 255, 235 / 255, 245 / 255, 0.75] },
  light: { text: [17 / 255, 19 / 255, 24 / 255, 1], secondary: [30 / 255, 32 / 255, 40 / 255, 0.8] }
}

/** The window's own ground in each mode (--backdrop): what a picture is dimmed toward. */
const GROUND: Record<Mode, RGB> = {
  dark: GROUND_BYTES.dark.map(v => v / 255) as RGB,
  light: GROUND_BYTES.light.map(v => v / 255) as RGB
}

const over = ([r, g, b, a]: RGBA, ground: RGB): RGB => [r * a + ground[0] * (1 - a), g * a + ground[1] * (1 - a), b * a + ground[2] * (1 - a)]

export interface Readability {
  text: number
  secondary: number
  /** The lower of the two: what the level is judged by. */
  worst: number
  level: Level
  /** Which of the two is lower. */
  weakest: 'text' | 'secondary'
}

/** The lowest contrast of --text and --text-2 over each of `grounds`. */
export function readability(grounds: RGB[], mode: Mode): Readability {
  let text = Infinity
  let secondary = Infinity
  for (const ground of grounds) {
    text = Math.min(text, contrast(over(INK[mode].text, ground), ground))
    secondary = Math.min(secondary, contrast(over(INK[mode].secondary, ground), ground))
  }
  const worst = Math.min(text, secondary)
  return { text, secondary, worst, level: levelOf(worst), weakest: secondary <= text ? 'secondary' : 'text' }
}

/** A gradient's stops as CSS draws it (straight sRGB between the two colors), the ends included; 101 of them, close enough that the worst point between two stops can't sit meaningfully under the worst stop. */
export function gradientStops(from: RGB, to: RGB, count = 101): RGB[] {
  return Array.from({ length: count }, (_, i) => {
    const at = i / (count - 1)
    return from.map((v, k) => v + (to[k]! - v) * at) as RGB
  })
}

export const solidReadability = (color: string, mode: Mode) => readability([parseHex(color)], mode)
export const gradientReadability = (from: string, to: string, mode: Mode) => readability(gradientStops(parseHex(from), parseHex(to)), mode)

/** The area of a picture that is hardest on the text: its brightest under light text, its darkest under dark text. */
function worstArea(areas: { bright: string; dark: string }, mode: Mode): RGB {
  return parseHex(mode === 'dark' ? areas.bright : areas.dark)
}

/** The picture's worst area after `dim` percent of the window's ground is laid over it. */
function dimmed(areas: { bright: string; dark: string }, dim: number, mode: Mode): RGB {
  const area = worstArea(areas, mode)
  const at = dim / 100
  return area.map((v, k) => v * (1 - at) + GROUND[mode][k]! * at) as RGB
}

/** That worst area as "#RRGGBB": the color the text sits on, for drawing the readability samples. */
export const pictureGround = (areas: { bright: string; dark: string }, dim: number, mode: Mode): string => hex(dimmed(areas, dim, mode))

export const pictureReadability = (areas: { bright: string; dark: string }, dim: number, mode: Mode) => readability([dimmed(areas, dim, mode)], mode)

/** The least dim, from `from` up to `limit`, at which a picture reads; null when even `limit` doesn't. */
export function dimToRead(areas: { bright: string; dark: string }, mode: Mode, from: number, limit: number): number | null {
  for (let dim = from; dim <= limit; dim++) if (pictureReadability(areas, dim, mode).worst >= READABLE) return dim
  return null
}

/** A color as it will be stored and drawn: to 8 bits a channel, as "#RRGGBB". */
const quantized = (color: RGB): RGB => parseHex(hex(color))
const asHex = (color: RGB) => hex(color).toUpperCase() as `#${string}`

const reads = (mode: Mode) => (ground: RGB) => readability([quantized(ground)], mode).worst >= READABLE

/** `color` with its lightness moved, away from the text's, until it reads. White and black both read, so it ends. */
export function saferShade(color: string, mode: Mode): `#${string}` {
  return asHex(adjusted(parseHex(color), mode === 'light', reads(mode)))
}

/** A gradient's two colors, each made to read, then both moved on together until the worst stop between them reads too. */
export function saferGradient(from: string, to: string, mode: Mode): { from: `#${string}`; to: `#${string}` } {
  const ends = [from, to].map(color => parseHex(saferShade(color, mode)))
  const shift = (color: RGB, by: number): RGB => {
    const [h, s, l] = hsl(color)
    return fromHsl(h, s, Math.min(1, Math.max(0, l + (mode === 'light' ? by : -by))))
  }
  for (let by = 0; by <= 1; by += 0.005) {
    const pair = ends.map(color => quantized(shift(color, by))) as [RGB, RGB]
    if (readability(gradientStops(pair[0], pair[1]), mode).worst >= READABLE) return { from: asHex(pair[0]), to: asHex(pair[1]) }
  }
  return mode === 'light' ? { from: '#FFFFFF', to: '#FFFFFF' } : { from: '#000000', to: '#000000' }
}

/** The gradient presets, each with a pair for each mode; every one reads in its mode. */
export const GRADIENT_PRESETS: { id: 'dusk' | 'deepSea' | 'forest' | 'plum' | 'slate'; dark: [string, string]; light: [string, string] }[] = [
  { id: 'dusk', dark: ['#2A1F4D', '#1C3D5A'], light: ['#D7E6FF', '#FFE3EC'] },
  { id: 'deepSea', dark: ['#0F2C44', '#14505C'], light: ['#D4EEF5', '#E3F1FF'] },
  { id: 'forest', dark: ['#14301F', '#2B4A2E'], light: ['#DDF0DC', '#F2F7DA'] },
  { id: 'plum', dark: ['#3A1F3F', '#5A2A4A'], light: ['#EBD9F2', '#FBE0EC'] },
  { id: 'slate', dark: ['#23272F', '#3A4252'], light: ['#E2E6EE', '#F3F4F8'] }
]

/** Solid shades that read in each mode: the row under the color picker. */
export const SAFE_SHADES: Record<Mode, string[]> = {
  dark: ['#0B0D12', '#1D2540', '#2A1F4D', '#173324', '#3A1F2B', '#1F2A5A'],
  light: ['#F5F5F7', '#E9EDF7', '#EFE9F8', '#E6F2EA', '#F8EAEA', '#EAF0FF']
}
