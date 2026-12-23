// @vitest-environment happy-dom
/**
 * The Plan tab, drawn: Start here shows where the film stands (filled in by Studio) above the page, a page edits as
 * Markdown and saves against the text it started from, a save refused because the page changed keeps the words, and
 * an earlier version can come back.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StudioView } from '../src/shared/studio'

let root: Root
let el: HTMLElement
let acts: { op: string; [k: string]: unknown }[]
type Reply = { ok?: unknown; error?: string }
let answer: (a: { op: string }) => Reply | Promise<Reply>
const PLAN = '../src/renderer/src/studio/Plan'
const { Plan } = (await import(/* @vite-ignore */ PLAN)) as {
  Plan: (p: { v: StudioView; to?: string; focus?: { seq: number; beat: string } | null; onFocused?: () => void; onScene: (s: string) => void }) => null
}

beforeEach(() => {
  acts = []
  answer = () => ({ ok: true })
  ;(window as unknown as { studio: unknown }).studio = {
    act: async (_id: string, a: { op: string }) => (acts.push(a), answer(a))
  }
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
})

const view = (o: Partial<StudioView> = {}): StudioView =>
  ({
    id: 'p1',
    title: 'Anime',
    folder: '/films/anime',
    scenes: {},
    plan: { scenes: [] },
    cuts: {},
    passes: [],
    notes: [],
    changes: [],
    shelf: [],
    needs: [],
    board: [],
    idea: '',
    agents: [{ id: 'hermes-nahida', name: 'Nahida', kind: 'hermes', state: 'idle', live: true, why: '' }],
    pages: [{ name: 'Start here', text: '# Beyond the Afterglow\n\nCuts land on the beat.', edited: 1, by: 'Nahida', versions: [{ at: 20, by: 'Nahida' }, { at: 10, by: 'you' }] }],
    facts: ['The Working Cut has 57 shots.'],
    queue: [],
    rendering: null,
    ...o
  }) as unknown as StudioView

const flush = () => act(async () => await new Promise(r => setTimeout(r, 0)))
const button = (text: string) => [...el.querySelectorAll('button')].find(b => b.textContent === text)!
const draw = (v: StudioView) => act(() => root.render(createElement(Plan, { v, to: 'hermes-nahida', onScene: () => {} })))

describe('the Plan tab', () => {
  it('opens on Start here with where the film stands above the page', () => {
    draw(view())
    expect(el.querySelector('.pg-facts')?.textContent).toContain('The Working Cut has 57 shots.')
    expect(el.querySelector('.pg-facts')?.textContent).toContain('filled in by Studio')
    expect(el.querySelector('.pg-text h1')?.textContent).toBe('Beyond the Afterglow')
    // the starters not written yet say so in the list
    expect(button('Scriptnot written')).toBeTruthy()
  })

  it('saves an edit against the text it started from, and keeps the words when the page changed meanwhile', async () => {
    draw(view())
    act(() => button('Edit').click())
    const box = el.querySelector('textarea')!
    expect(box.value).toBe('# Beyond the Afterglow\n\nCuts land on the beat.')
    answer = a => (a.op === 'page-save' ? { error: 'This page changed while you were editing it.' } : { ok: true })
    act(() => button('Save').click())
    await flush()
    expect(acts.at(-1)).toMatchObject({ op: 'page-save', name: 'Start here', base: '# Beyond the Afterglow\n\nCuts land on the beat.' })
    expect(el.querySelector('.pg-error')?.textContent).toContain('Your words are still here')
    expect(el.querySelector('textarea')).not.toBeNull()
  })

  it('shows an earlier version and brings it back', async () => {
    draw(view())
    answer = a => (a.op === 'page-version' ? { ok: '# Old' } : { ok: true })
    act(() => button('Versions').click())
    const older = [...el.querySelectorAll('.pg-versions button')][1] as HTMLButtonElement
    act(() => older.click())
    await flush()
    expect(el.querySelector('.pg-text h1')?.textContent).toBe('Old')
    act(() => button('Bring this version back').click())
    await flush()
    expect(acts.at(-1)).toEqual({ op: 'page-restore', name: 'Start here', at: 10 })
  })

  it('asks the agent to write a page that isn’t written yet, as a note on the whole film', async () => {
    draw(view())
    act(() => button('Scriptnot written').click())
    expect(el.querySelector('.pg-empty')?.textContent).toContain('lyrics with their times')
    act(() => button('Ask Nahida to write it').click())
    await flush()
    expect(acts.at(-1)).toMatchObject({ op: 'change', where: 'film', now: true, to: 'hermes-nahida' })
    expect(String(acts.at(-1)!.text)).toContain('Script page of the Plan')
  })

  it('makes a new page by its name, refusing one that can’t be a file name', () => {
    draw(view())
    act(() => button('+ New page').click())
    const input = el.querySelector('.pl-new input') as HTMLInputElement
    const type = (value: string) =>
      act(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        set.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    type('a/b')
    expect(el.querySelector('.pl-error')).not.toBeNull()
    type('Song timing')
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(el.querySelector('.pg-head h1')?.textContent).toBe('Song timing')
  })
  it('opens the shot a followed beat note is on once, and says so, so the next visit opens on Start here', () => {
    let done = 0
    const v = view({ board: [{ id: 'open', title: 'Open' }] } as Partial<StudioView>)
    act(() => root.render(createElement(Plan, { v, focus: { seq: 1, beat: 'open' }, onFocused: () => done++, onScene: () => {} })))
    expect(done).toBe(1)
    expect(el.querySelector('.pg-facts')).toBeNull()
    expect(button('Previous shot')).toBeTruthy()
    // a beat that's gone lands on the shot list
    act(() => root.render(createElement(Plan, { v, focus: { seq: 2, beat: 'gone' }, onFocused: () => done++, onScene: () => {} })))
    expect(done).toBe(2)
    expect(el.querySelector('.sl-head')).not.toBeNull()
    // Studio clears the focus when told; a later visit (a fresh Plan) opens where it always does
    act(() => root.unmount())
    root = createRoot(el)
    act(() => root.render(createElement(Plan, { v, focus: null, onFocused: () => done++, onScene: () => {} })))
    expect(done).toBe(2)
    expect(el.querySelector('.pg-facts')).not.toBeNull()
  })
})

describe('saving the Working Cut shot list', () => {
  const film = (key: string) => view({
    cuts: { working: {
      key, file: '/films/anime/working.mp4', frames: 24, fps: 24, at: 0, starts: [0], missing: [],
      items: [{ id: 'platform', version: 2, hash: 'take2', in: 12, out: 36, xfadeIn: 0 }]
    } }
  })
  const show = (v: StudioView) => {
    draw(v)
    act(() => button('Shot list1').click())
  }
  const save = () => el.querySelector<HTMLButtonElement>('.sl-head button')!

  it('requests only the displayed cut, reports the selected file and never edits the film', async () => {
    show(film('selected'))
    expect(save()?.textContent).toContain('Working Cut')
    expect(save().textContent).toContain('JSON')
    answer = () => ({ ok: { saved: 'notes.json' } })
    act(() => save().click())
    await flush()
    expect(acts).toHaveLength(1)
    expect(acts[0]).toMatchObject({ op: 'save-shot-list', folder: '/films/anime', host: null })
    expect(JSON.parse(String(acts[0].expected))).toMatchObject({ workingCut: { key: 'selected' }, shots: [{ sceneId: 'platform', renderVersion: 2 }] })
    expect(el.textContent).toContain('Saved notes.json')
  })

  it('offers frames only by explicit local selection and resets the choice on a new Cut', async () => {
    show(film('selected'))
    const format = () => el.querySelector<HTMLSelectElement>('.sl-head select')!
    expect(format().value).toBe('json')
    act(() => {
      format().value = 'frames'
      format().dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(acts).toHaveLength(0)
    expect(save().textContent).toContain('HTML + Frames')
    answer = () => ({ ok: { saved: 'frames.html' } })
    act(() => save().click())
    await flush()
    expect(acts[0]).toMatchObject({ op: 'save-shot-list', format: 'frames', host: null })
    draw(film('other'))
    expect(format().value).toBe('json')
    draw({ ...film('other'), home: { host: 'host', name: 'Hosted' } })
    expect(format().querySelector('option[value=frames]')).toBeNull()
  })

  it('defaults to JSON and saves HTML only after choosing it for this Cut', async () => {
    show(film('selected'))
    const format = () => el.querySelector<HTMLSelectElement>('.sl-head select[aria-label="Format"]')!
    expect(format().value).toBe('json')
    act(() => {
      format().value = 'html'
      format().dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(acts).toHaveLength(0)
    expect(save().textContent).toContain('HTML')
    answer = () => ({ ok: { saved: 'sheet.html' } })
    act(() => save().click())
    expect(format().disabled).toBe(true)
    await flush()
    expect(acts).toHaveLength(1)
    expect(acts[0]).toMatchObject({ op: 'save-shot-list', format: 'html', folder: '/films/anime', host: null })
    expect(JSON.parse(String(acts[0].expected)).workingCut.key).toBe('selected')
    expect(el.textContent).toContain('Saved sheet.html')
    draw(film('other'))
    expect(format().value).toBe('json')
    expect(el.textContent).not.toContain('sheet.html')
  })

  it('keeps a late picker response out of another Cut and allows retry after cancellation or error', async () => {
    show(film('first'))
    let finish!: (result: Reply) => void
    answer = () => new Promise<Reply>(resolve => { finish = resolve })
    act(() => save().click())
    expect(save().disabled).toBe(true)
    draw(film('next'))
    await act(async () => finish({ ok: { saved: 'previous.json' } }))
    expect(el.textContent).not.toContain('previous.json')
    expect(save().disabled).toBe(false)
    answer = () => ({ error: 'Try a new file name' })
    act(() => save().click())
    await flush()
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Try a new file name')
    answer = () => ({ ok: null })
    act(() => save().click())
    await flush()
    expect(el.textContent).not.toContain('Try a new file name')
    expect(save().disabled).toBe(false)
  })
})

describe('the shot list', () => {
  const board = [
    { id: 'platform', title: 'Platform, dusk', what: 'She reaches the stairs as the doors start to close.', camera: 'Low, tracking left', seconds: 1.6 },
    { id: 'carriage', title: 'Inside the carriage', what: 'Empty seats, the city sliding past.', camera: 'Wide, slow push in', seconds: 2.4 }
  ]
  const needs = [
    { id: 'W-1', slot: 'Carriage still', prompt: 'Empty train carriage at dusk', kind: 'image', by: 'hermes-nahida', created: 1, beat: 'carriage', tool: 'Midjourney', earlier: [{ prompt: 'An empty train', by: 'hermes-nahida', at: 5 }] },
    { id: 'W-2', slot: 'Station sound', prompt: 'Station announcement, muffled', kind: 'audio', by: 'hermes-nahida', created: 2 }
  ]

  it('lists each shot with its camera, length, prompts and where it stands', () => {
    draw(view({ board, needs } as unknown as Partial<StudioView>))
    act(() => button('Shot list2').click())
    const rows = [...el.querySelectorAll('.sl-table tbody tr')].map(r => [...r.querySelectorAll('td')].map(td => td.textContent))
    expect(rows[0]).toEqual(['', '', 'Platform, duskShe reaches the stairs as the doors start to close.', 'Low, tracking left', '1.6 s', '', 'Planned'])
    expect(rows[1].slice(3)).toEqual(['Wide, slow push in', '2.4 s', 'Still', 'Waiting on you'])
    // the queue counts what waits on the person
    expect(el.querySelector('.pl-count.due')?.textContent).toBe('2')
  })

  it('opens a shot with its prompt to copy, rewrite or drop a file on, and sends a rewrite with its earlier ones kept', async () => {
    draw(view({ board, needs } as unknown as Partial<StudioView>))
    act(() => button('Shot list2').click())
    act(() => (el.querySelectorAll('.sl-table tbody tr')[1] as HTMLElement).click())
    expect(el.querySelector('.shot-detail h2')?.textContent).toBe('Inside the carriage')
    expect(el.querySelector('.sd-facts')?.textContent).toContain('Wide, slow push in')
    expect(el.querySelector('.need .need-prompt')?.textContent).toBe('Empty train carriage at dusk')
    act(() => button('Earlier prompts (1)').click())
    expect(el.querySelector('.need-old')?.textContent).toContain('An empty train')
    act(() => button('Edit').click())
    const box = el.querySelector('textarea.need-edit') as HTMLTextAreaElement
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'Empty carriage, 35mm grain')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => button('Save the prompt').click())
    await flush()
    expect(acts.at(-1)).toEqual({ op: 'need-edit', id: 'W-1', prompt: 'Empty carriage, 35mm grain' })
    expect(el.querySelector('textarea.need-edit')).toBeNull()
    // a note on the shot goes to the agent as a change on that beat
    act(() => button('Previous shot').click())
    expect(el.querySelector('.shot-detail h2')?.textContent).toBe('Platform, dusk')
    act(() => button('Ask Nahida for prompts').click())
    await flush()
    expect(acts.at(-1)).toMatchObject({ op: 'change', where: 'board', beat: 'platform', now: true, to: 'hermes-nahida' })
  })

  it('gathers the prompts waiting on the person by shot (a shot only planned by its name), those tied to none last', () => {
    draw(view({ board, needs } as unknown as Partial<StudioView>))
    act(() => button('For you to generate2').click())
    expect([...el.querySelectorAll('.fy-cap b')].map(b => b.textContent)).toEqual(['Inside the carriage', 'Not tied to a shot'])
    act(() => button('Open the shot').click())
    expect(el.querySelector('.shot-detail h2')?.textContent).toBe('Inside the carriage')
  })

  it('names a shot in the film by its shots there, as the shot list numbers it', () => {
    const scenes = { p: { hash: 'h1', renders: [], version: 1 }, c: { hash: 'h2', renders: [], version: 1 } }
    const items = [
      { id: 'p', hash: 'h1', in: 0, out: 24, version: 1 },
      { id: 'c', hash: 'h2', in: 0, out: 24, version: 1 },
      { id: 'c', hash: 'h2', in: 24, out: 48, version: 1 }
    ]
    const inFilm = board.map(b => ({ ...b, scene: b.id === 'platform' ? 'p' : 'c' }))
    draw(view({ board: inFilm, needs, scenes, cuts: { working: { items, fps: 24, starts: [0, 24, 48], frames: 72 } } } as unknown as Partial<StudioView>))
    act(() => [...el.querySelectorAll('button')].find(b => b.textContent?.startsWith('For you to generate'))!.click())
    expect([...el.querySelectorAll('.fy-cap b')].map(b => b.textContent)).toEqual(['Shot 2–3 · Inside the carriage', 'Not tied to a shot'])
  })

  it('shows what the person gave a shot beside the prompt it answers, when the shot is opened', () => {
    const given = [{ ...needs[0], filled: 'A-c1', earlier: undefined }]
    const shelf = [{ id: 'A-c1', sha: 'c1', slot: 'Carriage still', version: 1, kind: 'png', file: '/films/anime/.conduit-studio/shelf/c1.png', title: 'Carriage still', by: 'You', mine: true, approved: true, created: 3 }]
    draw(view({ board, needs: given, shelf, files: 'studio-file://p1' } as unknown as Partial<StudioView>))
    act(() => button('Shot list2').click())
    act(() => (el.querySelectorAll('.sl-table tbody tr')[1] as HTMLElement).click())
    const box = el.querySelector('.sd-given')!
    expect(box.querySelector('img')?.getAttribute('src')).toContain('c1.png')
    expect(box.textContent).toContain('Carriage still: you gave it')
  })

  it('without beats, lists the film’s own shots, one row each', () => {
    const items = [
      { id: 'a', hash: 'h1', in: 0, out: 48, version: 1 },
      { id: 'b', hash: 'h2', in: 0, out: 24, version: 2 }
    ]
    draw(view({ cuts: { working: { items, fps: 24, starts: [0, 48], frames: 72 } }, scenes: { a: { approved: 'h1', hash: 'h1', renders: [], version: 1 }, b: { hash: 'h2', renders: [], version: 2 } } } as unknown as Partial<StudioView>))
    act(() => button('Shot list2').click())
    const rows = [...el.querySelectorAll('.sl-table tbody tr')].map(r => [...r.querySelectorAll('td')].map(td => td.textContent))
    expect(rows.map(r => [r[0], r[2], r[4], r[6]])).toEqual([
      ['1', 'Shot 1', '2 s', 'Approved'],
      ['2', 'Shot 2', '1 s', 'Made']
    ])
  })

  it('numbers rows by the film’s shots, as the Stage and the Cut do, so a shot only planned never repeats a number', () => {
    const items = [
      { id: 'a', hash: 'h1', in: 0, out: 24, version: 1 },
      { id: 'a', hash: 'h1', in: 24, out: 48, version: 1 },
      { id: 'b', hash: 'h2', in: 0, out: 24, version: 1 }
    ]
    const beats = [
      { id: 'b1', title: 'Platform', scene: 'a' },
      { id: 'b2', title: 'Lantern sky' }
    ]
    draw(view({ board: beats, cuts: { working: { items, fps: 24, starts: [0, 24, 48], frames: 72 } }, scenes: { a: { hash: 'h1', renders: [], version: 1 }, b: { hash: 'h2', renders: [], version: 1 } } } as unknown as Partial<StudioView>))
    act(() => [...el.querySelectorAll('button')].find(b => b.textContent?.startsWith('Shot list'))!.click())
    const rows = [...el.querySelectorAll('.sl-table tbody tr')].map(r => [...r.querySelectorAll('td')].map(td => td.textContent))
    expect(rows.map(r => [r[0], r[2]?.split(/(?=[A-Z])/)[0]])).toEqual([
      ['1–2', 'Platform'],
      ['3', 'Shot 3'],
      ['', 'Lantern sky']
    ])
  })
})
