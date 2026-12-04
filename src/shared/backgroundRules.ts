/**
 * The rules for the picture behind the window (Settings > Appearance >
 * Background, desktop#1053): which files are taken, how big the stored copy
 * is, where it's served from, and how its brightest and darkest areas are
 * found for the readability check. Kept free of Electron so they're tested on
 * their own and the renderer asks them too; main's wallpaper.ts applies them.
 */
import { FILE_SCHEME } from './viewFileRules'

/** The largest file taken, as the issue asks. */
export const WALLPAPER_MAX_BYTES = 20 * 1024 * 1024
/** The stored copy's longest side; a larger picture is scaled down so the copy stays a sensible size. */
export const WALLPAPER_LONG_SIDE = 2560
/** A picture whose header says it has more pixels than this is refused before it's decoded, so a small file with huge dimensions never has to be held in memory to be scaled. */
export const WALLPAPER_MAX_PIXELS = 100_000_000
/** How much of the file is read to tell its kind and size: a JPEG's size sits after its APP segments (EXIF, ICC, a thumbnail), which can run long. */
export const WALLPAPER_HEAD_BYTES = 256 * 1024
/** The one fixed address of the stored copy: `conduit-file://background/wallpaper.png`. */
const BACKGROUND_HOST = 'background'
export const WALLPAPER_FILE = 'wallpaper.png'
/** Electron's nativeImage decodes PNG and JPEG only (its docs, Supported Formats), so those are the kinds taken. */
export const WALLPAPER_EXTENSIONS = ['png', 'jpg', 'jpeg'] as const

type WallpaperType = 'png' | 'jpeg'
type WallpaperRefusal = 'type' | 'size' | 'decode'

/** The picture's kind from its first bytes, not its name; null when it's neither. */
export function wallpaperType(head: Uint8Array): WallpaperType | null {
  const at = (i: number) => head[i] ?? -1
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return 'png'
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'jpeg'
  return null
}

/** The width and height a picture's header gives (a PNG's IHDR, a JPEG's first SOFn); null when the header doesn't hold them. */
export function wallpaperSize(head: Uint8Array): { width: number; height: number } | null {
  const at = (i: number) => head[i] ?? -1
  const u16 = (i: number) => (at(i) << 8) | at(i + 1)
  const u32 = (i: number) => at(i) * 0x1000000 + (at(i + 1) << 16) + (at(i + 2) << 8) + at(i + 3)
  const kind = wallpaperType(head)
  if (kind === 'png') {
    if (head.length < 24 || String.fromCharCode(at(12), at(13), at(14), at(15)) !== 'IHDR') return null
    return { width: u32(16), height: u32(20) }
  }
  if (kind === 'jpeg') {
    let i = 2
    while (i + 3 < head.length) {
      if (at(i) !== 0xff) return null
      const marker = at(i + 1)
      if (marker === 0xff) {
        i++
        continue
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        i += 2
        continue
      }
      if (marker === 0xd9 || marker === 0xda) return null
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (i + 8 >= head.length) return null
        return { height: u16(i + 5), width: u16(i + 7) }
      }
      i += 2 + u16(i + 2)
    }
  }
  return null
}

/**
 * Why a picked file is turned away before it's decoded: its name's extension,
 * its size, what its first bytes say it is, or dimensions (read from the header)
 * that are missing or past WALLPAPER_MAX_PIXELS.
 */
export function wallpaperRefusal(name: string, size: number, head: Uint8Array): WallpaperRefusal | null {
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  if (!(WALLPAPER_EXTENSIONS as readonly string[]).includes(extension)) return 'type'
  if (size > WALLPAPER_MAX_BYTES) return 'size'
  if (!wallpaperType(head)) return 'type'
  const pixels = wallpaperSize(head)
  return pixels && pixels.width > 0 && pixels.height > 0 && pixels.width * pixels.height <= WALLPAPER_MAX_PIXELS ? null : 'decode'
}

/** `width` by `height` scaled down so the longer side is at most `longSide`; never scaled up. */
export function fitWithin(width: number, height: number, longSide = WALLPAPER_LONG_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= longSide) return { width, height }
  const scale = longSide / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** What the stored copy is called in the page: the version changes with each pick, so a new picture isn't served from the old one's cache. */
export const wallpaperUrl = (version: number) => `${FILE_SCHEME}://${BACKGROUND_HOST}/${WALLPAPER_FILE}?v=${Math.max(0, Math.floor(version))}`

/** A bot's own stored copy (desktop#1265), named by the version it was picked at: `bot-<version>.png`. */
export const botWallpaperFile = (version: number) => `bot-${Math.max(0, Math.floor(version))}.png`
const BOT_FILE = /^bot-([1-9][0-9]{0,15})\.png$/

/** Whether `version` can name a bot's stored copy: a whole number above zero, as Date.now() gives. */
export const isBotWallpaperVersion = (version: unknown): version is number =>
  typeof version === 'number' && Number.isSafeInteger(version) && version > 0

/** What a bot's own copy is called in the page. */
export const botWallpaperUrl = (version: number) => `${FILE_SCHEME}://${BACKGROUND_HOST}/${botWallpaperFile(version)}`

/** Which stored copy a conduit-file request is for: the Everywhere one's file name, a bot's, or null for any other request. */
export function wallpaperRequestFile(url: URL): string | null {
  if (url.hostname !== BACKGROUND_HOST) return null
  const name = url.pathname.slice(1)
  if (name === WALLPAPER_FILE) return name
  const bot = BOT_FILE.exec(name)
  return bot && isBotWallpaperVersion(Number(bot[1])) ? name : null
}

/** Whether a conduit-file request is for a stored copy. */
export const isWallpaperRequest = (url: URL) => wallpaperRequestFile(url) !== null

/**
 * Whether a failed look at the stored copy means it's gone. Only a missing file
 * or folder says so: a refused, busy or failing disk says nothing about the
 * picture, and taking that as gone would drop a good picture for good.
 */
export const copyIsGone = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

const AREAS = 12

/** The window's own ground in each mode (--backdrop), 0 to 255: what a see-through part of a picture is laid over. */
export const GROUND_BYTES = { dark: [11, 13, 18], light: [245, 245, 247] } as const

/**
 * The brightest and the darkest area of a picture, as "#RRGGBB": the picture
 * is cut into a 12 by 12 grid and each cell averaged, so one speck doesn't
 * stand for an area. `bitmap` is Electron's BGRA bytes, premultiplied by alpha;
 * a see-through pixel is laid over the window's ground in the mode where the
 * area matters (the brightest area is what dark mode's light text sits on, so
 * the dark ground; the darkest is light mode's, so the light ground), so
 * transparent areas aren't taken for black. The readability check reads the
 * brightest area under light text and the darkest under dark text.
 */
export function pictureAreas(bitmap: Uint8Array, width: number, height: number): { bright: string; dark: string } {
  // Per cell: premultiplied r, g, b, the alpha total and the pixel count.
  const sums = Array.from({ length: AREAS * AREAS }, () => [0, 0, 0, 0, 0])
  for (let y = 0; y < height; y++) {
    const row = Math.min(AREAS - 1, Math.floor((y * AREAS) / height))
    for (let x = 0; x < width; x++) {
      const cell = sums[row * AREAS + Math.min(AREAS - 1, Math.floor((x * AREAS) / width))]!
      const i = (y * width + x) * 4
      cell[0]! += bitmap[i + 2] ?? 0
      cell[1]! += bitmap[i + 1] ?? 0
      cell[2]! += bitmap[i] ?? 0
      cell[3]! += bitmap[i + 3] ?? 255
      cell[4]!++
    }
  }
  const linear = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const filled = sums.filter(cell => cell[4]! > 0)
  if (filled.length === 0) return { bright: '#808080', dark: '#808080' }
  const averageOver = (ground: readonly number[]) =>
    filled.map(cell => {
      const n = cell[4]!
      const clear = (n * 255 - cell[3]!) / 255
      const rgb = [0, 1, 2].map(k => (cell[k]! + ground[k]! * clear) / n) as [number, number, number]
      return { rgb, light: 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]) }
    })
  const hex = ([r, g, b]: readonly [number, number, number]) =>
    `#${[r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`
  const brightest = averageOver(GROUND_BYTES.dark).reduce((a, b) => (b.light > a.light ? b : a))
  const darkest = averageOver(GROUND_BYTES.light).reduce((a, b) => (b.light < a.light ? b : a))
  return { bright: hex(brightest.rgb), dark: hex(darkest.rgb) }
}

/** What picking a picture answers: the stored copy's facts, or why there isn't one. */
export type BackgroundPick =
  | { ok: true; name: string; width: number; height: number; bright: string; dark: string; version: number }
  | { ok: false; reason: 'cancelled' | WallpaperRefusal | 'write' }
