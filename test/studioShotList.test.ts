import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveShotList } from '../src/main/studio/saveShotList'
import { samples } from '../src/main/studio/shotStills'
import { shotList, shotListJSON, type SaveShotList } from '../src/shared/shotList'
import type { StudioView } from '../src/shared/studio'

function parseSheet(html: string) {
  const { DOMParser } = new Window()
  return new DOMParser().parseFromString(html, 'text/html')
}

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'studio-shots-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

const film = (): StudioView => ({
  id: 'film', title: 'Train / 夜', folder: '/films/train',
  cuts: { working: {
    key: 'shown', fps: 24, frames: 66, file: '/private/cut.mp4', starts: [0, 18, 42], missing: ['interlude'],
    items: [
      { id: 'station', hash: 'old', version: 2, in: 10, out: 34, xfadeIn: 0 },
      { id: 'depart', hash: 'train', version: 1, in: 0, out: 24, xfadeIn: 6 },
      { id: 'station', hash: 'latest', version: 3, in: 5, out: 29, xfadeIn: 0 }
    ]
  } },
  scenes: { station: { id: 'station', hash: 'latest', approved: 'old' } },
  shelf: [{ prompt: 'private prompt' }], notes: [{ text: 'not for export' }]
} as unknown as StudioView)
const select = (v: StudioView): SaveShotList => ({
  op: 'save-shot-list', host: v.home?.host ?? null, folder: v.folder, expected: shotListJSON(v)!
})

it('saves exact shot order, overlapping ranges, trim and per-render decisions as they stood before the picker', async () => {
  const v = film()
  const path = join(dir, 'review.json')
  const request = select(v)
  const result = await saveShotList(v, request, async name => {
    expect(name).toMatch(/^Train - 夜 - Shot list - \d{4}-\d{2}-\d{2}\.json$/)
    v.scenes.station.approved = 'latest'
    v.cuts.working!.key = 'next'
    return path
  })
  expect(result).toEqual({ saved: path })
  const body = await readFile(path, 'utf8')
  expect(body).toBe(request.expected)
  expect(body).not.toMatch(/private|not for export|films\/train/)
  const sheet = JSON.parse(body)
  expect(sheet.film).toEqual({ id: 'film', title: 'Train / 夜' })
  expect(sheet.workingCut).toEqual({ key: 'shown', fps: 24, frames: 66, missingScenes: ['interlude'] })
  expect(sheet.shots).toMatchObject([
    { shot: 1, sceneId: 'station', renderVersion: 2, renderHash: 'old', approved: true, matchesCurrentScene: false,
      cutStartFrame: 0, cutEndFrameExclusive: 24, renderInFrame: 10, renderOutFrameExclusive: 34 },
    { shot: 2, sceneId: 'depart', approved: null, matchesCurrentScene: null, crossfadeInFrames: 6, startSeconds: 0.75, endSecondsExclusive: 1.75 },
    { shot: 3, sceneId: 'station', renderVersion: 3, approved: false, matchesCurrentScene: true, cutStartFrame: 42, cutEndFrameExclusive: 66 }
  ])
  expect(await readdir(dir)).toEqual(['review.json'])
})

it('rejects a different folder, host, film, cut or approval before asking for a destination', async () => {
  const v = film()
  const request = select(v)
  const choose = vi.fn(async () => join(dir, 'unwanted.json'))
  for (const changed of [{ folder: '/elsewhere' }, { home: { host: 'other', name: 'Other' } }, { id: 'different' }, { cuts: {} }]) {
    await expect(saveShotList({ ...v, ...changed }, request, choose)).rejects.toThrow()
  }
  v.scenes.station.approved = null
  await expect(saveShotList(v, request, choose)).rejects.toThrow()
  expect(choose).not.toHaveBeenCalled()
})

it('preserves existing files, cancellation and conflicting saves, and permits a new destination', async () => {
  const v = film()
  const save = (path?: string) => saveShotList(v, select(v), async () => path)
  const original = join(dir, 'original.json')
  const next = join(dir, 'next.json')
  await writeFile(original, 'keep')
  expect(await save()).toBeNull()
  await expect(save(join(dir, 'other.txt'))).rejects.toThrow()
  await expect(save(original)).rejects.toThrow()
  expect(await readFile(original, 'utf8')).toBe('keep')
  const results = await Promise.allSettled([save(next), save(next)])
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  expect(await readFile(next, 'utf8')).toBe(shotListJSON(v))
  expect((await readdir(dir)).sort()).toEqual(['next.json', 'original.json'])
})

it('uses the recorded rate or the legacy default and refuses inconsistent frame data', () => {
  const v = film()
  const c = v.cuts.working!
  c.fps = 24000 / 1001
  expect(JSON.parse(shotListJSON(v)!).shots[0].endSecondsExclusive).toBeCloseTo(1.001)
  delete c.fps
  expect(JSON.parse(shotListJSON(v)!).workingCut.fps).toBe(30)
  for (const change of [{ starts: [0, 24, 42] }, { frames: 65 }, { fps: NaN }, { key: '' }, { starts: undefined }]) {
    expect(shotListJSON({ ...v, cuts: { working: { ...c, ...change } } })).toBeNull()
  }
  c.items[0].hash = ''
  expect(shotListJSON(v)).toBeNull()
})

it('prints the captured shot occurrences with independent approval and current-scene evidence', async () => {
  const v = film()
  const path = join(dir, 'review.html')
  const request = select(v)
  await saveShotList(v, { ...request, format: 'html' }, async (name, format) => {
    expect(name).toMatch(/\.html$/)
    expect(format).toBe('html')
    v.scenes.station.approved = 'latest'
    v.cuts.working!.missing.push('late')
    v.cuts.working!.key = 'newer'
    return path
  })
  const html = await readFile(path, 'utf8')
  expect(html).not.toMatch(/private|not for export|films\/train|newer|late<\/bdi>/)
  const doc = parseSheet(html)
  expect(doc.querySelector('h1')?.textContent).toBe('Train / 夜')
  const header = doc.querySelector('header')!.textContent
  expect(header).toContain('Cut · shown')
  expect(header).toContain('3 shots · 66 frames · 24 fps')
  expect(header).toContain('1 approved · 1 not approved · 1 unknown')
  expect(header).toContain('Missing scenes · interlude')
  const rows = [...doc.querySelectorAll('tbody tr')]
  expect(rows.map(r => r.querySelector('bdi')?.textContent)).toEqual(['station', 'depart', 'station'])
  expect(rows.map(r => r.querySelector('code')?.textContent)).toEqual(['old', 'train', 'latest'])
  expect(rows.map(r => r.querySelector('td:last-child strong')?.textContent)).toEqual(['Approved', 'Unknown', 'Not approved'])
  expect(rows.map(r => r.querySelector('td:last-child small')?.textContent)).toEqual(['Differs from current', 'Current scene unknown', 'Matches current'])
  expect(rows[0].textContent).toContain('0–24')
  expect(rows[0].textContent).toContain('10–34')
  expect(rows[1].textContent).toContain('18–42')
  expect(rows[1].textContent).toContain('0.750–1.750 s')
  expect(rows[1].textContent).toContain('Crossfade · 6 frames')
  expect(rows[2].textContent).toContain('v3')
  expect(rows[2].textContent).toContain('42–66')
})

it('keeps all film text literal in a self-contained document with no active or external resources', async () => {
  const v = film()
  const path = join(dir, 'literal.html')
  const value = `</title><img src="https://example.invalid/" onerror='bad()'><script>bad()</script> & 夜`
  v.id = v.title = value
  const c = v.cuts.working!
  c.key = c.missing[0] = c.items[0].id = c.items[0].hash = value
  await saveShotList(v, { ...select(v), format: 'html' }, async () => path)
  const html = await readFile(path, 'utf8')
  expect(html).toContain('&lt;/title&gt;')
  expect(html).toContain("default-src 'none'")
  expect(html).toContain('@media print')
  const doc = parseSheet(html)
  expect(doc.querySelector('title')?.textContent).toBe('Working Cut · ' + value)
  expect([...doc.querySelectorAll('bdi, td code')].filter(el => el.textContent === value)).toHaveLength(6)
  expect(doc.querySelector('script, img, link, iframe, object, base, [src], [href], [onerror], [style]')).toBeNull()
  expect(doc.querySelector('style')?.textContent).not.toMatch(/url\s*\(|@import/i)
})

it('refuses unsupported formats, changed approvals, zero-length shots and unsafe destinations', async () => {
  const v = film()
  const request = { ...select(v), format: 'html' } as const
  const path = join(dir, 'existing.html')
  await writeFile(path, 'keep')
  await expect(saveShotList(v, request, async () => path)).rejects.toThrow()
  expect(await readFile(path, 'utf8')).toBe('keep')
  expect(await saveShotList(v, request, async () => undefined)).toBeNull()
  await expect(saveShotList(v, request, async () => join(dir, 'other.json'))).rejects.toThrow()
  const choose = vi.fn(async () => join(dir, 'new.html'))
  await expect(saveShotList(v, { ...request, format: 'pdf' as never }, choose)).rejects.toThrow()
  v.scenes.station.approved = 'latest'
  await expect(saveShotList(v, request, choose)).rejects.toThrow()
  const c = v.cuts.working!
  c.items = [{ ...c.items[0], in: 0, out: 0 }]
  c.frames = 0
  c.starts = [0]
  expect(shotListJSON(v)).toBeNull()
  await expect(saveShotList(v, request, choose)).rejects.toThrow()
  expect(choose).not.toHaveBeenCalled()
  expect(await readdir(dir)).toEqual(['existing.html'])
})

it('avoids dissolves where possible and identifies shots with no clear frame', () => {
  const v = film()
  expect(samples(shotList(v)!)).toEqual([
    { frame: 9, overlap: false }, { frame: 33, overlap: false }, { frame: 54, overlap: false }
  ])
  const c = v.cuts.working!
  c.items[1].out = 6
  c.starts![2] = 24
  c.frames = 48
  expect(samples(shotList(v)!)[1]).toEqual({ frame: 21, overlap: true })
})

async function localFilm() {
  const v = film()
  const cut = v.cuts.working!
  cut.key = 'ab1234567890'
  await mkdir(join(dir, 'cuts'))
  const file = join(dir, 'cuts', 'cut-' + cut.key + '.mp4')
  cut.file = file
  const local = { data: dir, tools: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }, current: () => v }
  const request = () => ({ ...select(v), format: 'frames' as const })
  return { v, file, cut, local, request }
}

it('refuses hosted, mismatched, missing, oversized and replaced previews without falling back', async () => {
  const { v, file, cut, local, request } = await localFilm()
  const dest = join(dir, 'out.html')
  const choose = vi.fn(async () => dest)
  const save = () => saveShotList(v, request(), choose, local)
  await expect(save()).rejects.toThrow()
  await writeFile(file, 'fixture')
  v.home = { host: 'elsewhere', name: 'Remote' }
  await expect(save()).rejects.toThrow()
  delete v.home
  cut.file = join(dir, 'older.mp4')
  await expect(save()).rejects.toThrow()
  cut.file = file
  const original = v.cuts.working
  v.cuts.working = { ...cut, frames: 49, starts: Array.from({ length: 49 }, (_, i) => i),
    items: Array.from({ length: 49 }, () => ({ ...cut.items[0], in: 0, out: 1 })) }
  await expect(save()).rejects.toThrow()
  v.cuts.working = original
  expect(choose).not.toHaveBeenCalled()
  await expect(saveShotList(v, request(), async () => undefined, local)).resolves.toBeNull()
  await expect(saveShotList(v, request(), async () => {
    await writeFile(file, 'different file')
    return dest
  }, local)).rejects.toThrow(/made again/)
  await expect(saveShotList(v, request(), async () => {
    v.scenes.station.approved = null
    return dest
  }, local)).rejects.toThrow(/made again/)
  expect(await readdir(dir)).toEqual(['cuts'])
})

const available = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

it.skipIf(!available('ffmpeg') || !available('ffprobe'))('saves the exact preview frames and refuses stale timing and overwrites', async () => {
  const { v, file, cut, local, request } = await localFilm()
  // The frame number is a binary barcode across eight vertical stripes.
  const raw = Buffer.alloc(320 * 180 * 3 * 66)
  for (let i = 0; i < 66; i++) for (let y = 0; y < 180; y++) for (let bit = 0; bit < 8; bit++) {
    const start = ((i * 180 + y) * 320 + bit * 40) * 3
    raw.fill(i & (1 << bit) ? 255 : 0, start, start + 120)
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '320x180', '-r', '24',
    '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], { input: raw })
  const dest = join(dir, 'review.html')
  const save = () => saveShotList(v, request(), async (name, format) => {
    expect(format).toBe('html')
    expect(name).toContain('Frames')
    return dest
  }, local)
  cut.fps = 30
  await expect(save()).rejects.toThrow(/Picture not available/)
  cut.fps = 24
  cut.frames = 65
  cut.items[2].out--
  await expect(save()).rejects.toThrow(/Picture not available/)
  cut.frames = 66
  cut.items[2].out++
  await save()
  const body = await readFile(dest, 'utf8')
  expect(body).not.toMatch(/private prompt|not for export|films\/train|\.mp4|<script|https?:/)
  expect(body).toContain('Frame 9 · 0.375 s')
  const images = [...body.matchAll(/src="data:image\/jpeg;base64,([^"]+)"/g)]
  expect(images.map(([, data]) => {
    const gray = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { input: Buffer.from(data, 'base64') })
    expect(gray.length).toBe(320 * 180)
    let n = 0
    for (let bit = 0; bit < 8; bit++) if (gray[90 * 320 + bit * 40 + 20] > 128) n |= 1 << bit
    return n
  })).toEqual([9, 33, 54])
  await writeFile(dest, 'newer')
  await expect(save()).rejects.toThrow(/New file name/)
  expect(await readFile(dest, 'utf8')).toBe('newer')
}, 30_000)
