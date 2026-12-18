// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

it('saves explicit project context and only stages it on the context button', async () => {
  const path = '../src/renderer/src/components/ProjectKnowledge.tsx'
  const { ProjectKnowledge } = (await import(/* @vite-ignore */ path)) as { ProjectKnowledge: ComponentType<{
    storageKey: string; canStart: boolean; onOpenDraft: (context: string) => void
  }> }
  const key = 'knowledge-component-test'
  localStorage.removeItem(key)
  const staged = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(ProjectKnowledge, { storageKey: key, canStart: true, onOpenDraft: staged })))
  try {
    act(() => host.querySelector('button')!.click())
    const [instructions, files] = host.querySelectorAll('textarea')
    const input = (el: HTMLTextAreaElement, words: string) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, words)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    act(() => input(instructions!, 'Prefer primary evidence.'))
    act(() => input(files!, 'docs/overview.md'))
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(staged).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toContain('docs/overview.md')
    const open = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'New chat with context')
    act(() => open!.click())
    expect(staged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Prefer primary evidence.'))
  } finally {
    act(() => root.unmount())
    host.remove()
    localStorage.removeItem(key)
  }
})
