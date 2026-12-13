// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { overflows, reachProps, useScrollReach } from '../src/renderer/src/state/scrollReach'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// happy-dom lays nothing out: a box's metrics are what this file says they are.
const box = { clientHeight: 0, scrollHeight: 0 }
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => box.clientHeight })
Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => box.scrollHeight })

let resized: (() => void) | null = null
class FakeResizeObserver {
  constructor(cb: () => void) {
    resized = cb
  }
  observe() {}
  disconnect() {
    resized = null
  }
}

/** The box the hook is on, as the three cards draw it (`<p>`, `<pre>` and `<div>` all do). */
function Probe({ text }: { text: string }) {
  const { ref, reach } = useScrollReach<HTMLDivElement>('Approval details', text)
  return createElement('div', { className: 'probe', ref, ...reach }, text)
}

function mount(text: string) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(Probe, { text })))
  const probe = () => host.querySelector<HTMLElement>('.probe')!
  return {
    probe,
    type: (next: string) => act(() => root.render(createElement(Probe, { text: next }))),
    done: () => act(() => root.unmount())
  }
}

afterEach(() => {
  document.body.innerHTML = ''
  box.clientHeight = 0
  box.scrollHeight = 0
  resized = null
  vi.unstubAllGlobals()
})

describe('overflows', () => {
  it('is the browser’s own test for a scroller, with a pixel of slack', () => {
    expect(overflows({ clientHeight: 220, scrollHeight: 220 })).toBe(false)
    expect(overflows({ clientHeight: 220, scrollHeight: 221 })).toBe(false)
    expect(overflows({ clientHeight: 220, scrollHeight: 222 })).toBe(true)
  })
})

describe('reachProps', () => {
  it('is nothing while the box fits, and a named tab stop while it overflows', () => {
    expect(reachProps(false, 'Approval details')).toEqual({})
    expect(reachProps(true, 'Approval details')).toEqual({ tabIndex: 0, role: 'group', 'aria-label': 'Approval details' })
  })
})

describe('a box that scrolls is a tab stop only while it overflows (issue 1746)', () => {
  it('leaves a short reason out of the tab order, with no name of its own', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    box.clientHeight = 200
    box.scrollHeight = 160
    const { probe, done } = mount('Short reason')
    expect(probe().hasAttribute('tabindex')).toBe(false)
    expect(probe().getAttribute('role')).toBeNull()
    expect(probe().getAttribute('aria-label')).toBeNull()
    done()
  })

  it('makes a reason past the box a named tab stop, and drops it once the text fits again', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    box.clientHeight = 220
    box.scrollHeight = 640
    const { probe, done } = mount('A hundred lines')
    expect(probe().getAttribute('tabindex')).toBe('0')
    expect(probe().getAttribute('role')).toBe('group')
    expect(probe().getAttribute('aria-label')).toBe('Approval details')
    // The window is made wider and the text rewraps into the box.
    box.scrollHeight = 200
    act(() => resized?.())
    expect(probe().hasAttribute('tabindex')).toBe(false)
    expect(probe().getAttribute('aria-label')).toBeNull()
    done()
  })

  it('measures again when the text changes under a box that stays its size', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    box.clientHeight = 220
    box.scrollHeight = 200
    const { probe, type, done } = mount('Short')
    expect(probe().hasAttribute('tabindex')).toBe(false)
    // The reason grows to a hundred lines: the box is already at its 220px, so no resize fires.
    box.scrollHeight = 800
    type('A hundred lines')
    expect(probe().getAttribute('tabindex')).toBe('0')
    done()
  })

  it('measures on mount even where no ResizeObserver exists', () => {
    box.clientHeight = 220
    box.scrollHeight = 640
    const { probe, done } = mount('A hundred lines')
    expect(probe().getAttribute('tabindex')).toBe('0')
    done()
  })

  it('lets its observer go when the card unmounts', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    box.clientHeight = 220
    box.scrollHeight = 640
    const { probe, done } = mount('A hundred lines')
    expect(probe().getAttribute('tabindex')).toBe('0')
    expect(resized).not.toBeNull()
    done()
    // Nothing left watching the box, so nothing calls setReached on a card that is gone.
    expect(resized).toBeNull()
  })
})
