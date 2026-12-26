/**
 * A dictation's words in the message box while they're still coming (Hermes' live words, liveDictation.ts). They're
 * drawn where the dictation started, beside the draft and never in it: whatever reads the draft (a send, the copy kept
 * on disk and synced to other devices, recall, suggestions, plugins) can't meet words Hermes hasn't finished. They join
 * the draft once the dictation ends.
 */

/** A spot in a draft, and the draft it was taken in, so it can be found again once the draft has changed. */
export interface WordsPlace {
  draft: string
  at: number
}

/** The text box's words: the draft with a dictation's in it, those from `start` to `end`. */
export interface WordsIn {
  text: string
  start: number
  end: number
}

/** The draft with words put in at a spot, a space on either side where one is missing. */
export function withWords(draft: string, at: number, words: string): WordsIn {
  if (!words) return { text: draft, start: at, end: at }
  const before = draft.slice(0, at)
  const after = draft.slice(at)
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  // Punctuation closes the words up to it: "at noon", not "at noon ,".
  const gap = after && !/^[\s.,;:!?…)\]}]/.test(after) ? ' ' : ''
  const start = at + lead.length
  return { text: `${before}${lead}${words}${gap}${after}`, start, end: start + words.length }
}

/** The same spot in the draft as it reads now: a change before it moves it, one after it doesn't. */
export function movedPlace(place: WordsPlace, draft: string): WordsPlace {
  const was = place.draft
  if (was === draft) return place
  const shorter = Math.min(was.length, draft.length)
  let head = 0
  while (head < shorter && was[head] === draft[head]) head++
  if (head >= place.at) return { draft, at: place.at }
  let tail = 0
  while (tail < shorter - head && was[was.length - 1 - tail] === draft[draft.length - 1 - tail]) tail++
  // Inside what changed, it goes after the new words.
  return { draft, at: place.at >= was.length - tail ? place.at + draft.length - was.length : draft.length - tail }
}

/** Where a caret goes as the dictation's words change under it: one at their end stays at their end, any other stays by the words it was in. */
export function followWords(caret: number, was: WordsIn, now: WordsIn): number {
  if (caret === was.end) return now.end
  if (caret > was.end) return Math.max(now.end, now.text.length - (was.text.length - caret))
  return Math.min(caret, now.end)
}

/**
 * The draft with a Retry's words in place of the live ones a failed dictation left there (DictationClip.left), or null
 * when those were edited, sent or can't be told from others: nothing typed is written over.
 */
export function wordsInstead(draft: string, left: string, words: string): WordsIn | null {
  const start = left ? draft.indexOf(left) : -1
  if (start < 0 || draft.indexOf(left, start + 1) >= 0) return null
  const before = draft[start - 1]
  const after = draft[start + left.length]
  if ((before !== undefined && !/\s/.test(before)) || (after !== undefined && /[\p{L}\p{N}]/u.test(after))) return null
  return { text: draft.slice(0, start) + words + draft.slice(start + left.length), start, end: start + words.length }
}
