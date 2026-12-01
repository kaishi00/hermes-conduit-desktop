// @vitest-environment happy-dom
import { act, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})

async function draw() {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
  const zone = createRef<HTMLDivElement>()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      createElement(
        'div',
        { ref: zone },
        createElement(Composer as never, {
          placeholder: 'Message',
          running: false,
          disabled: false,
          onSend: () => undefined,
          onStop: () => undefined,
          focusKey: 'chat-1',
          canAttach: true,
          dropZone: zone
        } as never)
      )
    )
  )
  await settle()
  return { host, root, zone: zone.current! }
}

function dropFile(zone: HTMLDivElement, file: File) {
  const event = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown }
  event.dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' }
  act(() => zone.dispatchEvent(event))
}

describe('a file dropped into a chat leaves the caret in the composer (desktop#932)', () => {
  it('focuses the composer and keeps the insertion point after a dropped file', async () => {
    const { host, root, zone } = await draw()
    const field = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    act(() => {
      field.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(field, 'hello')
      field.setSelectionRange(5, 5)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    field.blur()
    expect(document.activeElement).not.toBe(field)
    dropFile(zone, new File(['a note'], 'note.txt', { type: 'text/plain' }))
    await settle()
    await new Promise(resolve => setTimeout(resolve, 20))
    await settle()
    expect(host.querySelector('.staged-chip')?.textContent).toContain('note.txt')
    const after = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    expect(document.activeElement).toBe(after)
    expect(after.selectionStart).toBe(5)
    act(() => root.unmount())
  })

  it('keeps a selected range instead of collapsing it to a caret', async () => {
    const { host, root, zone } = await draw()
    const field = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    act(() => {
      field.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(field, 'hello')
      field.setSelectionRange(2, 5)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    field.setSelectionRange(2, 5)
    dropFile(zone, new File(['a note'], 'note.txt', { type: 'text/plain' }))
    await settle()
    await new Promise(resolve => setTimeout(resolve, 20))
    await settle()
    const after = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    expect(document.activeElement).toBe(after)
    expect(after.selectionStart).toBe(2)
    expect(after.selectionEnd).toBe(5)
    act(() => root.unmount())
  })
})
