// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

// The Studio tab beside a bot's chat, drawn (desktop#1608's review: what it counts as not sent yet).
let root: Root
let element: HTMLElement
let Panel: (p: Record<string, unknown>) => null
const sent: unknown[] = []
beforeEach(async () => {
  sent.length = 0
  ;(window as unknown as { conduit: unknown }).conduit = {
    studioBesideNote: async (...a: unknown[]) => {
      sent.push(a)
      throw new Error('FFmpeg wasn’t found')
    },
    openStudio: () => {}
  }
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  const path = '../src/renderer/src/components/StudioPanel'
  Panel = ((await import(/* @vite-ignore */ path)) as { StudioPanel: typeof Panel }).StudioPanel
})
afterEach(() => {
  act(() => root.unmount())
  element.remove()
})

const view = (changes: { kind: string; status: string }[], id = 'p1', working: unknown = null) => ({
  id,
  title: 'Opening',
  files: 'http://127.0.0.1:1/p/p1/file?k=k',
  cuts: { working },
  changes: changes.map((c, n) => ({ id: `C-${n + 1}`, text: 'x', ...c })),
  notes: [],
  agents: [],
  log: [],
  problem: null
})

async function draw(v: ReturnType<typeof view>) {
  act(() => root.render(createElement(Panel, { view: v, host: 'h', profile: 'nahida', onClose: () => {} })))
  await settle()
}

describe('Studio beside a bot’s chat, drawn', () => {
  it('counts only drafts not sent yet, never pins, parked looks or what went', async () => {
    await draw(view([{ kind: 'change', status: 'sent' }, { kind: 'keep', status: 'kept' }, { kind: 'look', status: 'parked' }]))
    expect(element.textContent).not.toContain('not sent yet')
    await draw(view([{ kind: 'change', status: 'sent' }, { kind: 'change', status: 'draft' }]))
    expect(element.textContent).toContain('1 of your changes not sent yet')
  })

  it('leaves no half-typed note behind when another bot’s production comes up', async () => {
    const cut = { file: '/films/a/.conduit-studio/cuts/working.mp4', items: [] }
    await draw(view([], 'p1', cut))
    const box = element.querySelector('textarea')!
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      set.call(box, 'Warmer light here')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(element.querySelector('textarea')!.value).toBe('Warmer light here')
    await draw(view([], 'p2', cut))
    expect(element.querySelector('textarea')!.value).toBe('')
  })
})
