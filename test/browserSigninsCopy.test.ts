import { describe, expect, it } from 'vitest'
import { finishCopying, noteCopied, startCopying, type CopiedNotes } from '../src/renderer/src/state/browserSignins'

// Desktop#1162: the Settings › Browser row kept one `copied` slot and one set for the copies running, so
// a bot that answered after another bot was picked moved the other bot's row back to its general caption.
const a = 'http://dashboard.test furina'
const b = 'http://dashboard.test navia'

describe('what each bot’s row keeps while sign-ins are copied (desktop#1162)', () => {
  it('marks and clears one bot’s copy without touching another’s', () => {
    const both = startCopying(startCopying(new Set<string>(), a), b)
    expect([...both].sort()).toEqual([a, b])
    // The bot that finishes first leaves the other one copying.
    const stillB = finishCopying(both, a)
    expect([...stillB]).toEqual([b])
    // Clearing a key that isn't copying hands the same set back, so nothing redraws.
    expect(finishCopying(stillB, a)).toBe(stillB)
    expect([...finishCopying(stillB, b)]).toEqual([])
  })

  it('keeps one bot’s note when another bot’s copy finishes last', () => {
    // B answers while A is still copying, then A answers last.
    let notes: CopiedNotes = noteCopied({}, b, 'Copied your sign-ins from Chrome.')
    notes = noteCopied(notes, a, 'Chrome is holding its sign-ins right now.')
    expect(notes[b]).toBe('Copied your sign-ins from Chrome.')
    expect(notes[a]).toBe('Chrome is holding its sign-ins right now.')
    // A second copy for one bot replaces only that bot's note.
    const again = noteCopied(notes, b, 'Brave isn’t signed in to any site on this computer.')
    expect(again[b]).toBe('Brave isn’t signed in to any site on this computer.')
    expect(again[a]).toBe('Chrome is holding its sign-ins right now.')
    expect(notes[b]).toBe('Copied your sign-ins from Chrome.')
  })

  it('has no note for a bot that never copied', () => {
    const notes = noteCopied({}, b, 'Copied.')
    expect(notes[a]).toBeUndefined()
  })
})
