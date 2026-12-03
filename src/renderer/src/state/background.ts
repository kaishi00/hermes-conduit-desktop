/**
 * Settings > Appearance > Background (desktop#1053): what's behind the window
 * on this computer. Glow is the look Conduit has always had (the profile's
 * glow color); Picture, Solid and Gradient replace it. One key,
 * `conduit.background`, keeps the choice, the solid and gradient picks for
 * dark and for light mode, and the picture's dim and blur. It's read
 * synchronously before the first paint and followed across windows by the
 * `storage` event (main.tsx), as the accent is.
 *
 * A set background overrides --canvas, which is the only place the glow
 * enters (theme.css), so it replaces the glow rather than lying under it, and
 * makes the translucent surfaces (the rail, the chat list, the bar, the
 * composer, the glass cards) solid so text on them reads on any background.
 * A solid or gradient that fails the readability check (backgroundContrast.ts)
 * is only previewed until the person applies it anyway or picks a safer
 * shade; the pick itself is never changed for them.
 */
import { GROUND_BYTES, wallpaperUrl } from '../../../shared/backgroundRules'
import { isHex } from './appearance'
import {
  READABLE,
  gradientReadability,
  pictureReadability,
  saferGradient,
  saferShade,
  solidReadability,
  type Mode,
  type Readability
} from './backgroundContrast'

export const BACKGROUND_KEY = 'conduit.background'
const STYLE_ID = 'conduit-background'

export type BackgroundKind = 'glow' | 'picture' | 'solid' | 'gradient'
export const BACKGROUND_KINDS: BackgroundKind[] = ['glow', 'picture', 'solid', 'gradient']

export const DIM_MIN = 30
export const DIM_MAX = 90
export const BLUR_MAX = 40

type Hex = `#${string}`

export interface SolidPick {
  color: Hex
  /** "Apply anyway" was used on a pick below 4.5:1. Cleared by any change to the pick, or when it reaches 4.5:1. */
  acceptedLowContrast: boolean
}
export interface GradientPick {
  from: Hex
  to: Hex
  /** CSS degrees, 0 to 360. */
  angle: number
  acceptedLowContrast: boolean
}
export interface PicturePick {
  /** How far the picture fades toward the window's own ground, in percent (30 to 90). */
  dim: number
  /** Blur in pixels (0 to 40). */
  blur: number
  /** Which stored copy: 0 for none, else the pick's time, so a new picture isn't served from the old one's cache. */
  v: number
  name: string
  width: number
  height: number
  /** The brightest and darkest areas of the stored copy (pictureAreas), for the readability check. */
  bright: Hex
  dark: Hex
}
export interface Background {
  kind: BackgroundKind
  solid: Record<Mode, SolidPick>
  gradient: Record<Mode, GradientPick>
  picture: PicturePick
}

export const DEFAULT_BACKGROUND: Background = {
  kind: 'glow',
  solid: {
    dark: { color: '#1D2540', acceptedLowContrast: false },
    light: { color: '#E9EDF7', acceptedLowContrast: false }
  },
  gradient: {
    dark: { from: '#2A1F4D', to: '#1C3D5A', angle: 135, acceptedLowContrast: false },
    light: { from: '#D7E6FF', to: '#FFE3EC', angle: 135, acceptedLowContrast: false }
  },
  picture: { dim: 70, blur: 8, v: 0, name: '', width: 0, height: 0, bright: '#808080', dark: '#808080' }
}

// What's read from storage is checked here, once: a bad hex, an out-of-range number or a wrong type falls back to the default for that field.
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const color = (value: unknown, fallback: Hex): Hex => (typeof value === 'string' && isHex(value) ? (value.toUpperCase() as Hex) : fallback)
const whole = (value: unknown, low: number, high: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback

function solidPick(value: unknown, mode: Mode): SolidPick {
  const raw = record(value)
  const pick: SolidPick = { color: color(raw.color, DEFAULT_BACKGROUND.solid[mode].color), acceptedLowContrast: raw.acceptedLowContrast === true }
  return settled(pick, solidReadability(pick.color, mode))
}

function gradientPick(value: unknown, mode: Mode): GradientPick {
  const raw = record(value)
  const fallback = DEFAULT_BACKGROUND.gradient[mode]
  const pick: GradientPick = {
    from: color(raw.from, fallback.from),
    to: color(raw.to, fallback.to),
    angle: whole(raw.angle, 0, 360, fallback.angle),
    acceptedLowContrast: raw.acceptedLowContrast === true
  }
  return settled(pick, gradientReadability(pick.from, pick.to, mode))
}

/** A pick that reads needs no acceptance, so a flag left from a color that didn't is dropped. */
function settled<T extends { acceptedLowContrast: boolean }>(pick: T, read: Readability): T {
  return pick.acceptedLowContrast && read.worst >= READABLE ? { ...pick, acceptedLowContrast: false } : pick
}

function picturePick(value: unknown): PicturePick {
  const raw = record(value)
  const fallback = DEFAULT_BACKGROUND.picture
  return {
    dim: whole(raw.dim, DIM_MIN, DIM_MAX, fallback.dim),
    blur: whole(raw.blur, 0, BLUR_MAX, fallback.blur),
    v: whole(raw.v, 0, Number.MAX_SAFE_INTEGER, 0),
    name: typeof raw.name === 'string' ? raw.name.slice(0, 255) : '',
    width: whole(raw.width, 0, 1_000_000, 0),
    height: whole(raw.height, 0, 1_000_000, 0),
    bright: color(raw.bright, fallback.bright),
    dark: color(raw.dark, fallback.dark)
  }
}

/** Whatever was stored, as a Background: bad fields take their defaults, numbers are held to their ranges. */
export function normalizeBackground(value: unknown): Background {
  const raw = record(value)
  const solid = record(raw.solid)
  const gradient = record(raw.gradient)
  const kind = BACKGROUND_KINDS.find(k => k === raw.kind) ?? 'glow'
  return {
    kind,
    solid: { dark: solidPick(solid.dark, 'dark'), light: solidPick(solid.light, 'light') },
    gradient: { dark: gradientPick(gradient.dark, 'dark'), light: gradientPick(gradient.light, 'light') },
    picture: picturePick(raw.picture)
  }
}

export function readBackground(): Background {
  try {
    const text = localStorage.getItem(BACKGROUND_KEY)
    return normalizeBackground(text ? JSON.parse(text) : null)
  } catch {
    return DEFAULT_BACKGROUND
  }
}

/** Glow with nothing else changed is the default: nothing is kept. */
function writeBackground(background: Background): void {
  try {
    if (JSON.stringify(background) === JSON.stringify(DEFAULT_BACKGROUND)) localStorage.removeItem(BACKGROUND_KEY)
    else localStorage.setItem(BACKGROUND_KEY, JSON.stringify(background))
  } catch {
    // The default next time.
  }
}

/** How the pick reads in `mode`: null for glow, and for a picture that hasn't been chosen. */
export function backgroundReadability(background: Background, mode: Mode): Readability | null {
  switch (background.kind) {
    case 'solid':
      return solidReadability(background.solid[mode].color, mode)
    case 'gradient': {
      const pick = background.gradient[mode]
      return gradientReadability(pick.from, pick.to, mode)
    }
    case 'picture':
      return background.picture.v > 0 ? pictureReadability(background.picture, background.picture.dim, mode) : null
    default:
      return null
  }
}

/** Whether the solid or gradient pick is drawn in `mode`: it reads, or "Apply anyway" kept it. Otherwise it's only previewed. */
export function isApplied(background: Background, mode: Mode): boolean {
  const read = backgroundReadability(background, mode)
  if (!read) return false
  if (background.kind === 'picture') return true
  const pick = background.kind === 'solid' ? background.solid[mode] : background.gradient[mode]
  return read.level === 'ok' || pick.acceptedLowContrast
}

// Edits. Each returns a new Background; a change to a pick's colors or angle clears its "Apply anyway".

export const setKind = (background: Background, kind: BackgroundKind): Background => ({ ...background, kind })

export function setSolid(background: Background, mode: Mode, value: string): Background {
  if (!isHex(value)) return background
  return { ...background, solid: { ...background.solid, [mode]: { color: value.toUpperCase() as Hex, acceptedLowContrast: false } } }
}

export function setGradient(background: Background, mode: Mode, change: { from?: string; to?: string; angle?: number }): Background {
  const now = background.gradient[mode]
  const next: GradientPick = {
    from: change.from && isHex(change.from) ? (change.from.toUpperCase() as Hex) : now.from,
    to: change.to && isHex(change.to) ? (change.to.toUpperCase() as Hex) : now.to,
    angle: change.angle === undefined ? now.angle : whole(change.angle, 0, 360, now.angle),
    acceptedLowContrast: false
  }
  return { ...background, gradient: { ...background.gradient, [mode]: next } }
}

export const swapGradient = (background: Background, mode: Mode): Background =>
  setGradient(background, mode, { from: background.gradient[mode].to, to: background.gradient[mode].from })

export function setPicture(background: Background, change: Partial<PicturePick>): Background {
  return { ...background, picture: picturePick({ ...background.picture, ...change }) }
}

/** "Apply anyway": keeps the pick as it is and stops it being only a preview. Nothing to do for a pick that reads. */
export function applyAnyway(background: Background, mode: Mode): Background {
  if (background.kind === 'solid') {
    const pick = background.solid[mode]
    return solidReadability(pick.color, mode).worst >= READABLE ? background : { ...background, solid: { ...background.solid, [mode]: { ...pick, acceptedLowContrast: true } } }
  }
  if (background.kind === 'gradient') {
    const pick = background.gradient[mode]
    return gradientReadability(pick.from, pick.to, mode).worst >= READABLE
      ? background
      : { ...background, gradient: { ...background.gradient, [mode]: { ...pick, acceptedLowContrast: true } } }
  }
  return background
}

/** What "Use a safer shade" would change the pick to, for the swatch and ratio beside the button; null for glow and picture. */
export function saferPick(background: Background, mode: Mode): { colors: Hex[]; read: Readability } | null {
  if (background.kind === 'solid') {
    const safe = saferShade(background.solid[mode].color, mode)
    return { colors: [safe], read: solidReadability(safe, mode) }
  }
  if (background.kind === 'gradient') {
    const pick = background.gradient[mode]
    const safe = saferGradient(pick.from, pick.to, mode)
    return { colors: [safe.from, safe.to], read: gradientReadability(safe.from, safe.to, mode) }
  }
  return null
}

export function applySaferShade(background: Background, mode: Mode): Background {
  const safe = saferPick(background, mode)
  if (!safe) return background
  return background.kind === 'solid' ? setSolid(background, mode, safe.colors[0]!) : setGradient(background, mode, { from: safe.colors[0], to: safe.colors[1] })
}

// Painting.

/**
 * The see-through fills cards, fields and code blocks are made of, as
 * styles/theme.css has them (test/background.test.ts fails when these drift
 * from it): a tint over whatever is behind, which on a set background would be
 * the picture or the color. Each is laid over the window's own ground
 * (--backdrop) to make its solid equivalent.
 */
export const TRANSLUCENT_FILLS: Record<Mode, Record<string, readonly [number, number, number, number]>> = {
  dark: { '--surface': [255, 255, 255, 0.05], '--surface-hover': [255, 255, 255, 0.08], '--field': [255, 255, 255, 0.07], '--code-bg': [255, 255, 255, 0.06] },
  light: { '--surface': [0, 0, 0, 0.04], '--surface-hover': [0, 0, 0, 0.07], '--field': [0, 0, 0, 0.05], '--code-bg': [0, 0, 0, 0.05] }
}

const flattened = (mode: Mode): Record<string, string> =>
  Object.fromEntries(
    Object.entries(TRANSLUCENT_FILLS[mode]).map(([name, [r, g, b, a]]) => {
      const ground = GROUND_BYTES[mode]
      const channel = (v: number, k: number) => Math.round(v * a + ground[k]! * (1 - a)).toString(16).padStart(2, '0')
      return [name, `#${channel(r, 0)}${channel(g, 1)}${channel(b, 2)}`]
    })
  )

/** The solid surfaces a set background gives the rail, the chat list, the bar, the composer, the glass cards and the translucent card fills (--surface and kin), in place of their see-through ones. */
const SOLID_SURFACES: Record<Mode, Record<string, string>> = {
  dark: {
    ...flattened('dark'),
    '--bar': '#0e1016',
    '--rail': '#0c0e13',
    '--list': '#13151c',
    '--composer': '#12141b',
    '--glass': '#161820',
    '--glass-strong': '#181a22'
  },
  light: {
    ...flattened('light'),
    '--bar': '#ffffff',
    '--rail': '#fafbfd',
    '--list': '#ffffff',
    '--composer': '#ffffff',
    '--glass': '#ffffff',
    '--glass-strong': '#ffffff'
  }
}

/** The CSS value a solid or gradient puts behind the window; null for the others. */
export function canvasValue(background: Background, mode: Mode): string | null {
  if (background.kind === 'solid') return background.solid[mode].color
  if (background.kind === 'gradient') {
    const { from, to, angle } = background.gradient[mode]
    return `linear-gradient(${angle}deg, ${from}, ${to})`
  }
  return null
}

function modeBlock(background: Background, mode: Mode): string {
  if (!isApplied(background, mode)) return ''
  const vars = { ...SOLID_SURFACES[mode] }
  const canvas = canvasValue(background, mode)
  const rules = [`:root { ${Object.entries({ '--canvas': canvas ?? 'transparent', ...vars }).map(([k, v]) => `${k}: ${v};`).join(' ')} }`]
  // The body shows before the page is drawn, so it takes the color too and nothing flashes at startup.
  if (canvas) rules.push(`body { background: ${canvas}; }`)
  // The quick window paints --canvas as a background-image, which a plain color isn't, so a solid is set as its color; a gradient and the picture (not drawn there) go as they are.
  if (background.kind === 'solid') rules.push(`html[data-window='quick'] .quick.started { background-color: ${canvas}; }`)
  else {
    // A picture: a fixed layer behind the page (under everything, a sheet drawn into the body too), blurred, with the window's own ground laid over it by `dim`.
    const { blur, dim, v } = background.picture
    rules.push(
      `html:not([data-window='quick']) body::before { content: ''; position: fixed; inset: ${-2 * blur}px; z-index: -1; pointer-events: none; background: url("${wallpaperUrl(v)}") center / cover no-repeat; filter: blur(${blur}px); }`,
      `html:not([data-window='quick']) body::after { content: ''; position: fixed; inset: 0; z-index: -1; pointer-events: none; background: var(--backdrop); opacity: ${dim / 100}; }`
    )
  }
  return rules.join(' ')
}

/** The stylesheet a background adds over theme.css; none for glow, which is theme.css's own look. Each mode's block stands alone, so a mode that isn't drawn keeps the glow. */
export function backgroundStyle(background: Background): string {
  const dark = modeBlock(background, 'dark')
  const light = modeBlock(background, 'light')
  return [dark && `@media (prefers-color-scheme: dark) { ${dark} }`, light && `@media (prefers-color-scheme: light) { ${light} }`].filter(Boolean).join('\n')
}

function applyBackground(background: Background): void {
  let style = document.getElementById(STYLE_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = backgroundStyle(background)
}

/** Keeps and draws a change made on this page. */
export function saveBackground(background: Background): void {
  writeBackground(background)
  applyBackground(background)
}

/** At startup, before the first paint, and again when another window changes it. */
export function applyStoredBackground(): void {
  applyBackground(readBackground())
}
