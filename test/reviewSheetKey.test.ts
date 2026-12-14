// @vitest-environment happy-dom
/**
 * The review-file sheet's Esc (issue 1757): a Folder prompt over it (Discard unsaved changes?, New File) takes
 * Esc first and the sheet stays, so an unsaved edit isn't dropped; with no prompt, Esc outside the editor closes it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ask, dismissAllDialogs } from '../src/renderer/src/state/dialogs'

type SheetKey = (event: KeyboardEvent, close: () => void) => void
// The component file is TSX, which the tests' typecheck doesn't compile; loaded by path as FilesPanel's tests do.
const load = async () => {
  const path = '../src/renderer/src/components/ReviewChanges.tsx'
  return ((await import(/* @vite-ignore */ path)) as { reviewSheetKey: SheetKey }).reviewSheetKey
}

const escape = (target: EventTarget = document.body) => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

afterEach(() => dismissAllDialogs())

describe('review sheet Esc', () => {
  it('answers the Folder prompt before closing the sheet', async () => {
    const reviewSheetKey = await load()
    const close = vi.fn()
    const answer = ask('Discard unsaved changes?')
    reviewSheetKey(escape(), close)
    await expect(answer).resolves.toBe(false)
    expect(close).not.toHaveBeenCalled()
    reviewSheetKey(escape(), close)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('leaves Esc in the editor, and Esc a prompt already took', async () => {
    const reviewSheetKey = await load()
    const close = vi.fn()
    reviewSheetKey(escape(document.createElement('textarea')), close)
    const taken = escape()
    taken.preventDefault()
    reviewSheetKey(taken, close)
    expect(close).not.toHaveBeenCalled()
  })
})
