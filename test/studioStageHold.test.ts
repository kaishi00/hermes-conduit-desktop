// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import type { StudioView } from '../src/shared/studio'

const path = '../src/renderer/src/studio/Stage'
const { Stage } = await import(/* @vite-ignore */ path)
const view = (scene = 'intro', version = 1) => ({
  id: 'film', folder: '/film', files: 'about:blank',
  stageScene: scene, scenes: { [scene]: { version } }, plan: { scenes: [], rate: 24 }, cuts: {}
}) as unknown as StudioView
type Request = { studioCmd: string; id?: number; t?: number }
let root: Root
let div: HTMLDivElement
let holds: ((result: unknown) => void)[]
let changes: ((result: unknown) => void)[]
let requests: Request[]
const draw = (v: StudioView) => act(() => root.render(createElement(Stage, { v, focus: null, onHere: () => {} })))
const frame = () => div.querySelector('iframe')!.contentWindow!
const message = (data: object) => act(() => { window.dispatchEvent(new MessageEvent('message', { source: frame(), data })) })
const click = (name: string) => act(() => [...div.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)!.click())
const image = () => div.querySelector('img.held')?.getAttribute('src')
async function finish(index: number, name: string) {
  holds[index]!({ ok: { frame: '/film/.conduit-studio/frames/' + name + '.png', version: 1 } })
  await settle()
}
const objects = (request: Request, sel: string) => message({
  studio: 'objects', id: request.id, t: request.t, list: [{ sel, box: [2, 4, 20, 30], moves: [] }]
})

beforeEach(() => {
  div = document.createElement('div')
  root = createRoot(div)
  holds = []
  changes = []
  requests = []
  vi.stubGlobal('studio', {
    act: async (_id: string, a: { op: string }) => a.op === 'hold'
      ? new Promise(resolve => { holds.push(resolve) })
      : a.op === 'change' ? new Promise(resolve => { changes.push(resolve) }) : { ok: true }
  })
  draw(view())
  Object.defineProperty(div.querySelector('iframe')!, 'contentWindow', {
    value: { postMessage(request: Request) { if (request.studioCmd === 'objects') requests.push(request) } }
  })
  message({ studio: 'ready', dur: 5, w: 320, h: 200 })
})
afterEach(() => {
  act(() => root.unmount())
  div.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the newer still when captures finish in reverse order', async () => {
  click('Hold frame')
  click('Next frame')
  await finish(1, 'second')
  expect(image()).toContain('second.png')
  await finish(0, 'first')
  expect(image()).toContain('second.png')
  expect(requests).toHaveLength(1)
})

it('accepts one matching set of objects for a hold, even at the same time', async () => {
  click('Hold frame')
  await finish(0, 'first')
  click('Hold frame')
  await finish(1, 'second')
  const latest = requests[1]!
  objects(requests[0]!, 'old')
  objects({ ...latest, id: undefined }, 'untagged')
  objects({ ...latest, t: 2 }, 'wrong time')
  expect(div.querySelector('.obj')).toBeNull()
  objects(latest, 'current')
  const object = div.querySelector('.obj')!
  expect(object.textContent).toBe('current')
  act(() => { object.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })) })
  objects(latest, 'duplicate')
  expect(div.querySelector('.obj.sel')?.textContent).toBe('current')
  click('Next frame')
  expect(div.querySelector('.obj')).toBeNull()
  expect(div.querySelector('.what')?.textContent).not.toContain('current')
})

it('ignores a capture that outlived Follow and a new hold', async () => {
  click('Hold frame')
  click('Follow')
  click('Hold frame')
  await finish(0, 'previous')
  expect(image()).toBeUndefined()
  await finish(1, 'current')
  expect(image()).toContain('current.png')
})

it('does not show a late picture from a different scene at the same version', async () => {
  click('Hold frame')
  draw(view('outro'))
  await finish(0, 'intro')
  expect(image()).toBeUndefined()
  expect(requests).toHaveLength(0)
})

function edit(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('keeps the held picture on a new render but ignores pending targets from the old page', async () => {
  click('Hold frame')
  await finish(0, 'held')
  draw(view('intro', 2))
  objects(requests[0]!, 'late')
  expect(div.querySelector('.obj')).toBeNull()
  expect(image()).toContain('held.png')
  act(() => div.querySelector<HTMLButtonElement>('button.newer')!.click())
  expect(image()).toBeUndefined()
})

it('invalidates the old frame while scrubbing and captures once on key release', async () => {
  click('Hold frame')
  await finish(0, 'first')
  const slider = div.querySelector<HTMLInputElement>('.scrub')!
  edit(slider, '200')
  edit(slider, '400')
  expect(image()).toBeUndefined()
  expect(holds).toHaveLength(1)
  act(() => { slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true })) })
  await finish(1, 'next')
  expect(requests[1]?.t).toBe(2)
  expect(image()).toContain('next.png')
})

it('blocks changes without a picture, allows retry and clears a submitted draft', async () => {
  click('Hold frame')
  const input = div.querySelector<HTMLInputElement>('.compose input')!
  edit(input, 'Raise title')
  holds[0]!({ error: 'missing' })
  await settle()
  expect(div.querySelector('.what')?.textContent).toBe('Picture unavailable')
  click('Add')
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  expect(changes).toHaveLength(0)
  click('Hold frame')
  await finish(1, 'retry')
  click('Add')
  changes[0]!({ ok: true })
  await settle()
  expect(input.value).toBe('')
})

it('a late Add cannot clear a newer picture’s target or draft or ask for new targets', async () => {
  click('Hold frame')
  await finish(0, 'first')
  const input = div.querySelector<HTMLInputElement>('.compose input')!
  edit(input, 'Raise title')
  click('Add')
  click('Next frame')
  await finish(1, 'next')
  objects(requests[1]!, 'title')
  act(() => { div.querySelector('.obj')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })) })
  edit(input, 'Lower title')
  changes[0]!({ ok: true })
  await settle()
  expect(input.value).toBe('Lower title')
  expect(div.querySelector('.obj.sel')?.textContent).toBe('title')
  expect(requests).toHaveLength(2)
})
