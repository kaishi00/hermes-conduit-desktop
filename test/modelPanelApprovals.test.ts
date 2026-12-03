// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: async () => ({ ok: true, result: { providers: [] } }),
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 })
  }
})

/** The model panel for a chat, and what its approval mode buttons wrote. */
async function panel(chat: Record<string, unknown>) {
  const path = '../src/renderer/src/components/ModelPicker'
  const { ModelPicker } = (await import(/* @vite-ignore */ path)) as { ModelPicker: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const picked: string[] = []
  const yolo: boolean[] = []
  act(() =>
    root.render(
      createElement(ModelPicker as never, {
        chat: { messages: [], model: 'm', provider: 'p', ...chat },
        onClose: () => undefined,
        setModel: async () => ({ ok: true }),
        setReasoning: async () => undefined,
        setSpeed: async () => undefined,
        setYolo: async (on: boolean) => void yolo.push(on),
        setApprovalMode: async (mode: string) => void picked.push(mode)
      } as never)
    )
  )
  await settle()
  return { host, picked, yolo, unmount: () => act(() => root.unmount()) }
}

describe("the model panel's approval mode (desktop#1185)", () => {
  it('offers Manual, Smart and Off when the chat says a mode, and writes the one picked', async () => {
    const { host, picked, unmount } = await panel({ approvalMode: 'smart', yolo: false })
    const group = host.querySelector('[role="radiogroup"][aria-label="Approval mode"]')!
    const buttons = [...group.querySelectorAll<HTMLButtonElement>('button')]
    expect(buttons.map(b => b.textContent)).toEqual(['Manual', 'Smart', 'Off'])
    expect(buttons[1]!.getAttribute('aria-checked')).toBe('true')
    expect(host.querySelector('input[role="switch"]')?.closest('label')?.textContent).not.toContain('YOLO mode')
    await act(async () => buttons[1]!.click())
    expect(picked).toEqual([])
    await act(async () => buttons[0]!.click())
    await settle()
    expect(picked).toEqual(['manual'])
    expect(host.textContent).not.toContain('YOLO is on for this chat')
    unmount()
  })

  it("says when the chat's own YOLO is on, with Turn off", async () => {
    const { host, yolo, unmount } = await panel({ approvalMode: 'manual', yolo: true })
    expect(host.textContent).toContain('YOLO is on for this chat, so it runs without asking.')
    const off = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Turn off')!
    await act(async () => off.click())
    await settle()
    expect(yolo).toEqual([false])
    unmount()
  })

  it('keeps the YOLO switch when the chat says no mode', async () => {
    const { host, unmount } = await panel({ yolo: false })
    expect(host.querySelector('[aria-label="Approval mode"]')).toBeNull()
    expect(host.textContent).toContain('YOLO mode')
    unmount()
  })
})
