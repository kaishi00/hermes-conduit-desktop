// @vitest-environment happy-dom
/**
 * The Studio window's leftovers from #1639's reviews (desktop#1640): the Activity
 * section says when it has nothing to show, and a second Copy press starts the
 * "Copied" window again instead of letting the first press's clock end it.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudioView } from '../src/shared/studio'
import { settle } from './hookHarness'

let root: Root
let element: HTMLElement
type SideProps = { v: StudioView; to?: string; onTo: () => void; onJump: () => void; onAgents: () => void }
type CopyProps = { code: string }
type ActivityProps = { log: { t: number; m: string }[]; onClose: () => void }
let Side: (p: SideProps) => null
let CopyBlock: (p: CopyProps) => null
let ActivitySheet: (p: ActivityProps) => null

const SIDE = '../src/renderer/src/studio/Side'
const STUDIO = '../src/renderer/src/studio/Studio'

beforeEach(async () => {
  ;(window as unknown as { studio: unknown }).studio = {}
  localStorage.clear()
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  Side = ((await import(/* @vite-ignore */ SIDE)) as { Side: typeof Side }).Side
  CopyBlock = ((await import(/* @vite-ignore */ STUDIO)) as { CopyBlock: typeof CopyBlock }).CopyBlock
  ActivitySheet = ((await import(/* @vite-ignore */ STUDIO)) as { ActivitySheet: typeof ActivitySheet }).ActivitySheet
})

afterEach(() => {
  act(() => root.unmount())
  element.remove()
  vi.useRealTimers()
})

/** A production with nothing yet: no changes, no agents, no notes, no shelf, the log it is given. */
const view = (log: { t: number; m: string }[]): StudioView =>
  ({
    id: 'p1',
    title: 'Opening',
    folder: '/films/opening',
    sceneUrl: '',
    page: '',
    stageScene: null,
    scenes: {},
    plan: { scenes: [] },
    cuts: {},
    passes: [],
    notes: [],
    changes: [],
    shelf: [],
    sources: [],
    board: [],
    idea: '',
    agents: [],
    log,
    queue: [],
    rendering: null,
    files: '',
    problem: null
  }) as unknown as StudioView

const noop = () => {}
const drawSide = (v: StudioView) => act(() => root.render(createElement(Side, { v, to: undefined, onTo: noop, onJump: noop, onAgents: noop })))

describe('the Studio window, drawn', () => {
  it('keeps Activity out of the side panel: it opens from More, and says when it has nothing yet', () => {
    drawSide(view([{ t: Date.now(), m: 'Approved the Cut' }]))
    expect(element.textContent).not.toContain('Approved the Cut')
    act(() => root.render(createElement(ActivitySheet, { log: [], onClose: noop })))
    expect(element.textContent).toContain('No activity yet.')
  })

  it('lists every Activity line, newest first, under its day', () => {
    const now = Date.now()
    act(() => root.render(createElement(ActivitySheet, { log: [{ t: now, m: 'Approved the Cut' }, { t: now - 1000, m: 'B-1 sent: 1 change' }], onClose: noop })))
    expect([...element.querySelectorAll('.log li span')].map(x => x.textContent)).toEqual(['Approved the Cut', 'B-1 sent: 1 change'])
    expect(element.querySelectorAll('.log .day')).toHaveLength(1)
  })

  it('keeps an agent’s unfinished steps in the Room between its calls, and lists each note as a thread, by its last line', () => {
    localStorage.setItem('conduit.studio.sideTab', 'room')
    const now = Date.now()
    const v = {
      ...view([]),
      agents: [
        {
          id: 'a1',
          name: 'Ana',
          kind: 'mcp',
          // more than 8 s since its last call: idle, but mid-step
          state: 'idle',
          live: true,
          why: '',
          status: 'Rendering shot 7',
          since: now - 40_000,
          steps: [
            { text: 'Read the notes', state: 'done' },
            { text: 'Render shot 7', state: 'now', progress: 0.4 },
            { text: 'Check the join', state: 'next' }
          ]
        }
      ],
      notes: [{ id: 'N-1', where: 'film', text: 'Warmer overall', created: now - 30_000, status: 'done', to: 'a1', reply: 'Warmed the grade', closed: now - 10_000, thread: [{ by: 'a1', text: 'Warmed the grade', t: now - 10_000, done: true }] }],
      rendering: { id: 's07', progress: 0.5 },
      shelf: [{ id: 'e1', slot: 'Glow', title: 'Glow', kind: 'txt', file: 'glow.txt', version: 1, by: 'Ana', created: now - 20_000, approved: false }]
    } as unknown as StudioView
    drawSide(v)
    const steps = [...element.querySelectorAll('.steps li')].map(li => [li.className, li.textContent])
    expect(steps).toEqual([
      ['done', 'Read the notes'],
      ['now', 'Render shot 7'],
      ['next', 'Check the join']
    ])
    expect(element.querySelector('.steps [role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40')
    expect(element.textContent).toContain('2 of 3')
    const said = [...element.querySelectorAll('.feed .said .text')].map(x => x.textContent)
    expect(said).toEqual(['Warmer overall', 'Warmed the grade'])
    // a thread sits where its last line was said: the answer came after the shelf item, so the thread is below it
    expect(element.querySelector('.feed')!.textContent!.indexOf('Glow')).toBeLessThan(element.querySelector('.feed')!.textContent!.indexOf('Warmer overall'))
    expect([...element.querySelectorAll('.thread .st.done')].map(x => x.textContent)).toEqual(['done', 'closed it'])
    expect(element.querySelector('.thread .answer textarea')?.getAttribute('placeholder')).toBe('Answer to open it again')
    localStorage.removeItem('conduit.studio.sideTab')
  })

  it('starts the Copied window again on a second press, not on the first press’s clock', async () => {
    vi.useFakeTimers()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true })
    act(() => root.render(createElement(CopyBlock, { code: 'x' })))
    const button = () => element.querySelector('button')!

    await act(async () => button().click())
    await settle()
    expect(button().textContent).toBe('Copied')

    // a second press 1 s in: without a restart, the first press's 1.5 s would end the label at 1.5 s
    act(() => vi.advanceTimersByTime(1000))
    await act(async () => button().click())
    await settle()
    act(() => vi.advanceTimersByTime(1000))
    expect(button().textContent).toBe('Copied')

    // 1.6 s after the second press the window has run out
    act(() => vi.advanceTimersByTime(600))
    expect(button().textContent).toBe('Copy')
  })
})
