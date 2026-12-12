// @vitest-environment happy-dom
/**
 * The Shell's questions end with it (issue 1646's follow-up). `DialogHost` mounts outside the keyed Shell, so a
 * question asked by any page in it (ChangesView's Discard, a project's Delete, a chat's Delete) outlived a
 * shown-dashboard switch, and its late answer acted on the Hermes shown by then. `useDialogsEndWithPage` in the
 * Shell cancels every open question when the page goes, whether or not its asker passed a signal.
 */
import { StrictMode, act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { ask, askText, dismissAllDialogs, useDialogsEndWithPage, usePageDialogs } from '../src/renderer/src/state/dialogs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Page() {
  useDialogsEndWithPage()
  return null
}

let pageAsk: ((message: string) => Promise<boolean>) | null = null

/** A page component inside the Shell, asking through its own lifetime. */
function Asker() {
  pageAsk = usePageDialogs().ask
  return null
}

function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  // StrictMode as the app runs: its development double mount must not cancel a question asked after it.
  act(() => root.render(createElement(StrictMode, null, createElement(Page), createElement(Asker))))
  return {
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    }
  }
}

afterEach(() => {
  dismissAllDialogs()
  pageAsk = null
})

describe("the Shell's questions end with it (issue 1646)", () => {
  it('cancels every open question, signalled or not, when the page goes', async () => {
    const page = mount()
    const signal = new AbortController().signal
    const answers = Promise.all([ask('Discard changes?', { destructive: true }), askText('Rename', 'notes.md', { signal })])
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

  it("doesn't ask a gone page's question that comes after an await", async () => {
    const page = mount()
    const stale = pageAsk!
    page.unmount()
    // Hermes answers after the switch: the old page's follow-up question asks nothing on the new one.
    expect(await stale('Restart the gateway now?')).toBe(false)
    const next = mount()
    let settled = false
    void ask('Delete project?').then(() => (settled = true))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(settled).toBe(false)
    next.unmount()
  })
})
