// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TranscriptState } from '../src/renderer/src/state/transcript'

// Right-click on one of the chat's own notes: Copy and Remove (hermes-conduit issue 3696).
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = { platform: 'linux', onEvent: () => () => {} }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const state: TranscriptState = {
  items: [
    { kind: 'user', key: 'row-1', text: 'Hi' },
    { kind: 'output', key: 'note-1', command: '/help', text: 'See [docs](https://example.com) for more.', format: 'markdown' }
  ],
  running: false
} as TranscriptState

async function draw(onRemoveNote?: (key: string) => void) {
  const path = '../src/renderer/src/components/Transcript.tsx'
  const { Transcript } = await import(/* @vite-ignore */ path)
  act(() => root.render(createElement(Transcript, { state, loading: false, error: null, onRemoveNote })))
}
const rightClick = (target: Element) => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
  act(() => void target.dispatchEvent(event))
  return event
}
const menuLabels = () => [...document.querySelectorAll('.selection-menu [role="menuitem"]')].map(b => b.textContent)

it('offers Copy and Remove on a note, and Remove names that note', async () => {
  const removed = vi.fn()
  await draw(removed)
  const note = host.querySelector('.command-output[data-key="note-1"]')!
  const event = rightClick(note.querySelector('.command-name')!)
  expect(event.defaultPrevented).toBe(true)
  expect(menuLabels()).toEqual(['Copy', 'Remove'])
  const remove = [...document.querySelectorAll<HTMLButtonElement>('.selection-menu [role="menuitem"]')].find(b => b.textContent === 'Remove')!
  act(() => remove.click())
  expect(removed).toHaveBeenCalledWith('note-1')
})

it('leaves a link inside a note its own menu', async () => {
  await draw(vi.fn())
  const event = rightClick(host.querySelector('.command-output a[href]')!)
  expect(event.defaultPrevented).toBe(false)
  expect(menuLabels()).toEqual([])
})

it('offers nothing where notes can\'t be removed', async () => {
  await draw()
  const event = rightClick(host.querySelector('.command-output .command-name')!)
  expect(event.defaultPrevented).toBe(false)
  expect(menuLabels()).toEqual([])
})
