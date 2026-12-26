import { describe, expect, it } from 'vitest'
import { followWords, movedPlace, withWords, wordsInstead } from '../src/renderer/src/state/dictatedWords'

describe("a dictation's words in the message box", () => {
  it('go in at their spot, a space added where one is missing', () => {
    expect(withWords('', 0, 'hello')).toEqual({ text: 'hello', start: 0, end: 5 })
    expect(withWords('Hi', 2, 'there')).toEqual({ text: 'Hi there', start: 3, end: 8 })
    expect(withWords('Hi ', 3, 'there').text).toBe('Hi there')
    expect(withWords('Meet at noon', 8, 'the pier at').text).toBe('Meet at the pier at noon')
    expect(withWords('Meet at, please', 7, 'noon').text).toBe('Meet at noon, please')
    expect(withWords('Meet', 4, '')).toEqual({ text: 'Meet', start: 4, end: 4 })
  })

  it('stay by the text they were said into when the draft changes around them', () => {
    const place = { draft: 'Meet at noon', at: 8 }
    expect(movedPlace(place, 'Meet at noon')).toBe(place)
    expect(movedPlace(place, 'Please: Meet at noon').at).toBe(16)
    expect(movedPlace(place, 'Meet at noon sharp').at).toBe(8)
    expect(movedPlace(place, 'Something else').at).toBe(14)
    expect(movedPlace(place, '').at).toBe(0)
  })

  it('leave the caret where it is, unless it follows their end', () => {
    const was = withWords('Meet at noon', 8, 'the pier')
    const now = withWords('Meet at noon', 8, 'the old pier at')
    expect(followWords(was.end, was, now)).toBe(now.end)
    expect(followWords(3, was, now)).toBe(3)
    expect(followWords(was.text.length, was, now)).toBe(now.text.length)
    const gone = withWords('Meet at noon', 8, '')
    expect(followWords(was.end, was, gone)).toBe(8)
    expect(followWords(was.start + 2, was, gone)).toBe(8)
    expect(followWords(was.text.length, was, gone)).toBe(12)
  })

  it("are replaced by a Retry's only while they are as they were left", () => {
    expect(wordsInstead('Typed some words and on', 'some words', 'Some words.')?.text).toBe('Typed Some words. and on')
    expect(wordsInstead('Typed some words', 'other', 'x')).toBeNull()
    expect(wordsInstead('some words, some words', 'some words', 'x')).toBeNull()
    expect(wordsInstead('some wordsmiths', 'some words', 'x')).toBeNull()
    expect(wordsInstead('awesome words', 'some words', 'x')).toBeNull()
    expect(wordsInstead('Typed', '', 'x')).toBeNull()
  })
})
