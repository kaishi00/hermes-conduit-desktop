// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { emptyTranscript } from '../src/renderer/src/state/transcript'
import { chatCalls } from '../src/renderer/src/state/voiceCalls'

it('shows no zero duration for a single saved turn and keeps the transcript reachable (#2772)', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  const path = '../src/renderer/src/components/Transcript.tsx'
  const { Transcript } = await import(/* @vite-ignore */ path)
  const calls = chatCalls({ chat_calls: [
    { call_id: 'one', chat_id: 'chat', started_at: 100, ended_at: 100 },
    { call_id: 'more', chat_id: 'chat', started_at: 200, ended_at: 265 }
  ] }, 'chat')
  const onOpenCall = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    act(() => root.render(createElement(Transcript, {
      state: emptyTranscript, loading: false, error: null, chatId: 'chat', calls, onOpenCall
    })))
    const cards = host.querySelectorAll<HTMLButtonElement>('.call-card')
    expect(cards).toHaveLength(2)
    expect(cards[0]!.querySelector('.meta')?.textContent).toBe('Open transcript')
    expect(cards[0]!.getAttribute('aria-label')).toMatch(/^Voice call, Started /)
    act(() => cards[0]!.click())
    expect(onOpenCall).toHaveBeenCalledWith('one')
    expect(cards[1]!.querySelector('.meta')?.textContent).toBe('1m 5s · Open transcript')
    expect(cards[1]!.getAttribute('aria-label')).toMatch(/^Voice call, 1m 5s, Started /)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
