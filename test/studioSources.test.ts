// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

// The Sources panel, drawn: a "Not in the Cut" chip places its stretch on its own source (desktop#1618's review).
let root: Root
let element: HTMLElement
let Sources: (p: Record<string, unknown>) => null
beforeEach(async () => {
  ;(window as unknown as { studio: unknown }).studio = { act: async () => ({ ok: [] }) }
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  const path = '../src/renderer/src/studio/Sources'
  Sources = ((await import(/* @vite-ignore */ path)) as { Sources: typeof Sources }).Sources
})
afterEach(() => {
  act(() => root.unmount())
  element.remove()
})

const source = (file: string, seconds: number, unused: [number, number][]) => ({ file, name: file, kind: 'video', seconds, uses: [], unused, transcript: false })
const view = {
  id: 'p1',
  files: 'http://127.0.0.1:1/p/p1/file?k=k',
  plan: { scenes: [{ id: 'open', file: 'short.mp4' }] },
  sources: [source('short.mp4', 10, [[2, 8]]), source('long.mp4', 120, [[60, 90]])]
}

async function draw() {
  act(() => root.render(createElement(Sources, { v: view, scene: 'open', to: undefined })))
  await settle()
}
const chip = (label: string) => [...element.querySelectorAll('button.chip')].find(b => b.textContent?.startsWith(label)) as HTMLButtonElement
const head = () => (element.querySelector('.src-bar .head') as HTMLElement).style.left
const range = () => (element.querySelector('.src-bar .rng') as HTMLElement | null)?.style

describe('a stretch not in the Cut, picked from its chip', () => {
  it('on a longer source than the one shown: switches to it and places the stretch by its own length', async () => {
    await draw()
    expect((element.querySelector('select') as HTMLSelectElement).value).toBe('short.mp4')
    act(() => chip('long.mp4').click())
    await settle()
    expect((element.querySelector('select') as HTMLSelectElement).value).toBe('long.mp4')
    // 60 s of 120, not held at the shown source's 10 s
    expect(head()).toBe('50.000%')
    expect(range()?.left).toBe('50.000%')
    expect(range()?.width).toBe('25.000%')
    expect((element.querySelector('video') as HTMLVideoElement).currentTime).toBe(60)
  })

  it('on the source already shown: placed at once', async () => {
    await draw()
    act(() => chip('short.mp4').click())
    await settle()
    expect(head()).toBe('20.000%')
    expect(range()?.width).toBe('60.000%')
  })

  // Both clicks land before React commits, so the long source's pick is still waiting when the
  // short one is clicked: the latest click wins, and the waiting pick is dropped rather than applied
  // the next time that source is shown (desktop#1622).
  it('two chips in one go: the latest click wins, and the earlier pick is not applied later', async () => {
    await draw()
    act(() => {
      chip('long.mp4').click()
      chip('short.mp4').click()
    })
    await settle()
    // the short stretch is placed at once, on the source already shown
    expect(head()).toBe('20.000%')
    expect(range()?.width).toBe('60.000%')
    // ...and the long source's pick went with the click that replaced it: showing that source later places nothing
    const select = element.querySelector('select') as HTMLSelectElement
    act(() => {
      select.value = 'long.mp4'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    expect((element.querySelector('select') as HTMLSelectElement).value).toBe('long.mp4')
    expect(range()).toBeUndefined()
    expect(head()).toBe('0.000%')
  })
})

describe('a note on a source with nothing picked', () => {
  it("is pinned where the player stands, even after a paused seek the panel didn't hear", async () => {
    const acts: Record<string, unknown>[] = []
    ;(window as unknown as { studio: unknown }).studio = { act: async (_id: string, a: Record<string, unknown>) => (acts.push(a), { ok: [] }) }
    await draw()
    // the person moved the player's own scrubber while paused: no timeupdate reached the panel
    ;(element.querySelector('video') as HTMLVideoElement).currentTime = 6.4
    const input = element.querySelector('.compose input') as HTMLInputElement
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      set.call(input, 'her glance back here')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => ([...element.querySelectorAll('.compose button')].find(b => b.textContent === 'Add') as HTMLButtonElement).click())
    await settle()
    const sent = acts.find(a => a.op === 'change')
    expect(sent?.seconds).toEqual([6.4, 6.4])
  })
})
