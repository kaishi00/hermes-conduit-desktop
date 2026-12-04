// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

// ⌘Enter while a recording runs (desktop issue 1173): the voice message's alone, never also an open suggestion's.
const stop = vi.fn(async () => null)
vi.mock('../src/renderer/src/state/useRecorder', () => ({
  useRecorder: () => ({
    recording: true,
    elapsed: 0,
    onLevel: () => () => undefined,
    error: null,
    start: async () => undefined,
    stop,
    cancel: () => undefined,
    clearError: () => undefined
  })
}))

let roots: Root[] = []
beforeEach(() => {
  localStorage.clear()
  stop.mockClear()
  ;(window as unknown as { conduit: unknown }).conduit = { platform: 'linux' }
})
afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots = []
  document.body.innerHTML = ''
  delete (window as unknown as { conduit?: unknown }).conduit
})

async function draw(parent: HTMLElement = document.body) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
  const host = document.createElement('div')
  parent.append(host)
  const root = createRoot(host)
  roots.push(root)
  act(() =>
    root.render(
      createElement(Composer as never, {
        placeholder: 'Message',
        running: false,
        disabled: false,
        onSend: () => undefined,
        onStop: () => undefined,
        focusKey: 'chat-1',
        canAttach: true,
        voice: {},
        commands: [{ name: 'search', aliases: [], description: 'Search' }]
      } as never)
    )
  )
  await settle()
  return host
}

async function type(host: HTMLElement, value: string) {
  const area = host.querySelector('textarea')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    setter.call(area, value)
    area.setSelectionRange(value.length, value.length)
    area.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}

const ctrlEnter = () => new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })

describe('⌘Enter while recording', () => {
  it('sends the voice message without also taking the open suggestion', async () => {
    const host = await draw()
    await type(host, '/sea')
    act(() => {
      host.querySelector('textarea')!.dispatchEvent(ctrlEnter())
    })
    await settle()
    expect(host.querySelector('textarea')!.value).toBe('/sea')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it("isn't taken from another section while this composer's is kept away", async () => {
    const away = document.createElement('div')
    away.setAttribute('inert', '')
    document.body.append(away)
    await draw(away)
    act(() => {
      window.dispatchEvent(ctrlEnter())
    })
    await settle()
    expect(stop).not.toHaveBeenCalled()
  })
})
