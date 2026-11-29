// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { chatScaleNow, drawChatScale, keepPlaceOnScale, rescaledTop, settleOwed } from '../src/renderer/src/state/chatScale'

/** A scroller happy-dom can't lay out: its sizes are whatever the test says. */
function scroller(view: number, height: number, top: number) {
  const el = document.createElement('div')
  const size = { view, height, top }
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => size.view })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => size.height })
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => size.top, set: (v: number) => (size.top = v) })
  return { el, size }
}

afterEach(() => document.documentElement.style.removeProperty('--chat-scale'))

describe('a text size change a hidden or parked chat missed (#641)', () => {
  it('moves a covered pane by the sizes it missed once it shows again', () => {
    const { el, size } = scroller(0, 4000, 1000)
    const off = keepPlaceOnScale(el)
    drawChatScale(1.5)
    drawChatScale(2)
    expect(size.top).toBe(1000)
    settleOwed(el)
    expect(size.top).toBe(1000)
    // Shown again (the docked chat closed): 100% to 200%.
    size.view = 500
    settleOwed(el)
    expect(size.top).toBe(2000)
    // Owed once.
    settleOwed(el)
    expect(size.top).toBe(2000)
    off()
  })

  it('keeps a covered pane that was at its end at its end', () => {
    // Seen at the end, then covered.
    const { el, size } = scroller(500, 4000, 3500)
    const off = keepPlaceOnScale(el)
    size.view = 0
    settleOwed(el)
    drawChatScale(1.25)
    // Shown again: its rows are already drawn bigger, its scrollTop the old end (#649's review).
    size.view = 500
    size.height = 5000
    settleOwed(el)
    expect(size.top).toBe(5000)
    off()
  })

  it('reads where a pane was from its last scroll on show', () => {
    const { el, size } = scroller(500, 4000, 3500)
    const off = keepPlaceOnScale(el)
    size.top = 1000
    el.dispatchEvent(new Event('scroll'))
    size.view = 0
    drawChatScale(2)
    size.view = 500
    size.height = 8000
    settleOwed(el)
    expect(size.top).toBe(2000)
    off()
  })

  it('scales a parked tab’s place to the size it comes back at', () => {
    expect(chatScaleNow()).toBe(1)
    drawChatScale(1.5)
    expect(chatScaleNow()).toBe(1.5)
    expect(rescaledTop(900, 1, 1.5)).toBe(1350)
    expect(rescaledTop(900, 1.5, 1.5)).toBe(900)
    expect(rescaledTop(900, undefined, 2)).toBe(900)
  })
})

describe('a chat width change a hidden chat missed', () => {
  afterEach(() => delete document.documentElement.dataset.chatWidth)

  it('puts a covered pane that was at its end back at its end', async () => {
    const { drawChatWidth } = await import('../src/renderer/src/state/chatWidth')
    const { el, size } = scroller(500, 4000, 3500)
    const off = keepPlaceOnScale(el)
    size.view = 0
    settleOwed(el)
    drawChatWidth('full')
    // Shown again: its rows rewrapped shorter, its scrollTop past the new end.
    size.view = 500
    size.height = 3000
    settleOwed(el)
    expect(size.top).toBe(3000)
    off()
  })

  it('leaves a covered pane scrolled up where it was', async () => {
    const { drawChatWidth } = await import('../src/renderer/src/state/chatWidth')
    const { el, size } = scroller(500, 4000, 1000)
    const off = keepPlaceOnScale(el)
    size.view = 0
    drawChatWidth('wide')
    size.view = 500
    settleOwed(el)
    expect(size.top).toBe(1000)
    off()
  })
})
