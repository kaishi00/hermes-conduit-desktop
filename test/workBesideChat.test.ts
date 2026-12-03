// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The pane's chat, stood in for: an idle chat with no rows.
vi.mock('../src/renderer/src/state/useChat', () => ({
  useChat: () => ({ transcriptStore: {}, chat: { title: 'Fix the login', storedId: 's1', liveId: 'r1' }, loading: false, error: null, send: vi.fn() })
}))
vi.mock('../src/renderer/src/state/transcriptStore', () => ({
  useTranscript: () => ({ items: [], running: false })
}))
vi.mock('../src/renderer/src/state/useReplySpeeds', () => ({ useReplySpeeds: () => ({ rows: {} }) }))
vi.mock('../src/renderer/src/components/Transcript', () => ({ Transcript: () => null }))

afterEach(() => {
  document.body.innerHTML = ''
})

async function draw(props: Record<string, unknown>) {
  // The node test tsconfig has no JSX; resolve the component as the other render tests do.
  const component = '../src/renderer/src/components/BesideChat.tsx'
  const { BesideChatPane } = (await import(/* @vite-ignore */ component)) as { BesideChatPane: ComponentType<Record<string, unknown>> }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(createElement(BesideChatPane, { chat: { id: 's1', profile: 'carl' }, host: 'h', sessionAuthority: false, connected: true, author: 'Carl', ...props }))
  })
  return { host, root }
}

describe('a workstream in its Bot Chat’s Work panel (issue 3771)', () => {
  it('has Back and Open Chat in place of Swap and Close', async () => {
    const onBack = vi.fn()
    const onOpenChat = vi.fn()
    const { host, root } = await draw({ onBack, onOpenChat, onSwap: vi.fn(), onClose: vi.fn() })
    const names = [...host.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))
    expect(names).toContain('Back')
    expect(names).toContain('Open Chat')
    expect(names).not.toContain('Swap Chats')
    expect(names).not.toContain('Close Chat Beside')
    await act(async () => (host.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click())
    expect(onBack).toHaveBeenCalledOnce()
    await act(async () => (host.querySelector('button[aria-label="Open Chat"]') as HTMLButtonElement).click())
    expect(onOpenChat).toHaveBeenCalledOnce()
    act(() => root.unmount())
  })

  it('keeps Swap and Close as the pane beside a chat', async () => {
    const { host, root } = await draw({ onSwap: vi.fn(), onClose: vi.fn() })
    const names = [...host.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))
    expect(names).toContain('Swap Chats')
    expect(names).not.toContain('Back')
    act(() => root.unmount())
  })
})
