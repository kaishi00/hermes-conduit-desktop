// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

// The room composer's note on a `/` draft and its @ rows (issue 3657, hermes-conduit#3669).
let roots: Root[] = []
beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})
afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots = []
  document.body.innerHTML = ''
})

async function draw(props: Record<string, unknown>) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  const render = (more: Record<string, unknown> = {}) =>
    act(() =>
      root.render(
        createElement(Composer as never, {
          placeholder: 'Message',
          running: false,
          disabled: false,
          onSend: () => undefined,
          onStop: () => undefined,
          focusKey: 'room-1',
          canAttach: false,
          ...props,
          ...more
        } as never)
      )
    )
  render()
  await settle()
  return { host, render }
}

/** Types `value` into the composer's field, caret at its end, as React hears it. */
async function type(host: HTMLElement, value: string) {
  const area = host.querySelector('textarea')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    setter.call(area, value)
    area.setSelectionRange(value.length, value.length)
    area.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}

const note = (host: HTMLElement) => host.querySelector('[role="note"]')?.textContent ?? null
const NOTE = 'Rooms take no commands.'

describe("the room composer's slash note", () => {
  it('shows on a draft that starts with /, leading spaces aside, and not on other words', async () => {
    const { host } = await draw({ slashNote: NOTE })
    expect(note(host)).toBeNull()
    await type(host, '/model')
    expect(note(host)).toBe(NOTE)
    await type(host, '   /fast arg')
    expect(note(host)).toBe(NOTE)
    await type(host, 'see /model')
    expect(note(host)).toBeNull()
    await type(host, '')
    expect(note(host)).toBeNull()
  })

  it('stays away while the message can’t go, and without a note to show', async () => {
    const { host, render } = await draw({ slashNote: NOTE })
    await type(host, '/model')
    render({ disabled: true })
    await settle()
    expect(note(host)).toBeNull()
    render({ disabled: false, slashNote: undefined })
    await settle()
    expect(note(host)).toBeNull()
  })
})

describe("the composer's @ rows", () => {
  it('draws one row per member when two share a tag, without React warning of a duplicate key', async () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { host } = await draw({
        mentions: [
          { tag: 'sam', title: 'Sam (work)' },
          { tag: 'sam', title: 'Sam (home)' },
          { tag: 'sara', title: 'Sara' }
        ]
      })
      await type(host, '@sa')
      const rows = [...host.querySelectorAll('.mention-suggestions [role="option"]')].map(row => row.textContent)
      expect(rows).toEqual(['@samSam (work)', '@samSam (home)', '@saraSara'])
      expect(warned.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false)
    } finally {
      warned.mockRestore()
    }
  })
})
