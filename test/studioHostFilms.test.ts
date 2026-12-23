import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STUDIO_HOST_FILE_PATH, STUDIO_HOST_UPLOAD_PATH } from '../src/main/connection'
import type { HermesLink } from '../src/main/studio/hermes'
import { HOST_COMPUTER, HostFilms, hostFolder, hostView, posterKey, relOfHost, rooted, type HostFilm } from '../src/main/studio/hostFilms'
import { studioFileUrl } from '../src/shared/studio'

const BASE = '/api/plugins/conduit_push'
const FILM = 'a1b2c3d4e5'

function record(updated = 100, extra: Record<string, unknown> = {}) {
  return {
    id: FILM,
    title: 'Duel',
    updated,
    computer: HOST_COMPUTER,
    view: {
      id: FILM,
      title: 'Duel',
      cuts: { working: { file: 'cuts/working-3f.mp4', items: [{ id: 's1', hash: 'h1' }], frames: 48, fps: 24 } },
      scenes: { s1: { approved: 'h1', renders: [{ hash: 'h1', file: 'renders/s1-h1.mp4', frames: 48, fps: 24 }] } },
      notes: [{ id: 'n1', text: 'cuts/not-a-file in words', frame: 'frames/n1.png' }],
      changes: [{ id: 'c1', status: 'draft' }],
      passes: [],
      shelf: [{ id: 'e1', file: 'shelf/e1-v1.png', kind: 'png' }],
      agents: [{ id: 'a1', name: 'Nahida', kind: 'hermes', state: 'working', status: 'drawing', chat: 'sess1', profile: 'nahida' }],
      problem: null
    },
    inbox: [] as { id: string; state: string; why?: string }[],
    ...extra
  }
}

class FakeHost implements HermesLink {
  calls: { method: string; path: string; body?: unknown }[] = []
  files = new Map<string, string>()
  fileCalls = 0
  films: Record<string, unknown>[] = [
    { id: FILM, title: 'Duel', computer: HOST_COMPUTER, updated: 100, waiting: 0 },
    { id: 'f6e5d4c3b2', title: 'On the PC', computer: 'asuka-1', updated: 90, waiting: 0 }
  ]
  film = record()
  /** What the engine does to an act once it has it. */
  settle: (entry: { id: string; state: string; why?: string }) => void = e => {
    e.state = 'applied'
    // a file sent up lands on the shelf under the shelf's own id
    if (e.id.startsWith('u')) this.film.view.shelf.push({ id: `own-${e.id}`, file: `shelf/own-${e.id}.png`, kind: 'png' })
  }
  isOpen() {
    return true
  }
  async http<T>(method: string, path: string, body?: unknown): Promise<T> {
    this.calls.push({ method, path, body })
    if (method === 'GET' && path === `${BASE}/studio/films`) return { films: this.films } as T
    if (method === 'GET' && path === `${BASE}/studio/films/${FILM}`) {
      // the engine applies what waits the next time it's asked
      for (const e of this.film.inbox) if (e.state === 'waiting') this.settle(e)
      return { film: this.film } as T
    }
    if (method === 'POST' && path === `${BASE}/studio/films/${FILM}/act`) {
      const entry = { id: `e${this.calls.length}`, state: 'waiting' }
      this.film.inbox.push(entry)
      return { entry } as T
    }
    throw Object.assign(new Error('no'), { code: 404 })
  }
  async rpc<T>(): Promise<T> {
    return {} as T
  }
  ranges: (string | undefined)[] = []
  async studioFile(path: string, _signal?: AbortSignal, _timeoutMs?: number, range?: string): Promise<Response> {
    this.fileCalls++
    this.ranges.push(range)
    const f = new URL(path, 'http://x').searchParams.get('f') ?? ''
    const body = this.files.get(f)
    if (body === undefined) throw Object.assign(new Error('No such Studio file'), { code: 404 })
    await new Promise(r => setTimeout(r, 20))
    const m = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null
    if (m) return new Response(body.slice(Number(m[1]), Number(m[2]) + 1), { status: 206, headers: { 'content-range': `bytes ${m[1]}-${m[2]}/${body.length}` } })
    return new Response(body)
  }
  async upload(path: string, bytes: Uint8Array): Promise<unknown> {
    this.calls.push({ method: 'UPLOAD', path, body: bytes.byteLength })
    const entry = { id: `u${this.calls.length}`, state: 'waiting' }
    this.film.inbox.push(entry)
    return { entry }
  }
}

// A single read can be held while another view or a dashboard refresh finishes.
class DelayedHost extends FakeHost {
  next: Promise<unknown> | null = null

  delay() {
    let release!: (result: unknown) => void
    this.next = new Promise(resolve => { release = resolve })
    return release
  }

  override async http<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (method === 'GET' && this.next) {
      const pending = this.next
      this.next = null
      return pending as Promise<T>
    }
    return super.http<T>(method, path, body)
  }
}

function hostFilms(link = new FakeHost(), serves = (_h: string) => true, dashboard = () => 'https://hermes.local') {
  const changed: string[] = []
  let lists = 0
  const cache = mkdtempSync(join(tmpdir(), 'host-films-'))
  const films = new HostFilms({
    hosts: () => [dashboard()],
    link: () => link,
    serves,
    hostName: () => 'Hermes host',
    cacheDir: () => cache,
    changed: id => changed.push(id),
    listChanged: () => lists++
  })
  return { films, link, changed, lists: () => lists, cache }
}

describe('a film whose home is the Hermes host', () => {
  it('names its files under a folder of its own, so the window plays them through Studio’s server', () => {
    const folder = hostFolder(FILM)
    const v = rooted(record().view, folder) as { cuts: { working: { file: string } }; notes: { text: string; frame: string }[]; shelf: { file: string }[] }
    expect(v.cuts.working.file).toBe(`/hermes-host/${FILM}/.conduit-studio/cuts/working-3f.mp4`)
    expect(v.shelf[0].file).toBe(`/hermes-host/${FILM}/.conduit-studio/shelf/e1-v1.png`)
    expect(v.notes[0].frame).toBe(`/hermes-host/${FILM}/.conduit-studio/frames/n1.png`)
    // words are words, whatever they look like; a way out is never a file
    expect(v.notes[0].text).toBe('cuts/not-a-file in words')
    expect(rooted({ file: 'cuts/../state.json' }, folder)).toEqual({ file: 'cuts/../state.json' })
    expect(rooted({ file: 'state.json' }, folder)).toEqual({ file: 'state.json' })
    expect(relOfHost(FILM, `/hermes-host/${FILM}/.conduit-studio/cuts/working-3f.mp4`)).toBe('cuts/working-3f.mp4')
    expect(relOfHost(FILM, `/hermes-host/${FILM}/.conduit-studio/state.json`)).toBeNull()
  })

  it('is drawn as Studio draws a film, with nothing of a computer’s own', () => {
    const f: HostFilm = { id: FILM, title: 'Duel', host: 'https://hermes.local', updated: 100, waiting: 0 }
    const v = hostView(f, record(), 'http://127.0.0.1:9/h/a1b2c3d4e5/file?k=key', 'Hermes host')!
    expect(v.home).toEqual({ host: 'https://hermes.local', name: 'Hermes host' })
    expect([v.sceneUrl, v.page, v.log, v.commands]).toEqual(['', '', [], []])
    expect(studioFileUrl(v, v.cuts.working?.file)).toBe('http://127.0.0.1:9/h/a1b2c3d4e5/file/cuts/working-3f.mp4?k=key')
    expect(posterKey(v)).toBe('posters/renders/s1-h1.mp4.jpg')
    expect(hostView(f, { title: 'Duel' }, '', 'Hermes host')).toBeNull()
  })

  it('lists the host’s own films only, from hosts that run the engine, and says when one changed', async () => {
    const { films, link, changed, lists } = hostFilms()
    await films.refresh()
    expect(films.list().map(f => f.id)).toEqual([FILM])
    expect(lists()).toBe(1)
    const card = await films.card(FILM, 'http://127.0.0.1:9/h/x/file?k=k')
    expect(card).toMatchObject({ id: FILM, home: { name: 'Hermes host' }, glance: { shots: 1, approved: 1, seconds: 2, drafts: 1 }, working: [{ name: 'Nahida', doing: 'drawing' }] })
    link.films[0].updated = 101
    await films.refresh()
    expect(changed).toEqual([FILM])
    // a host whose plugin doesn't run the engine is never asked
    const none = hostFilms(new FakeHost(), () => false)
    await none.films.refresh()
    expect(none.films.list()).toEqual([])
    expect(none.link.calls).toEqual([])
  })

  it.each([99, 100])('keeps the current view when a delayed read returns update %i', async updated => {
    const link = new DelayedHost()
    const { films } = hostFilms(link)
    await films.refresh()
    const release = link.delay()
    const late = films.view(FILM, '')
    expect((await films.view(FILM, ''))?.title).toBe('Duel')
    release({ film: record(updated, { title: 'Earlier' }) })
    expect((await late)?.title).toBe('Duel')
    expect((await films.view(FILM, ''))?.title).toBe('Duel')
  })

  it('keeps the last good view during a partial refresh and retries the newer listing', async () => {
    const link = new DelayedHost()
    const { films } = hostFilms(link)
    await films.refresh()
    await films.view(FILM, '')
    link.films[0].updated = 101
    await films.refresh()
    for (const film of [
      undefined,
      record(101, { view: {} }),
      record(100, { title: 'Behind' }),
      record(101, { id: 'another' }),
      record(101, { view: { id: 'another', title: 'Another film' } }),
      record(101, { computer: 'elsewhere' })
    ]) {
      link.next = Promise.resolve({ film })
      expect((await films.view(FILM, ''))?.title).toBe('Duel')
      expect(link.next).toBeNull()
    }
    link.film = record(101, { title: 'Latest' })
    expect((await films.view(FILM, ''))?.title).toBe('Latest')
  })

  it('does not reuse a cached or in-flight record after the same film ID changes dashboard', async () => {
    let host = 'https://first.invalid'
    const link = new DelayedHost()
    const { films, changed } = hostFilms(link, () => true, () => host)
    await films.refresh()
    await films.view(FILM, '')
    link.films[0].updated = 101
    await films.refresh()
    const release = link.delay()
    const oldCard = films.card(FILM, '')
    host = 'https://second.invalid'
    link.films[0].updated = 100
    link.film = record(100, { title: 'Second' })
    await films.refresh()
    expect(await films.view(FILM, '')).toMatchObject({ title: 'Second', home: { host } })
    release({ film: record(101, { title: 'First' }) })
    expect(await oldCard).toBeNull()
    expect((await films.view(FILM, ''))?.title).toBe('Second')
    expect(changed).toEqual([FILM, FILM])
  })

  it('ignores a read after removal and re-listing at the same dashboard and time', async () => {
    const link = new DelayedHost()
    const { films } = hostFilms(link)
    await films.refresh()
    const release = link.delay()
    const late = films.view(FILM, '')
    const rows = link.films
    link.films = []
    await films.refresh()
    link.films = rows
    await films.refresh()
    release({ film: record(100, { title: 'Removed' }) })
    expect(await late).toBeNull()
    expect((await films.view(FILM, ''))?.title).toBe('Duel')
  })

  it('keeps Home on a missing list but honors a confirmed empty list', async () => {
    const link = new DelayedHost()
    const { films } = hostFilms(link)
    await films.refresh()
    link.next = Promise.resolve({})
    await films.refresh()
    expect(films.has(FILM)).toBe(true)
    link.films = []
    await films.refresh()
    expect(films.has(FILM)).toBe(false)
  })

  it('cannot repopulate Home from a listing completed after stop', async () => {
    const link = new DelayedHost()
    const { films, lists } = hostFilms(link)
    const release = link.delay()
    const pending = films.refresh()
    films.stop()
    release({ films: link.films })
    await pending
    expect(films.list()).toEqual([])
    expect(lists()).toBe(0)
  })

  it('accepts a genuinely newer late read across a poll, then ignores a stale listing', async () => {
    const link = new DelayedHost()
    const { films, changed } = hostFilms(link)
    await films.refresh()
    const release = link.delay()
    const late = films.view(FILM, '')
    link.films[0].updated = 101
    await films.refresh()
    link.film = record(101)
    await films.view(FILM, '')
    release({ film: record(102, { title: 'Newer' }) })
    expect((await late)?.title).toBe('Newer')
    link.films[0].updated = 99
    await films.refresh()
    expect(films.list()[0].updated).toBe(101)
    expect((await films.view(FILM, ''))?.title).toBe('Newer')
    expect(changed).toEqual([FILM])
  })

  it('honors the exact refusal without rolling the view back or retrying the action', async () => {
    const link = new DelayedHost()
    const { films, changed } = hostFilms(link)
    await films.refresh()
    link.film = record(101, { title: 'Current' })
    await films.view(FILM, '')
    const action = films.act(FILM, { op: 'answer', note: 'test', text: 'fixture' })
    const id = link.film.inbox[0].id
    link.next = Promise.resolve({ film: record(100, { inbox: [{ id, state: 'refused', why: 'Not applied' }] }) })
    await expect(action).rejects.toThrow('Not applied')
    expect((await films.view(FILM, ''))?.title).toBe('Current')
    expect(changed).toEqual([])
    expect(link.calls.filter(c => c.method === 'POST')).toHaveLength(1)
  })

  it('does not poll an old action on the replacement dashboard', async () => {
    let host = 'https://first.invalid'
    const link = new FakeHost()
    const { films } = hostFilms(link, () => true, () => host)
    await films.refresh()
    const action = films.act(FILM, { op: 'answer', note: 'test', text: 'fixture' })
    host = 'https://second.invalid'
    // Even a matching inbox ID on the other dashboard is not this action.
    link.film = record(100, { title: 'Second', inbox: [{ id: link.film.inbox[0].id, state: 'applied' }] })
    await films.refresh()
    expect(await action).toEqual({ waiting: true })
    expect(link.calls.filter(c => c.method === 'GET' && c.path.endsWith('/' + FILM))).toEqual([])
    expect((await films.view(FILM, ''))?.title).toBe('Second')
  })

  it('requests another read of a shown film on the next poll after a timeout, then stops retrying', async () => {
    const link = new DelayedHost()
    const { films, changed, lists } = hostFilms(link)
    await films.refresh()
    films.show(FILM)
    link.next = Promise.reject(new Error('timeout'))
    expect(await films.view(FILM, '')).toBeNull()
    await films.refresh()
    expect(changed).toEqual([FILM])
    expect((await films.view(FILM, ''))?.title).toBe('Duel')
    await films.refresh()
    expect(changed).toEqual([FILM])
    expect(lists()).toBe(1)
    expect(link.calls.every(c => c.method === 'GET')).toBe(true)
  })

  it('sends what the phone does to the film’s inbox and waits for the engine, so a refusal shows where it was made', async () => {
    const { films, link, changed } = hostFilms()
    await films.refresh()
    expect(await films.act(FILM, { op: 'change', where: 'cut', cut: 'working', frame: 3, text: 'warmer' })).toBeNull()
    const posted = link.calls.find(c => c.method === 'POST')!
    expect(posted.body).toEqual({ act: { op: 'change', where: 'cut', cut: 'working', frame: 3, text: 'warmer' } })
    expect(changed).toContain(FILM)
    link.settle = e => Object.assign(e, { state: 'refused', why: 'That’s no longer in the film.' })
    await expect(films.act(FILM, { op: 'answer', note: 'n9', text: 'yes' })).rejects.toThrow('That’s no longer in the film.')
    // what the window asks as it draws is nothing to do; what needs a computer says so
    expect(await films.act(FILM, { op: 'showing', file: null })).toBeNull()
    expect(await films.act(FILM, { op: 'claude-check' })).toMatchObject({ ok: false })
    await expect(films.act(FILM, { op: 'export-cut', cut: 'working' })).rejects.toThrow(/Hermes host/)
    expect(link.calls.filter(c => c.method === 'POST')).toHaveLength(2)
  })

  it('sends the person’s own files as the phone does, and names what landed by the shelf’s own ids', async () => {
    const { films, link } = hostFilms()
    await films.refresh()
    await films.view(FILM, 'http://127.0.0.1:9/h/x/file?k=k')
    const dir = mkdtempSync(join(tmpdir(), 'own-'))
    writeFileSync(join(dir, 'sky.png'), 'png!')
    const r = (await films.act(FILM, { op: 'add-own', paths: [join(dir, 'sky.png')], need: 'n1' })) as { added: string[] }
    const up = link.calls.find(c => c.method === 'UPLOAD')!
    expect(r.added).toEqual([`own-u${link.calls.indexOf(up) + 1}`])
    expect(up.path).toBe(`${BASE}/studio/films/${FILM}/upload?name=sky.png&need=n1`)
    expect(STUDIO_HOST_UPLOAD_PATH.test(up.path)).toBe(true)
    // a pasted picture too; one the engine hasn't taken yet says it's on its way, never "added 0"
    const pasted = (await films.act(FILM, { op: 'add-own-bytes', name: 'shot.png', bytes: new Uint8Array([1, 2, 3]) })) as { added: string[]; waiting?: boolean }
    expect(pasted.added).toHaveLength(1)
    expect(pasted.added[0]).toMatch(/^own-u\d+$/)
    expect(pasted.waiting).toBeUndefined()
  })

  it('says a file the engine hasn’t taken yet is on its way, and one the shelf had is taken', async () => {
    const link = new FakeHost()
    let clock = 0
    const { films } = hostFilms(link)
    ;(films as unknown as { deps: { now: () => number } }).deps.now = () => (clock += 20_000)
    await films.refresh()
    await films.view(FILM, 'http://127.0.0.1:9/h/x/file?k=k')
    link.settle = () => {}
    const slow = (await films.act(FILM, { op: 'add-own-bytes', name: 'a.png', bytes: new Uint8Array([1]) })) as { added: string[]; waiting?: boolean; landed: number }
    expect(slow).toEqual({ added: [], landed: 0, waiting: true })
    // the same bytes again: the engine takes them, the shelf gains nothing
    link.settle = e => (e.state = 'applied')
    ;(films as unknown as { deps: { now: () => number } }).deps.now = Date.now
    const same = (await films.act(FILM, { op: 'add-own-bytes', name: 'a.png', bytes: new Uint8Array([1]) })) as { added: string[]; landed: number }
    expect(same).toEqual({ added: [], landed: 1 })
  })

  it('leaves out a film whose id could name a folder outside its cache', async () => {
    const link = new FakeHost()
    link.films.push({ id: '../../evil-film', title: 'Out', computer: HOST_COMPUTER, updated: 1, waiting: 0 }, { id: 'a/b/c/d/e/f', title: 'Deep', computer: HOST_COMPUTER, updated: 1, waiting: 0 })
    const { films } = hostFilms(link)
    await films.refresh()
    expect(films.list().map(f => f.id)).toEqual([FILM])
  })

  it('fetches a file once, keeps it, and has none the host lacks', async () => {
    const { films, link, cache } = hostFilms()
    link.files.set('cuts/working-3f.mp4', 'cut!')
    await films.refresh()
    const [a, b] = await Promise.all([films.file(FILM, 'cuts/working-3f.mp4'), films.file(FILM, 'cuts/working-3f.mp4')])
    expect(a).toBe(b)
    expect(a!.startsWith(cache)).toBe(true)
    expect(readFileSync(a!, 'utf8')).toBe('cut!')
    expect(await films.file(FILM, 'cuts/working-3f.mp4')).toBe(a)
    expect(link.fileCalls).toBe(1)
    expect(await films.file(FILM, 'renders/none.mp4')).toBeNull()
    expect(await films.file(FILM, 'state.json')).toBeNull()
    expect(await films.file('f6e5d4c3b2', 'cuts/working-3f.mp4')).toBeNull()
    // a film that leaves the host takes its files with it
    link.films = []
    await films.refresh()
    expect(existsSync(a!)).toBe(false)
  })

  it('streams a video or a sound from the host as the player asks for it, never copying it down (Eric 2026-12-16)', async () => {
    const { films, link, cache } = hostFilms()
    link.files.set('shelf/take.mp4', '0123456789')
    link.files.set('shelf/e1-v1.png', 'png!')
    await films.refresh()
    const stop = new AbortController()
    const part = await films.stream(FILM, 'shelf/take.mp4', 'bytes=2-5', stop.signal)
    expect(part && 'response' in part).toBe(true)
    const response = (part as { response: Response }).response
    expect(response.status).toBe(206)
    expect(await response.text()).toBe('2345')
    expect(link.ranges).toEqual(['bytes=2-5'])
    // the whole of it when the player asks for no range; nothing kept here
    const whole = (await films.stream(FILM, 'shelf/take.mp4', '', stop.signal)) as { response: Response }
    expect(await whole.response.text()).toBe('0123456789')
    expect(link.ranges).toEqual(['bytes=2-5', undefined])
    // every sound the viewer streams streams here too
    link.files.set('shelf/voice.opus', 'opus')
    expect(await films.stream(FILM, 'shelf/voice.opus', 'bytes=0-1', stop.signal)).toHaveProperty('response')
    // a picture still comes down once and is kept; a film or a path the engine doesn't serve has no stream
    expect(await films.stream(FILM, 'shelf/e1-v1.png', '', stop.signal)).toBeNull()
    expect(await films.stream(FILM, 'state.json', '', stop.signal)).toBeNull()
    expect(await films.stream('f6e5d4c3b2', 'shelf/take.mp4', '', stop.signal)).toBeNull()
    // a copy already kept here plays from here
    const kept = await films.file(FILM, 'shelf/take.mp4')
    expect(kept!.startsWith(cache)).toBe(true)
    expect(await films.stream(FILM, 'shelf/take.mp4', 'bytes=0-1', stop.signal)).toEqual({ file: kept })
  })

  it('reaches only Studio’s own film files on a dashboard', () => {
    expect(STUDIO_HOST_FILE_PATH.test(`${BASE}/studio/films/${FILM}/file?f=cuts%2Fa.mp4`)).toBe(true)
    expect(STUDIO_HOST_FILE_PATH.test(`${BASE}/studio/films/${FILM}/preview?f=posters%2Fa.jpg`)).toBe(true)
    for (const near of [`${BASE}/studio/films/${FILM}/files?f=a`, `${BASE}/studio/films/../file?f=a`, `/api/status?${BASE}/studio/films/${FILM}/file?f=a`]) expect(STUDIO_HOST_FILE_PATH.test(near)).toBe(false)
  })
})
