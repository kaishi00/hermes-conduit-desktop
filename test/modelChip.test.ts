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
    // A hand-written saved level reads Off, as the Model settings name it.
    const off = await chip({ model: 'claude-opus-4-6', reasoning: 'false' })
    expect(off.querySelector('.model-chip-effort')?.textContent).toBe('Off')
    const disabled = await chip({ model: 'claude-opus-4-6', reasoning: 'DISABLED' })
    expect(disabled.querySelector('.model-chip-effort')?.textContent).toBe('Off')
  })

  it('marks the approval mode, Off with a warm outline, and says when the profile holds it', async () => {
    const unknown = await chip({ model: 'm' })
    expect(unknown.classList.contains('yolo')).toBe(false)
    expect(unknown.querySelector('.ico')).toBeNull()
    const manual = await chip({ model: 'm', approval: { mode: 'manual', held: false } })
    expect(manual.classList.contains('yolo')).toBe(false)
    expect(manual.querySelector('[data-icon="hand"]')).not.toBeNull()
    expect(manual.title).toContain('Approval mode: Manual')
    const smart = await chip({ model: 'm', approval: { mode: 'smart', held: false } })
    expect(smart.querySelector('[data-icon="sparkles"]')).not.toBeNull()
    const on = await chip({ model: 'm', approval: { mode: 'off', held: false } })
    expect(on.classList.contains('yolo')).toBe(true)
    expect(on.querySelector('[data-icon="shieldSlash"]')).not.toBeNull()
    expect(on.title).toContain('Tool actions in this chat run without asking.')
    const held = await chip({ model: 'm', approval: { mode: 'off', held: true } })
    expect(held.title).toContain('Approvals & safety')
  })
})
