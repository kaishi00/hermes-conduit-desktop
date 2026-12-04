import { describe, expect, it } from 'vitest'
import {
  WALLPAPER_EXTENSIONS,
  WALLPAPER_HEAD_BYTES,
  WALLPAPER_LONG_SIDE,
  WALLPAPER_MAX_BYTES,
  botWallpaperUrl,
  copyIsGone,
  fitWithin,
  isBotWallpaperVersion,
  isWallpaperRequest,
  pictureAreas,
  wallpaperRefusal,
  wallpaperRequestFile,
  wallpaperSize,
  wallpaperType,
  wallpaperUrl
} from '../src/shared/backgroundRules'

const be = (value: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (value >>> (8 * (bytes - 1 - i))) & 255)
const ascii = (text: string) => [...text].map(c => c.charCodeAt(0))
/** A PNG's first bytes: the signature and an IHDR of this size. */
const png = (width: number, height: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13, 4), ...ascii('IHDR'), ...be(width, 4), ...be(height, 4), 8, 6, 0, 0, 0])
/** A JPEG's first bytes: an APP0 of `app` bytes, a DHT, then a SOF0 of this size. */
const jpeg = (width: number, height: number, app = 14, sof = 0xc0) =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...be(app + 2, 2), ...new Array(app).fill(0), 0xff, 0xc4, 0, 4, 1, 2, 0xff, sof, 0, 17, 8, ...be(height, 2), ...be(width, 2), 3])
const PNG = png(800, 600)
const JPEG = jpeg(800, 600)
const WEBP = Uint8Array.from([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBP'), ...ascii('VP8 ')])

describe('the picture behind the window: which files are taken', () => {
  it('knows a PNG and a JPEG by their first bytes', () => {
    expect(wallpaperType(PNG)).toBe('png')
    expect(wallpaperType(JPEG)).toBe('jpeg')
    expect(wallpaperType(Uint8Array.from([0x47, 0x49, 0x46, 0x38]))).toBeNull()
    expect(wallpaperType(new Uint8Array())).toBeNull()
  })

  it('refuses a WebP, which nativeImage cannot decode, by its name and by its bytes', () => {
    expect(WALLPAPER_EXTENSIONS).not.toContain('webp')
    expect(wallpaperType(WEBP)).toBeNull()
    expect(wallpaperRefusal('hills.webp', 5, WEBP)).toBe('type')
    expect(wallpaperRefusal('hills.png', 5, WEBP)).toBe('type')
  })

  it('takes both kinds by name, at or under 20 MB', () => {
    expect(wallpaperRefusal('hills.PNG', 1000, PNG)).toBeNull()
    expect(wallpaperRefusal('hills.jpeg', WALLPAPER_MAX_BYTES, JPEG)).toBeNull()
    expect(wallpaperRefusal('hills.jpg', 1000, JPEG)).toBeNull()
  })

  it('turns away a file over 20 MB', () => {
    expect(wallpaperRefusal('hills.png', WALLPAPER_MAX_BYTES + 1, PNG)).toBe('size')
  })

  it('turns away another name, and a name that lies about what is inside', () => {
    expect(wallpaperRefusal('hills.gif', 10, PNG)).toBe('type')
    expect(wallpaperRefusal('hills', 10, PNG)).toBe('type')
    expect(wallpaperRefusal('notes.png', 10, new TextEncoder().encode('<svg onload=alert(1)>'))).toBe('type')
    expect(wallpaperRefusal('hills.jpg', 10, PNG)).toBeNull()
  })
})

describe('the size a header gives, read before anything is decoded', () => {
  it('reads a PNG\'s IHDR', () => {
    expect(wallpaperSize(png(6000, 4000))).toEqual({ width: 6000, height: 4000 })
    expect(wallpaperSize(png(4_000_000_000, 1))).toEqual({ width: 4_000_000_000, height: 1 })
  })

  it('reads a JPEG\'s SOF, past long APP segments and for any SOFn', () => {
    expect(wallpaperSize(jpeg(6000, 4000))).toEqual({ width: 6000, height: 4000 })
    expect(wallpaperSize(jpeg(1920, 1080, 60000))).toEqual({ width: 1920, height: 1080 })
    expect(wallpaperSize(jpeg(1920, 1080, 14, 0xc2))).toEqual({ width: 1920, height: 1080 })
  })

  it('answers null when the header does not hold a size', () => {
    expect(wallpaperSize(PNG.subarray(0, 20))).toBeNull()
    expect(wallpaperSize(jpeg(10, 10).subarray(0, 30))).toBeNull()
    expect(wallpaperSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull()
    expect(wallpaperSize(new Uint8Array())).toBeNull()
  })

  it('refuses a picture over 100 million pixels, however small its file, and one with no size', () => {
    expect(wallpaperRefusal('big.png', 900, png(10000, 10000))).toBeNull()
    expect(wallpaperRefusal('bomb.png', 900, png(10001, 10000))).toBe('decode')
    expect(wallpaperRefusal('bomb.png', 900, png(65535, 65535))).toBe('decode')
    expect(wallpaperRefusal('bomb.jpg', 900, jpeg(65535, 65535))).toBe('decode')
    expect(wallpaperRefusal('flat.png', 900, png(0, 50))).toBe('decode')
    expect(wallpaperRefusal('cut.png', 900, PNG.subarray(0, 12))).toBe('decode')
  })

  it('reads enough of a file to find a JPEG size behind a large EXIF', () => {
    expect(WALLPAPER_HEAD_BYTES).toBeGreaterThanOrEqual(64 * 1024)
    expect(wallpaperSize(jpeg(1, 1, 60000))).not.toBeNull()
  })
})

describe('the stored copy', () => {
  it('scales a large picture down to the longest side, and never up', () => {
    expect(fitWithin(5120, 2880)).toEqual({ width: WALLPAPER_LONG_SIDE, height: 1440 })
    expect(fitWithin(2880, 5120)).toEqual({ width: 1440, height: WALLPAPER_LONG_SIDE })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(100000, 1)).toEqual({ width: WALLPAPER_LONG_SIDE, height: 1 })
  })

  it('is served from one fixed address, new with each pick', () => {
    expect(wallpaperUrl(3)).toBe('conduit-file://background/wallpaper.png?v=3')
    expect(wallpaperUrl(-1)).toBe('conduit-file://background/wallpaper.png?v=0')
    expect(isWallpaperRequest(new URL(wallpaperUrl(3)))).toBe(true)
    expect(isWallpaperRequest(new URL('conduit-file://background/other.png'))).toBe(false)
    expect(isWallpaperRequest(new URL('conduit-file://0a1b2c/file.png'))).toBe(false)
  })

  it('serves a bot’s own copy by its version, and nothing a page could bend into another path (desktop#1265)', () => {
    expect(botWallpaperUrl(1765000000000)).toBe('conduit-file://background/bot-1765000000000.png')
    expect(wallpaperRequestFile(new URL(botWallpaperUrl(42)))).toBe('bot-42.png')
    expect(wallpaperRequestFile(new URL(wallpaperUrl(3)))).toBe('wallpaper.png')
    for (const bad of ['bot-0.png', 'bot-01.png', 'bot-1.jpg', 'bot-x.png', 'bot-1.png/..', '..%2Fbot-1.png', 'bot-12345678901234567.png'])
      expect(wallpaperRequestFile(new URL(`conduit-file://background/${bad}`))).toBeNull()
    expect(wallpaperRequestFile(new URL('conduit-file://elsewhere/bot-1.png'))).toBeNull()
    expect(isBotWallpaperVersion(5)).toBe(true)
    for (const bad of [0, -1, 1.5, '5', null, undefined, Number.MAX_SAFE_INTEGER + 1]) expect(isBotWallpaperVersion(bad)).toBe(false)
  })

  it('counts as gone only when the file or its folder is missing, not when the disk refuses or fails', () => {
    const failure = (code: string) => Object.assign(new Error(code), { code })
    expect(copyIsGone(failure('ENOENT'))).toBe(true)
    expect(copyIsGone(failure('ENOTDIR'))).toBe(true)
    for (const code of ['EACCES', 'EPERM', 'EMFILE', 'EIO', 'EBUSY']) expect(copyIsGone(failure(code))).toBe(false)
    expect(copyIsGone(new Error('no code'))).toBe(false)
    expect(copyIsGone(null)).toBe(false)
  })
})

describe('the brightest and darkest area of a picture', () => {
  const bgra = (width: number, height: number, color: (x: number, y: number) => [number, number, number]) => {
    const out = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [r, g, b] = color(x, y)
        out.set([b, g, r, 255], (y * width + x) * 4)
      }
    return out
  }

  it('finds the light and the dark half of a picture', () => {
    const areas = pictureAreas(bgra(48, 24, x => (x < 24 ? [250, 240, 230] : [10, 20, 30])), 48, 24)
    expect(areas).toEqual({ bright: '#faf0e6', dark: '#0a141e' })
  })

  it('does not let one bright speck stand for an area', () => {
    const areas = pictureAreas(bgra(240, 240, (x, y) => (x === 5 && y === 5 ? [255, 255, 255] : [40, 40, 40])), 240, 240)
    expect(areas.bright).not.toBe('#ffffff')
    expect(areas.bright.slice(1, 3)).toMatch(/^(28|29|2a|2b)$/)
  })

  it('answers a grey for a picture with no pixels', () => {
    expect(pictureAreas(new Uint8Array(), 0, 0)).toEqual({ bright: '#808080', dark: '#808080' })
  })

  const premultiplied = (width: number, height: number, pixel: [number, number, number, number]) => {
    const out = new Uint8Array(width * height * 4)
    const [r, g, b, a] = pixel
    for (let i = 0; i < width * height; i++) out.set([Math.round((b * a) / 255), Math.round((g * a) / 255), Math.round((r * a) / 255), a], i * 4)
    return out
  }

  it('lays a see-through area over the window ground, where it matters, rather than counting it as black', () => {
    const clear = pictureAreas(premultiplied(24, 24, [0, 0, 0, 0]), 24, 24)
    expect(clear.bright).toBe('#0b0d12')
    expect(clear.dark).toBe('#f5f5f7')
  })

  it('weights a half see-through area by its alpha', () => {
    const half = pictureAreas(premultiplied(24, 24, [255, 255, 255, 128]), 24, 24)
    expect(parseInt(half.bright.slice(1, 3), 16)).toBeGreaterThan(120)
    expect(parseInt(half.bright.slice(1, 3), 16)).toBeLessThan(140)
    expect(parseInt(half.dark.slice(1, 3), 16)).toBeGreaterThan(245)
  })
})

