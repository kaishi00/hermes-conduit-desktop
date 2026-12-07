// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'win32' } as Record<string, unknown>,
    { get: (t, k: string) => (k in t ? t[k] : () => () => {}) }
  )
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('clicking workstream links in a reply', () => {
  it('marks WorkLinkCard clicks as workstream opens and passes the workstream title or ref', async () => {
    const transcriptPath = '../src/renderer/src/components/Transcript.tsx'
    const cardPath = '../src/renderer/src/components/WorkLinkCard.tsx'
    const { Reply } = (await import(/* @vite-ignore */ transcriptPath)) as { Reply: ComponentType<{ text: string }> }
    const { WorkLinks } = (await import(/* @vite-ignore */ cardPath)) as { WorkLinks: { Provider: ComponentType<{ value: unknown; children?: unknown }> } }

    const open = vi.fn()
    const item = { ref: 'W19', kind: 'workstream', title: 'Deploy the fix', goal: '', status: 'ready', sessionId: 's19', closed: false }
    const actions = {
      open,
      item: (ref: string) => (ref === 'W19' ? item : undefined),
      titleOf: () => undefined,
      chatOf: (ref: string) => (ref === 'W19' ? { sessionId: 's19', profile: 'zhongli' } : undefined)
    }

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(
          WorkLinks.Provider,
          { value: actions },
          createElement(Reply, {
            text: 'W19 finished. [Open W19](conduit://session/s19?profile=zhongli) [Open W20](conduit://session/s20?profile=zhongli)'
          })
        )
      )
    })

    const cards = [...host.querySelectorAll<HTMLButtonElement>('.work-link-card')]
    expect(cards).toHaveLength(2)

    await act(async () => cards[0]!.click())
    expect(open).toHaveBeenLastCalledWith('s19', 'zhongli', { workstream: true, title: 'Deploy the fix' })

    // Even before the work list has polled a brand-new workstream, the card still marks it as a workstream with its ref as fallback title.
    await act(async () => cards[1]!.click())
    expect(open).toHaveBeenLastCalledWith('s20', 'zhongli', { workstream: true, title: 'W20' })

    // Inline named workstream refs ("W19") also call actions.open with that workstream's session and profile.
    const inlineLink = host.querySelector<HTMLAnchorElement>('a.chat-link')
    expect(inlineLink?.textContent).toBe('W19')
    await act(async () => inlineLink!.click())
    expect(open).toHaveBeenLastCalledWith('s19', 'zhongli')

    act(() => root.unmount())
  })
})
