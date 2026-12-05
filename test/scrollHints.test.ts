// @vitest-environment happy-dom
import { act, createElement, createRef, type RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scrollHintsOf } from '../src/renderer/src/state/scrollHints'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('scrollHintsOf', () => {
  it('shows nothing when everything fits', () => {
    expect(scrollHintsOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })).toEqual({ up: false, down: false })
    expect(scrollHintsOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 300.5 })).toEqual({ up: false, down: false })
  })
  it('shows only down at the top, both in the middle, only up at the end', () => {
    expect(scrollHintsOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 900 })).toEqual({ up: false, down: true })
    expect(scrollHintsOf({ scrollTop: 300, clientHeight: 300, scrollHeight: 900 })).toEqual({ up: true, down: true })
    expect(scrollHintsOf({ scrollTop: 600, clientHeight: 300, scrollHeight: 900 })).toEqual({ up: true, down: false })
  })
})

async function mount(metrics: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  const path = '../src/renderer/src/components/ScrollHints.tsx'
  const { ScrollHints } = (await import(/* @vite-ignore */ path)) as { ScrollHints: unknown }
  const strip = document.createElement('div')
  const scrollBy = vi.fn()
  for (const key of ['scrollTop', 'clientHeight', 'scrollHeight'] as const) {
    Object.defineProperty(strip, key, { get: () => metrics[key], set: v => void (metrics[key] = v), configurable: true })
  }
  strip.scrollBy = scrollBy as never
  document.body.append(strip)
  const ref = createRef<HTMLElement>() as { current: HTMLElement | null }
  ref.current = strip
  const host = document.createElement('div')
  document.body.append(host)
  act(() => createRoot(host).render(createElement(ScrollHints as never, { scroller: ref as RefObject<HTMLElement | null> } as never)))
  return { host, strip, scrollBy, metrics }
}

describe('ScrollHints', () => {
  it('shows only the down chevron at the top, and a click scrolls a page down', async () => {
    const { host, scrollBy } = await mount({ scrollTop: 0, clientHeight: 300, scrollHeight: 900 })
    expect(host.querySelector('.scroll-hint.up')).toBeNull()
    const down = host.querySelector<HTMLButtonElement>('.scroll-hint.down')!
    expect(down).not.toBeNull()
    act(() => down.click())
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy.mock.calls[0][0].top).toBeGreaterThan(0)
  })
  it('shows both in the middle and the up one scrolls up', async () => {
    const { host, scrollBy } = await mount({ scrollTop: 300, clientHeight: 300, scrollHeight: 900 })
    expect(host.querySelector('.scroll-hint.down')).not.toBeNull()
    act(() => host.querySelector<HTMLButtonElement>('.scroll-hint.up')!.click())
    expect(scrollBy.mock.calls[0][0].top).toBeLessThan(0)
  })
  it('hides the down chevron at the end and shows nothing when it all fits', async () => {
    const end = await mount({ scrollTop: 600, clientHeight: 300, scrollHeight: 900 })
    expect(end.host.querySelector('.scroll-hint.down')).toBeNull()
    expect(end.host.querySelector('.scroll-hint.up')).not.toBeNull()
    document.body.innerHTML = ''
    const fits = await mount({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })
    expect(fits.host.querySelectorAll('.scroll-hint')).toHaveLength(0)
  })
  it('follows a scroll event', async () => {
    const { host, strip, metrics } = await mount({ scrollTop: 0, clientHeight: 300, scrollHeight: 900 })
    metrics.scrollTop = 600
    act(() => void strip.dispatchEvent(new Event('scroll')))
    expect(host.querySelector('.scroll-hint.down')).toBeNull()
    expect(host.querySelector('.scroll-hint.up')).not.toBeNull()
  })
  it('wheel over a chip is handed to the strip', async () => {
    const { host, scrollBy } = await mount({ scrollTop: 300, clientHeight: 300, scrollHeight: 900 })
    const chip = host.querySelector<HTMLButtonElement>('.scroll-hint.down')!
    act(() => void chip.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true })))
    expect(scrollBy).toHaveBeenCalledWith({ top: 120 })
  })
})

describe('ScrollHints observers', () => {
  type Callback = () => void
  const resizes: { cb: Callback; observed: Element[]; disconnected: boolean }[] = []
  const mutations: { cb: Callback; disconnected: boolean }[] = []
  class FakeResize {
    entry: { cb: Callback; observed: Element[]; disconnected: boolean }
    constructor(cb: Callback) {
      this.entry = { cb, observed: [], disconnected: false }
      resizes.push(this.entry)
    }
    observe(el: Element) {
      this.entry.observed.push(el)
    }
    disconnect() {
      this.entry.observed = []
    }
  }
  class FakeMutation {
    entry: { cb: Callback; disconnected: boolean }
    constructor(cb: Callback) {
      this.entry = { cb, disconnected: false }
      mutations.push(this.entry)
    }
    observe() {}
    disconnect() {
      this.entry.disconnected = true
    }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    resizes.length = 0
    mutations.length = 0
  })
  const stub = () => {
    vi.stubGlobal('ResizeObserver', FakeResize)
    vi.stubGlobal('MutationObserver', FakeMutation)
  }

  it('reads again when the strip or what it holds is resized (the window got shorter)', async () => {
    stub()
    const { host, metrics } = await mount({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })
    expect(host.querySelectorAll('.scroll-hint')).toHaveLength(0)
    metrics.clientHeight = 200
    metrics.scrollHeight = 500
    act(() => resizes.at(-1)!.cb())
    expect(host.querySelector('.scroll-hint.down')).not.toBeNull()
    metrics.clientHeight = 500
    act(() => resizes.at(-1)!.cb())
    expect(host.querySelectorAll('.scroll-hint')).toHaveLength(0)
  })

  it('re-observes the children and reads again when one is added or removed (a bot added)', async () => {
    stub()
    const { host, strip, metrics } = await mount({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })
    const first = document.createElement('div')
    strip.append(first)
    metrics.scrollHeight = 900
    act(() => mutations.at(-1)!.cb())
    expect(host.querySelector('.scroll-hint.down')).not.toBeNull()
    expect(resizes.at(-1)!.observed).toContain(first)
    first.remove()
    metrics.scrollHeight = 300
    act(() => mutations.at(-1)!.cb())
    expect(host.querySelectorAll('.scroll-hint')).toHaveLength(0)
    expect(resizes.at(-1)!.observed).not.toContain(first)
  })
})
