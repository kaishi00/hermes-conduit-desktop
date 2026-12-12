// @vitest-environment happy-dom
/**
 * The Shelf place, drawn: each slot's state, the banner that confirms what an agent says was approved in its chat,
 * the filters, picking another version (whose review starts clean), and the turn-down it sends.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Need, ShelfItem, StudioView } from '../src/shared/studio'

let root: Root
let element: HTMLElement
type ShelfProps = { v: StudioView; focus: { seq: number; id: string } | null; onStage: (scene: string) => void }
let Shelf: (p: ShelfProps) => null
const SHELF = '../src/renderer/src/studio/Shelf'
const act$ = vi.fn(async (_id: string, _a: Record<string, unknown>) => ({}))

beforeEach(async () => {
  ;(window as unknown as { studio: unknown }).studio = { act: act$ }
  act$.mockClear()
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  Shelf = ((await import(/* @vite-ignore */ SHELF)) as { Shelf: typeof Shelf }).Shelf
})

afterEach(() => {
  act(() => root.unmount())
  element.remove()
})

const item = (o: Partial<ShelfItem> & Pick<ShelfItem, 'id' | 'slot' | 'version'>): ShelfItem => ({
  sha: o.id,
  title: o.slot,
  kind: 'png',
  note: '',
  by: 'Nahida',
  agent: 'a1',
  approved: false,
  created: o.version,
  file: `/films/opening/.conduit-studio/shelf/${o.id}.png`,
  bytes: 3,
  ...o
})

const view = (shelf: ShelfItem[]): StudioView =>
  ({
    id: 'p1',
    title: 'Opening',
    folder: '/films/opening',
    files: 'http://127.0.0.1:1/f/p1/',
    plan: { scenes: [{ id: 's3', file: '.conduit-studio/shelf/sky2.png' }] },
    cuts: { working: { items: [{ id: 's1' }, { id: 's2' }, { id: 's3' }], missing: [], at: 0 } },
    passes: [],
    notes: [],
    changes: [],
    shelf,
    agents: [{ id: 'a1', name: 'Nahida', kind: 'hermes', state: 'idle', live: true, why: '' }]
  }) as unknown as StudioView

const shelf = [
  item({ id: 'sky1', slot: 'Sky', version: 1, approved: true }),
  item({ id: 'sky2', slot: 'Sky', version: 2 }),
  item({ id: 'card', slot: 'Card', version: 1, saidApproved: true, created: 10 }),
  item({ id: 'old', slot: 'Old', version: 1, declined: true, created: 0 })
]
const draw = (v: StudioView) => act(() => root.render(createElement(Shelf, { v, focus: null, onStage: () => undefined })))
const button = (name: string, scope: ParentNode = element): HTMLButtonElement => {
  const b = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(x => x.textContent?.trim().startsWith(name))
  if (!b) throw new Error(`no ${name} button`)
  return b
}
const cards = () => [...element.querySelectorAll('.shelf-card')].map(c => [c.querySelector('b')?.textContent, c.querySelector('.chip')?.textContent])

describe('the Shelf, drawn', () => {
  it('shows each slot by the version that stands, and confirms what was said approved in chat', async () => {
    draw(view(shelf))
    expect(cards()).toEqual([
      ['Card', 'Approved in chat'],
      ['Sky', 'Approved'],
      ['Old', 'Turned down']
    ])
    expect(element.querySelector('.said-banner')?.textContent).toContain('Nahida says you approved 1 of these in chat.')
    await act(async () => button('Confirm all 1').click())
    expect(act$).toHaveBeenCalledWith('p1', { op: 'confirm-said' })
    // two said versions of one slot are one approval
    draw(view([...shelf, item({ id: 'card0', slot: 'Card', version: 0, saidApproved: true, created: 5 })]))
    expect(element.querySelector('.said-banner')?.textContent).toContain('Nahida says you approved 1 of these in chat.')
    draw(view(shelf))
    act(() => button('Approved', element.querySelector('.shelf-filter')!).click())
    expect(cards()).toEqual([['Sky', 'Approved']])
  })

  it('reviews another version clean, links the shots that use it, and sends a turn-down with its reason', async () => {
    draw(view(shelf))
    act(() => (element.querySelectorAll('.shelf-card')[1] as HTMLButtonElement).click())
    // the slot opens on its approved version; v2 is beside it in the strip
    expect(element.querySelector('.review-bar .title')?.textContent).toContain('v1')
    act(() => button('Ask for changes').click())
    act(() => {
      const ta = element.querySelector<HTMLTextAreaElement>('.review .ask textarea')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'Brighter')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => button('v2', element.querySelector('.versions')!).click())
    // a new version's review starts with no ask open and nothing written
    expect(element.querySelector('.review-bar .title')?.textContent).toContain('v2')
    expect(element.querySelector('.review .ask')).toBeNull()
    // v2 is the clip the plan's third scene uses
    expect(element.querySelector('.used')?.textContent).toContain('3')
    // the compare list never offers the version shown
    expect([...element.querySelectorAll('.review-bar select option')].map(o => o.textContent)).toEqual(['Compare with…', 'v1 · Approved'])
    act(() => button('Turn down').click())
    act(() => {
      const ta = element.querySelector<HTMLTextAreaElement>('.review .ask textarea')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'Too dark')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => button('Turn it down').click())
    expect(act$).toHaveBeenCalledWith('p1', { op: 'decline-asset', id: 'sky2', why: 'Too dark' })
  })

  it('asks for what an agent needs made elsewhere, with its prompt, and shows the person’s own as theirs', async () => {
    const need: Need = { id: 'W-1', slot: 'Lantern sky', prompt: 'A night sky full of paper lanterns', kind: 'video', seconds: 4, shape: '16:9', by: 'a1', created: 1 }
    draw({ ...view([item({ id: 'mine', slot: 'Storyboard', version: 1, approved: true, mine: true, by: 'Eric', agent: undefined })]), needs: [need, { ...need, id: 'W-0', slot: 'Old', filled: 'x' }] } as StudioView)
    const needs = [...element.querySelectorAll('.need')]
    expect(needs).toHaveLength(1)
    expect(needs[0].textContent).toContain('A night sky full of paper lanterns')
    expect(needs[0].textContent).toContain('A clip · 16:9 · 4 s · for Nahida')
    await act(async () => button('Not needed', needs[0] as HTMLElement).click())
    expect(act$).toHaveBeenCalledWith('p1', { op: 'drop-need', id: 'W-1' })
    await act(async () => button('Add the file…', needs[0] as HTMLElement).click())
    expect(act$).toHaveBeenCalledWith('p1', { op: 'add-own', need: 'W-1' })
    expect(cards()).toEqual([['Storyboard', 'Yours']])
    act(() => (element.querySelector('.shelf-card') as HTMLButtonElement).click())
    expect(element.querySelector('.review-bar .title')?.textContent).toContain('By you')
    // nobody to ask for changes on the person's own
    expect([...element.querySelectorAll('.review-actions button')].map(b => b.textContent)).not.toContain('Ask for changes')
    act(() => button('Use in the film…').click())
    const [as, shot] = [...element.querySelectorAll<HTMLSelectElement>('.use-it select')]
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(shot, '2')
      shot.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(as.value).toBe('take')
    await act(async () => button('Add to Your changes').click())
    expect(act$).toHaveBeenCalledWith('p1', { op: 'change', where: 'shelf', asset: 'mine', text: 'Use this as another take of shot 2' })
  })

  it('links the shots that use a version when the shelf is on Windows', () => {
    const win = shelf.map(e => ({ ...e, file: `C:\\films\\opening\\.conduit-studio\\shelf\\${e.id}.png` }))
    draw(view(win))
    act(() => (element.querySelectorAll('.shelf-card')[1] as HTMLButtonElement).click())
    act(() => button('v2', element.querySelector('.versions')!).click())
    expect(element.querySelector('.used')?.textContent).toContain('3')
  })
})
