// @vitest-environment happy-dom
import { act, createElement, createRef, type ComponentType, type RefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { askGuide, keepProgress, noteWorkOpened, readProgress, resetDiscoveryForTests } from '../src/renderer/src/state/discovery'
import { exampleWork, setExampleWork } from '../src/renderer/src/state/exampleWork'
import { doneTips, resetTipsForTests } from '../src/renderer/src/state/tips'
import { parseWork, type WorkSnapshot } from '../src/renderer/src/state/work'

type Props = Record<string, unknown> & { pane: RefObject<HTMLElement | null>; snapshot: WorkSnapshot | null }
let Guide: ComponentType<Props>
let settings: { policy?: string; unavailable?: string } | number
let asked: { method: string; path: string; body: unknown }[]

beforeAll(async () => {
  const http = async (method: string, path: string, body?: unknown) => {
    asked.push({ method, path, body })
    if (typeof settings === 'number') return { ok: false, error: 'No', code: settings }
    if (method === 'POST') settings = { ...settings, ...(body as object) }
    return { ok: true, result: settings }
  }
  Object.assign(window, { conduit: new Proxy({ platform: 'linux', httpOutcome: http } as Record<string, unknown>, { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }) })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 900 })
  Element.prototype.animate = (() => ({ cancel() {} })) as never
  const path = '../src/renderer/src/components/WorkstreamsGuide.tsx'
  Guide = ((await import(/* @vite-ignore */ path)) as { WorkstreamsGuide: ComponentType<Props> }).WorkstreamsGuide
})

const work = (ref: string, title: string) => ({ ref, kind: 'workstream', status: 'running', title, session_id: `s-${ref}`, checklist: [] })
const snapshot = (...items: Record<string, unknown>[]) => parseWork({ policy: 'lookups', work: items, counts: {}, resolved_count: 0, workstream_sessions: items.map(one => one.session_id) })
const pane = createRef<HTMLElement>() as { current: HTMLElement | null }
const calls = { draft: vi.fn(), chat: vi.fn(), plugin: vi.fn() }
let root: Root
let props: Props

const draw = (change: Partial<Props> = {}) => {
  props = { ...props, ...change }
  act(() => root.render(createElement(Guide, props)))
}
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const text = () => pane.current!.querySelector('.discovery')?.textContent ?? ''
const press = (name: string) => act(async () => [...pane.current!.querySelectorAll('button')].find(button => button.textContent === name)!.click())

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  resetTipsForTests()
  resetDiscoveryForTests()
  setExampleWork(null)
  settings = { policy: 'lookups' }
  asked = []
  Object.values(calls).forEach(call => call.mockReset())
  const chat = document.createElement('main')
  chat.innerHTML = '<div class="composer-wrap"><div class="composer"><textarea></textarea></div></div><div class="search"><input></div><div id="at"></div>'
  document.body.append(chat)
  pane.current = chat
  root = createRoot(chat.querySelector('#at')!)
  props = { pane, host: 'h', bot: { profile: 'herta', title: 'Herta', face: null }, place: 'botChat', snapshot: snapshot(), atRest: true, running: false, drafting: false, workBeside: false, onDraft: calls.draft, onOpenBotChat: calls.chat, onOpenPlugin: calls.plugin }
})
afterEach(() => {
  act(() => root.unmount())
  pane.current?.remove()
  vi.useRealTimers()
})

describe('the Workstreams guide in a chat', () => {
  it('offers itself in a chat at rest, and only once', async () => {
    draw()
    expect(text()).toBe('')
    await wait(1600)
    expect(text()).toContain('Ask for the next thing while the first one runs')
    expect(exampleWork()).toEqual({ bot: 'herta', open: null })
    await press('Not now')
    expect(text()).toContain('Discover Workstreams')
    expect(exampleWork()).toBe(null)
    expect(doneTips().has('workstreams')).toBe(true)
    await wait(8000)
    expect(text()).toBe('')
  })

  it('stays away from a busy chat, a bot that has worked, and a host that hasn’t answered or can’t', async () => {
    for (const change of [{ atRest: false }, { snapshot: snapshot(work('W1', 'Notes')) }, { snapshot: null }]) {
      draw({ atRest: true, snapshot: snapshot(), ...change })
      await wait(3000)
      expect(text()).toBe('')
    }
    settings = 404
    draw({ atRest: true, snapshot: snapshot() })
    await wait(3000)
    expect(text()).toBe('')
  })

  it('goes at the first typed character, keeping its room, and leaves other fields alone', async () => {
    draw()
    await wait(1600)
    act(() => void pane.current!.querySelector('input')!.dispatchEvent(new Event('input', { bubbles: true })))
    const room = pane.current!.querySelector('.discovery')!
    expect(room.classList.contains('away')).toBe(false)
    act(() => void pane.current!.querySelector('textarea')!.dispatchEvent(new Event('input', { bubbles: true })))
    expect(room.classList.contains('away')).toBe(true)
    expect(room.getAttribute('aria-hidden')).toBe('true')
    expect(exampleWork()).toBe(null)
    expect(document.querySelector('.story-carry')).toBe(null)
    draw({ running: true, atRest: false })
    expect(text()).toBe('')
  })

  it('puts an example in the box only when it’s picked, and never over a draft', async () => {
    draw()
    act(() => askGuide('workstreams'))
    await wait(50)
    await press('Try it')
    expect(calls.draft).not.toHaveBeenCalled()
    await press('Compare home internet plans for my address.')
    expect(calls.draft).toHaveBeenCalledExactlyOnceWith('Compare home internet plans for my address.')
    draw({ drafting: true })
    await press('Plan a weekend at a lake for under $300.')
    expect(calls.draft).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Your draft is still in the message box')
    expect(asked.every(one => one.method === 'GET')).toBe(true)
  })

  it('goes from the first job to the second, back into one, and is done', async () => {
    draw({ snapshot: snapshot(work('W1', 'Old notes')) })
    act(() => askGuide('workstreams'))
    await wait(50)
    await press('Try it')
    draw({ running: true })
    draw({ snapshot: snapshot(work('W1', 'Old notes'), work('W2', 'Internet plans')) })
    expect(text()).toBe('')
    draw({ running: false })
    expect(text()).toContain('Internet plans keeps going')
    draw({ snapshot: snapshot(work('W1', 'Old notes'), work('W2', 'Internet plans'), work('W3', 'Wedding toast')) })
    expect(text()).toContain('Open Wedding toast to change it')
    act(() => noteWorkOpened('h', 'herta', { ref: 'W3' }))
    draw({ workBeside: true })
    expect(text()).toBe('')
    draw({ workBeside: false })
    expect(text()).toContain('One chat, two threads')
    ;[...pane.current!.querySelectorAll('button')].find(b => b.textContent === 'Done')!.focus()
    await press('Done')
    expect(readProgress()).toBe(null)
    // Its button went with it: the keyboard is in the message box.
    await wait(50)
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
  })

  it('turns work on only by its switch, says when that failed, and then goes on', async () => {
    settings = { policy: 'off' }
    draw({ snapshot: snapshot() })
    act(() => askGuide('workstreams'))
    await wait(50)
    await press('Set It Up')
    expect(text()).toContain('Coordinate Work')
    expect(asked.some(one => one.method === 'POST')).toBe(false)
    settings = 500
    await act(async () => pane.current!.querySelector<HTMLInputElement>('.discovery input')!.click())
    expect(text()).toContain('Couldn’t save that change')
    settings = { policy: 'off' }
    await act(async () => pane.current!.querySelector<HTMLInputElement>('.discovery input')!.click())
    expect(asked.at(-1)).toMatchObject({ method: 'POST', body: { policy: 'lookups' } })
    expect(text()).toContain('Start one thing that takes a while')
  })

  it('leads to the plugin’s own page and takes up where it was', async () => {
    settings = 404
    draw({ snapshot: null })
    act(() => askGuide('workstreams'))
    await wait(50)
    await press('Set It Up')
    await press('Open Conduit Plugin')
    expect(calls.plugin).toHaveBeenCalledTimes(1)
    settings = { policy: 'lookups' }
    act(() => root.unmount())
    root = createRoot(pane.current!.querySelector('#at')!)
    draw()
    await wait(50)
    expect(text()).toContain('Start one thing that takes a while')
  })

  it('leads from a session to the bot’s chat, and shows where the names are there', async () => {
    draw({ place: 'session' })
    await wait(1600)
    expect(exampleWork()).toBe(null)
    await press('Open Herta’s Chat')
    expect(calls.chat).toHaveBeenCalledTimes(1)
    act(() => root.unmount())
    root = createRoot(pane.current!.querySelector('#at')!)
    draw({ place: 'botChat' })
    expect(text()).toContain('Each one gets a name here')
  })

  it('doesn’t come up in another bot’s chat, or for a try from days ago', async () => {
    keepProgress({ step: 'setup', host: 'h', bot: 'furina', known: [], active: true, at: Date.now() })
    draw({ atRest: false })
    expect(text()).toBe('')
    keepProgress({ step: 'setup', host: 'h', bot: 'herta', known: [], active: true, at: Date.now() - 3 * 86_400_000 })
    act(() => root.unmount())
    root = createRoot(pane.current!.querySelector('#at')!)
    draw({ atRest: false })
    expect(text()).toBe('')
  })
})
