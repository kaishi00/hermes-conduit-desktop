import { describe, expect, it } from 'vitest'
import { recordTarget, sendsVoice } from '../src/renderer/src/state/recordKey'
import { enterSendsNow } from '../src/renderer/src/state/returnKey'

const enter = (mods: { ctrl?: boolean; meta?: boolean; alt?: boolean; shift?: boolean; composing?: boolean } = {}) => ({
  key: 'Enter',
  ctrlKey: !!mods.ctrl,
  metaKey: !!mods.meta,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  isComposing: !!mods.composing
})

describe('sendsVoice (issue 1173)', () => {
  it('is ⌘Enter on a Mac and Ctrl+Enter elsewhere', () => {
    expect(sendsVoice(enter({ meta: true }), true)).toBe(true)
    expect(sendsVoice(enter({ ctrl: true }), false)).toBe(true)
    expect(sendsVoice(enter({ ctrl: true }), true)).toBe(false)
    expect(sendsVoice(enter({ meta: true }), false)).toBe(false)
  })

  it('leaves plain Enter to Dictate (Send while dictating, desktop#65)', () => {
    expect(sendsVoice(enter(), true)).toBe(false)
    expect(sendsVoice(enter(), false)).toBe(false)
    // Enter still ends a recording through the field's own send key, which Composer turns into Dictate.
    expect(enterSendsNow(enter(), true, true)).toBe(true)
  })

  it('leaves Shift, Alt, other keys and a word still composing alone', () => {
    expect(sendsVoice(enter({ meta: true, shift: true }), true)).toBe(false)
    expect(sendsVoice(enter({ ctrl: true, alt: true }), false)).toBe(false)
    expect(sendsVoice(enter({ meta: true, composing: true }), true)).toBe(false)
    expect(sendsVoice({ ...enter({ meta: true }), key: 'a' }, true)).toBe(false)
  })

  it('is the same key whatever Enter sends says', () => {
    // Enter sends off: ⌘Enter is the field's send key, and the recording's voice message.
    expect(enterSendsNow(enter({ meta: true }), false, true)).toBe(true)
    expect(sendsVoice(enter({ meta: true }), true)).toBe(true)
  })
})

describe('recordTarget', () => {
  it('picks the composer with the focus, else the first on screen', () => {
    expect(recordTarget([{ focused: false, shown: true }, { focused: true, shown: true }])).toBe(1)
    expect(recordTarget([{ focused: false, shown: false }, { focused: false, shown: true }])).toBe(1)
    expect(recordTarget([{ focused: false, shown: true }, { focused: false, shown: true }])).toBe(0)
  })

  it('skips a hidden composer even with the focus, and finds none when none is shown', () => {
    expect(recordTarget([{ focused: true, shown: false }, { focused: false, shown: true }])).toBe(1)
    expect(recordTarget([{ focused: true, shown: false }])).toBe(-1)
    expect(recordTarget([])).toBe(-1)
  })
})

describe('recordTarget with a recording running', () => {
  it('ends the recording first, shown or in a section switched away from', () => {
    expect(recordTarget([{ focused: true, shown: true }, { focused: false, shown: true, recording: true }])).toBe(1)
    expect(recordTarget([{ focused: true, shown: true }, { focused: false, shown: false, recording: true }])).toBe(1)
    expect(recordTarget([{ focused: false, shown: false, recording: true }, { focused: false, shown: true, recording: true }])).toBe(1)
  })
})
