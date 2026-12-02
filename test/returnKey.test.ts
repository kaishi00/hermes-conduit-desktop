// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { ENTER_SENDS_EVENT, enterSendsNow, saveEnterSends, sendKeyGlyphs } from '../src/renderer/src/state/returnKey'

const press = (over: Partial<KeyboardEvent> = {}) =>
  ({ key: 'Enter', shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, ...over }) as KeyboardEvent

describe('Enter sends (issue 1065)', () => {
  it('sends on Enter while on, Shift Enter keeps its new line', () => {
    expect(enterSendsNow(press(), true, false)).toBe(true)
    expect(enterSendsNow(press({ shiftKey: true }), true, false)).toBe(false)
  })

  it('leaves Enter to the field while off, and ⌘ or Ctrl Enter sends either way', () => {
    expect(enterSendsNow(press(), false, true)).toBe(false)
    for (const on of [true, false]) {
      expect(enterSendsNow(press({ metaKey: true }), on, true)).toBe(true)
      expect(enterSendsNow(press({ ctrlKey: true }), on, false)).toBe(true)
      // The other platform's modifier is no send key.
      expect(enterSendsNow(press({ ctrlKey: true }), on, true)).toBe(false)
      expect(enterSendsNow(press({ metaKey: true }), on, false)).toBe(false)
    }
  })

  it('never takes a word an input method is composing, Alt, or another key', () => {
    expect(enterSendsNow(press({ isComposing: true }), true, false)).toBe(false)
    expect(enterSendsNow(press({ isComposing: true, ctrlKey: true }), false, false)).toBe(false)
    expect(enterSendsNow(press({ altKey: true }), true, false)).toBe(false)
    expect(enterSendsNow(press({ key: 'a' }), true, false)).toBe(false)
  })

  it('names the keys that send', () => {
    expect(sendKeyGlyphs(true, true)).toEqual(['↩'])
    expect(sendKeyGlyphs(true, false)).toEqual(['Enter'])
    expect(sendKeyGlyphs(false, true)).toEqual(['⌘↩'])
    expect(sendKeyGlyphs(false, false)).toEqual(['Ctrl+Enter'])
  })
})

describe('the switch in this window (review of #1087)', () => {
  it('tells this window, which a storage event never reaches', () => {
    let heard = 0
    const listen = () => heard++
    window.addEventListener(ENTER_SENDS_EVENT, listen)
    saveEnterSends(false)
    saveEnterSends(true)
    window.removeEventListener(ENTER_SENDS_EVENT, listen)
    expect(heard).toBe(2)
  })
})
