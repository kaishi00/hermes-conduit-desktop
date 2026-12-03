// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})

async function chip(props: Record<string, unknown>) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      createElement(Composer as never, {
        placeholder: 'Message',
        running: false,
        disabled: false,
        onSend: () => undefined,
        onStop: () => undefined,
        focusKey: 'chat-1',
        onModel: () => undefined,
        ...props
      } as never)
    )
  )
  await settle()
  const found = host.querySelector<HTMLElement>('.model-chip')!
  act(() => root.unmount())
  return found
}

describe("the composer's model chip (issue 1061)", () => {
  it('shows the effort after the model, and nothing for the model’s own default', async () => {
    const withEffort = await chip({ model: 'claude-opus-4-6', reasoning: 'high' })
    expect(withEffort.textContent).toBe('claude-opus-4-6·High')
    expect(withEffort.querySelector('.model-chip-dot')?.getAttribute('aria-hidden')).toBe('true')
    const shouted = await chip({ model: 'claude-opus-4-6', reasoning: 'XHIGH' })
    expect(shouted.querySelector('.model-chip-effort')?.textContent).toBe('Extra High')
    const plain = await chip({ model: 'claude-opus-4-6', reasoning: '' })
    expect(plain.querySelector('.model-chip-effort')).toBeNull()
  })

  it('takes a warm outline and a shield while YOLO is on, and says when the profile holds it', async () => {
    const off = await chip({ model: 'm' })
    expect(off.classList.contains('yolo')).toBe(false)
    expect(off.querySelector('[data-icon="shield"]')).toBeNull()
    const on = await chip({ model: 'm', yolo: { held: false } })
    expect(on.classList.contains('yolo')).toBe(true)
    expect(on.querySelector('[data-icon="shield"]')).not.toBeNull()
    expect(on.title).toContain('Tool actions in this chat run without asking.')
    const held = await chip({ model: 'm', yolo: { held: true } })
    expect(held.title).toContain('Approvals & safety')
  })
})
