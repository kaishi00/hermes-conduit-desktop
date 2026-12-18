// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

it('requires a question, permits plan edits, and stages a reviewed brief only on submit', async () => {
  const path = '../src/renderer/src/components/ResearchDraft.tsx'
  const { ResearchDraft } = (await import(/* @vite-ignore */ path)) as { ResearchDraft: ComponentType<{ onStage: (brief: string) => void; onClose: () => void }> }
  const staged = vi.fn()
  const close = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(ResearchDraft, { onStage: staged, onClose: close })))
  try {
    const submit = host.querySelector<HTMLButtonElement>('button[type=submit]')!
    const form = host.querySelector<HTMLFormElement>('form')!
    const [question, plan] = host.querySelectorAll('textarea')
    const input = (el: HTMLTextAreaElement, text: string) => {
      // Set through the native setter to bypass React's own input-value tracker.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, text)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(submit.disabled).toBe(true)
    expect(staged).not.toHaveBeenCalled()
    act(() => input(question!, 'How does local weather differ across seasons?'))
    act(() => input(plan!, 'Compare historical observations and note uncertainty.'))
    expect(submit.disabled).toBe(false)
    act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(staged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Compare historical observations'))
    expect(close).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
