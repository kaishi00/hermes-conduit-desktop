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
let Side: (p: SideProps) => null
let CopyBlock: (p: CopyProps) => null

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

/** A folded section's head, by the name it shows. */
const foldHead = (name: string): HTMLButtonElement => {
  const head = [...element.querySelectorAll<HTMLButtonElement>('button.fold-head')].find(b => b.textContent?.includes(name))
  if (!head) throw new Error(`no ${name} section head`)
  return head
}

describe('the Studio window, drawn', () => {
  it('says Activity has nothing yet when it is unfolded empty, as Sent and Shelf do', () => {
    drawSide(view([]))
    act(() => foldHead('Activity').click())
    expect(element.textContent).toContain('No activity yet.')
  })

  it('lists Activity’s lines instead of the empty line once there are some', () => {
    drawSide(view([{ t: Date.now(), m: 'Approved the Cut' }]))
    expect(element.textContent).toContain('Approved the Cut')
    expect(element.textContent).not.toContain('No activity yet.')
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
