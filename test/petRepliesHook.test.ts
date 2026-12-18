// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import { PET_REPLY_POLL_MS, usePetReplies } from '../src/renderer/src/state/petReplies'

afterEach(() => vi.useRealTimers())

describe("a desktop pet's reply", () => {
  it("says its bot's reply once the chat it answered in stops, whichever chat that is", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let working = true
    const rpc = vi.fn(() => Promise.resolve({ sessions: working ? [{ id: 'rt-1', session_key: 'stored-1', status: 'working', source: 'tui' }] : [] }))
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(path.startsWith('/api/sessions/stored-1/') ? { messages: [{ role: 'assistant', content: 'All done.', row_id: 4 }] } : { messages: [] })
    )
    const h = renderHook((on: boolean) => usePetReplies(rpc, http, ['Furina'], on), true)
    await settle()
    expect(rpc).toHaveBeenCalledWith('session.active_list', { profile: 'Furina' })
    expect(h.result().size).toBe(0)
    working = false
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    await settle()
    expect(h.result().get('furina')).toMatchObject({ text: 'All done.', chat: { id: 'stored-1', profile: 'Furina' } })
    // Turned off: the line goes, and nothing more is read.
    h.rerender(false)
    await settle()
    expect(h.result().size).toBe(0)
    h.unmount()
  })
})
