import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveShotList } from '../src/main/studio/saveShotList'
import { shotListJSON, type SaveShotList } from '../src/shared/shotList'
import type { StudioView } from '../src/shared/studio'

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
