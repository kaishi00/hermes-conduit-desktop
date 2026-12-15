// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STARTING_GRACE_MS, type QueuedPrompt } from '../src/renderer/src/state/chatQueue'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const row = (id: string, starting: boolean): QueuedPrompt => ({ admissionId: id, inputId: id, text: `words ${id}`, status: 'queued', sequence: 1, canSendNow: true, canEdit: true, steering: false, starting })
const done = async () => {}

describe('the queue dock and a send Hermes is starting', () => {
  // The dock is TSX, which the tests' typecheck doesn't compile: loaded by path, as the other component tests are.
  let ChatQueueDock: unknown
  beforeEach(async () => {
    const path = '../src/renderer/src/components/ChatQueueDock.tsx'
    ;({ ChatQueueDock } = (await import(/* @vite-ignore */ path)) as { ChatQueueDock: unknown })
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  function draw() {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const show = (rows: QueuedPrompt[], chatKey = 'c') =>
      act(() => root.render(createElement(ChatQueueDock as never, { rows, chatKey, onSendNow: done, onEdit: done, onCancel: done, onDiscard: done, onResend: done })))
    const texts = () => [...host.querySelectorAll('.queue-text')].map(each => each.textContent)
    const summary = () => host.querySelector('.queue-summary')?.textContent ?? null
    return { show, texts, summary, unmount: () => act(() => root.unmount()) }
  }

  it('draws a starting row only once it has stood its moment, each row on its own clock', () => {
    const dock = draw()
    dock.show([row('a', true)])
    expect(dock.texts()).toEqual([])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS / 2))
    // A second send halfway through doesn't push the first one's moment back.
    dock.show([row('a', true), row('b', true)])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS / 2))
    expect(dock.texts()).toEqual(['words a'])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS / 2))
    // Both stand now: past one waiting message the dock is its one line.
    expect(dock.summary()).toContain('2')
    dock.unmount()
  })

  it('draws a row at once when a later snapshot says it waits for real, and never one that started', () => {
    const dock = draw()
    dock.show([row('a', true)])
    dock.show([row('a', false)])
    expect(dock.texts()).toEqual(['words a'])
    dock.show([row('b', true)])
    dock.show([])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS * 2))
    expect(dock.texts()).toEqual([])
    dock.unmount()
  })

  it('keeps a row\'s moment when the wall clock steps back while it is held', () => {
    const dock = draw()
    dock.show([row('a', true)])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS / 2))
    // NTP or a manual change steps the wall clock a minute back; the row's own moment hasn't moved.
    vi.setSystemTime(Date.now() - 60_000)
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS / 2))
    expect(dock.texts()).toEqual(['words a'])
    dock.unmount()
  })

  it('arms the timer again when it fires before the row\'s own clock is due', () => {
    const clock = performance.now.bind(performance)
    let behind = 0
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock() - behind)
    try {
      const dock = draw()
      dock.show([row('a', true)])
      // The timer fires while the row's own clock still reads half its grace behind.
      behind = STARTING_GRACE_MS / 2
      act(() => vi.advanceTimersByTime(STARTING_GRACE_MS))
      expect(dock.texts()).toEqual([])
      behind = 0
      act(() => vi.advanceTimersByTime(STARTING_GRACE_MS / 2))
      expect(dock.texts()).toEqual(['words a'])
      dock.unmount()
    } finally {
      spy.mockRestore()
    }
  })

  it('forgets the rows it settled when the chat changes', () => {
    const dock = draw()
    dock.show([row('a', true)], 'one')
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS))
    expect(dock.texts()).toEqual(['words a'])
    // Another chat starts over: a row under its name gets its own moment again.
    dock.show([row('a', true)], 'two')
    expect(dock.texts()).toEqual([])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS))
    expect(dock.texts()).toEqual(['words a'])
    dock.unmount()
  })

  it('prunes a settled row once the queue no longer lists it', () => {
    const dock = draw()
    dock.show([row('a', true)])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS))
    expect(dock.texts()).toEqual(['words a'])
    dock.show([])
    // The same row listed again later is held back once more, not drawn from the old settled id.
    dock.show([row('a', true)])
    expect(dock.texts()).toEqual([])
    act(() => vi.advanceTimersByTime(STARTING_GRACE_MS))
    expect(dock.texts()).toEqual(['words a'])
    dock.unmount()
  })
})
