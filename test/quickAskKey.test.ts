// @vitest-environment happy-dom
/**
 * The quick window's Esc (issue 1789): a modal sheet over the chat, such as a review's file in the Folder's
 * editor, answers Esc itself and the window stays, as it does for a running turn and the open bot menu; with
 * none of them, Esc hides the window. The sheet is looked up only when Esc arrives, never on every keydown.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

type Key = (event: KeyboardEvent, state: { running: boolean; pickerOpen: boolean }) => boolean
// The component file is TSX, which the tests' typecheck doesn't compile; loaded by path as ReviewChanges' is.
const load = async () => {
  const path = '../src/renderer/src/components/QuickAsk.tsx'
  return ((await import(/* @vite-ignore */ path)) as { quickAskKey: Key }).quickAskKey
}

const key = (name = 'Escape') => new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
const idle = { running: false, pickerOpen: false }

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('quick ask Esc', () => {
  it('hides the window on Esc with no sheet over it', async () => {
    const quickAskKey = await load()
    const escape = key()
    expect(quickAskKey(escape, idle)).toBe(true)
    expect(escape.defaultPrevented).toBe(true)
  })

  it('keeps the window while a modal sheet is open over the chat', async () => {
    const quickAskKey = await load()
    const sheet = document.createElement('div')
    sheet.setAttribute('role', 'dialog')
    sheet.setAttribute('aria-modal', 'true')
    document.body.append(sheet)
    const escape = key()
    expect(quickAskKey(escape, idle)).toBe(false)
    expect(escape.defaultPrevented).toBe(false)
  })

  it('keeps the window for a running turn and the open bot menu', async () => {
    const quickAskKey = await load()
    expect(quickAskKey(key(), { running: true, pickerOpen: false })).toBe(false)
    expect(quickAskKey(key(), { running: false, pickerOpen: true })).toBe(false)
  })

  it('looks a sheet up only when Esc arrives', async () => {
    const quickAskKey = await load()
    const asked = vi.spyOn(document, 'querySelector')
    quickAskKey(key('a'), idle)
    expect(asked).not.toHaveBeenCalled()

    quickAskKey(key(), idle)
    expect(asked).toHaveBeenCalledWith('[role="dialog"][aria-modal="true"]')
  })
})
