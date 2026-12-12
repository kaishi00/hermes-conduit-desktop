// @vitest-environment happy-dom
/**
 * The Shell's questions end with it (issue 1646's follow-up). `DialogHost` mounts outside the keyed Shell, so a
 * question asked by any page in it (ChangesView's Discard, a project's Delete, a chat's Delete) outlived a
 * shown-dashboard switch, and its late answer acted on the Hermes shown by then. `useDialogsEndWithPage` in the
 * Shell cancels every open question when the page goes, whether or not its asker passed a signal.
 */
import { StrictMode, act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { ask, askText, dismissAllDialogs, useDialogsEndWithPage } from '../src/renderer/src/state/dialogs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Page() {
  useDialogsEndWithPage()
  return null
}

function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  // StrictMode as the app runs: its development double mount must not cancel a question asked after it.
  act(() => root.render(createElement(StrictMode, null, createElement(Page))))
  return { unmount: () => act(() => root.unmount()) }
}

describe("the Shell's questions end with it (issue 1646)", () => {
  it('cancels every open question, signalled or not, when the page goes', async () => {
    const page = mount()
    const answers = Promise.all([ask('Discard changes?', { destructive: true }), askText('Rename', 'notes.md')])
    page.unmount()
    expect(await answers).toEqual([false, null])
  })

  it('leaves a question open while the page stays', async () => {
    const page = mount()
    let settled = false
    const answer = ask('Delete project?').then(value => {
      settled = true
      return value
    })
    await act(async () => {
      for (let i = 0; i < 3; i++) await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(settled).toBe(false)
    dismissAllDialogs()
    expect(await answer).toBe(false)
    page.unmount()
  })
})
