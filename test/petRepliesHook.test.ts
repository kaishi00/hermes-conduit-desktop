// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import { PET_REPLY_LIST_RETRY_MS, PET_REPLY_POLL_MS, PET_REPLY_STALE_MS, usePetReplies } from '../src/renderer/src/state/petReplies'

afterEach(() => vi.useRealTimers())

describe("a desktop pet's reply", () => {
  it("says its bot's reply once the chat it answered in stops, whichever chat that is", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let working = true
    const rpc = vi.fn(() => Promise.resolve({ sessions: working ? [{ id: 'rt-1', session_key: 'stored-1', status: 'working', source: 'tui' }] : [] }))
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(path.startsWith('/api/sessions/stored-1/') ? { messages: [{ role: 'assistant', content: 'All done.', row_id: 4 }] } : { messages: [] })
    )
    const h = renderHook((on: boolean) => usePetReplies(rpc, http, ['Furina'], true, on), true)
    await settle()
    expect(rpc).toHaveBeenCalledWith('session.active_list', { profile: 'Furina' })
    expect(h.result().replies.size).toBe(0)
    // Its pet stands still while its bot works.
    expect([...h.result().working]).toEqual(['furina'])
    working = false
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    await settle()
    expect(h.result().replies.get('furina')).toMatchObject({ text: 'All done.', chat: { id: 'stored-1', profile: 'Furina' } })
    expect(h.result().working.size).toBe(0)
    // Replies turned off: the line goes, while the bot is still read for its work.
    h.rerender(false)
    await settle()
    expect(h.result().replies.size).toBe(0)
    working = true
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    expect([...h.result().working]).toEqual(['furina'])
    h.unmount()
  })

  it("reads the bot's next chat when the first one's turn ended on no words", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let working = true
    const rpc = vi.fn(() =>
      Promise.resolve({
        sessions: working
          ? [
              { id: 'rt-1', session_key: 'stored-1', status: 'working', source: 'tui' },
              { id: 'rt-2', session_key: 'stored-2', status: 'working', source: 'tui' }
            ]
          : []
      })
    )
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(
        path.startsWith('/api/sessions/rt-1/')
          ? { messages: [{ role: 'user', content: 'Hi', row_id: 2 }] }
          : path.startsWith('/api/sessions/stored-2/')
            ? { messages: [{ role: 'assistant', content: 'Second chat done.', row_id: 8 }] }
            : { messages: [] }
      )
    )
    const h = renderHook(() => usePetReplies(rpc, http, ['Furina'], true, true), undefined)
    await settle()
    working = false
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 6; i++) await settle()
    expect(h.result().replies.get('furina')).toMatchObject({ text: 'Second chat done.', chat: { id: 'stored-2' } })
    h.unmount()
  })

  it("says nothing for a turn whose end was seen only after its registry went unanswered past the limit", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let state: 'working' | 'down' | 'idle' = 'working'
    const rpc = vi.fn(() =>
      state === 'down'
        ? Promise.reject(new Error('gateway restarting'))
        : Promise.resolve({ sessions: state === 'working' ? [{ id: 'rt-1', session_key: 'stored-1', status: 'working', source: 'tui' }] : [] })
    )
    const http = vi.fn((_method: string, _path: string) => Promise.resolve({ messages: [{ role: 'assistant', content: 'Old words.', row_id: 4 }] }))
    const h = renderHook(() => usePetReplies(rpc, http, ['Furina'], true, true), undefined)
    await settle()
    state = 'down'
    for (let i = 0; i <= PET_REPLY_STALE_MS / PET_REPLY_POLL_MS; i++) {
      await act(async () => {
        vi.advanceTimersByTime(PET_REPLY_POLL_MS)
      })
      await settle()
    }
    // Still held as working through the failed reads.
    expect([...h.result().working]).toEqual(['furina'])
    state = 'idle'
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 4; i++) await settle()
    expect(h.result().working.size).toBe(0)
    expect(http.mock.calls.some(call => String(call[1]).startsWith('/api/sessions/'))).toBe(false)
    expect(h.result().replies.size).toBe(0)
    h.unmount()
  })

  it("lets a newer turn's end say its reply over an older one still being read", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let answering: string[] = ['a']
    const rpc = vi.fn(() =>
      Promise.resolve({ sessions: answering.map(id => ({ id: `rt-${id}`, session_key: id, status: 'working', source: 'tui' })) })
    )
    let releaseA: (value: unknown) => void = () => {}
    const http = vi.fn((_method: string, path: string) =>
      path.startsWith('/api/sessions/rt-a/')
        ? new Promise(resolve => {
            releaseA = resolve
          })
        : Promise.resolve(
            path.startsWith('/api/sessions/rt-b/') ? { messages: [{ role: 'assistant', content: 'Newer words.', row_id: 9 }] } : { messages: [] }
          )
    )
    const h = renderHook(() => usePetReplies(rpc, http, ['Furina'], true, true), undefined)
    await settle()
    // Chat a's turn ends; its rows are slow to come.
    answering = []
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    expect(http.mock.calls.some(call => String(call[1]).startsWith('/api/sessions/rt-a/'))).toBe(true)
    // Then a turn in chat b starts and ends.
    answering = ['b']
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    answering = []
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 4; i++) await settle()
    expect(h.result().replies.get('furina')).toMatchObject({ text: 'Newer words.' })
    await act(async () => releaseA({ messages: [{ role: 'assistant', content: 'Older words.', row_id: 3 }] }))
    for (let i = 0; i < 4; i++) await settle()
    expect(h.result().replies.get('furina')).toMatchObject({ text: 'Newer words.' })
    h.unmount()
  })

  it("says a Bot Chat's reply while the bot's workstream still runs, and not the workstream's own end", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const row = (id: string, key: string) => ({ id, session_key: key, status: 'working', source: 'desktop' })
    let rows = [row('rt-chat', 'bot-chat'), row('rt-work', 'ws-1')]
    const rpc = vi.fn(() => Promise.resolve({ sessions: rows }))
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(
        path.startsWith('/api/plugins/conduit_push/workstreams')
          ? { workstream_sessions: ['ws-1'] }
          : path.startsWith('/api/sessions/bot-chat/')
            ? { messages: [{ role: 'assistant', content: 'Two workstreams are on it.', row_id: 9827 }] }
            : path.startsWith('/api/sessions/ws-1/')
              ? { messages: [{ role: 'assistant', content: 'Workstream report.', row_id: 50 }] }
              : { messages: [] }
      )
    )
    const h = renderHook(() => usePetReplies(rpc, http, ['yae'], true, true), undefined)
    await settle()
    await settle()
    // Its Bot Chat works: the pet holds.
    expect([...h.result().working]).toEqual(['yae'])
    rows = [row('rt-work', 'ws-1')]
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 6; i++) await settle()
    expect(h.result().replies.get('yae')).toMatchObject({ text: 'Two workstreams are on it.', chat: { id: 'bot-chat' } })
    // Only its workstream runs now: the pet walks on.
    expect(h.result().working.size).toBe(0)
    rows = []
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 6; i++) await settle()
    expect(h.result().replies.get('yae')).toMatchObject({ text: 'Two workstreams are on it.' })
    expect(http.mock.calls.some(call => String(call[1]).startsWith('/api/sessions/ws-1/'))).toBe(false)
    h.unmount()
  })

  it("says a Bot Chat's reply when it and a workstream stop in the same read", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const row = (id: string, key: string) => ({ id, session_key: key, status: 'working', source: 'desktop' })
    for (const order of [[row('rt-chat', 'bot-chat'), row('rt-work', 'ws-1')], [row('rt-work', 'ws-1'), row('rt-chat', 'bot-chat')]]) {
      let rows = order
      const rpc = vi.fn(() => Promise.resolve({ sessions: rows }))
      const http = vi.fn((_method: string, path: string) =>
        Promise.resolve(
          path.startsWith('/api/plugins/conduit_push/workstreams')
            ? { workstream_sessions: ['ws-1'] }
            : path.startsWith('/api/sessions/bot-chat/')
              ? { messages: [{ role: 'assistant', content: 'All set.', row_id: 12 }] }
              : path.startsWith('/api/sessions/ws-1/')
                ? { messages: [{ role: 'assistant', content: 'Workstream report.', row_id: 50 }] }
                : { messages: [] }
        )
      )
      const h = renderHook(() => usePetReplies(rpc, http, ['yae'], true, true), undefined)
      await settle()
      rows = []
      await act(async () => {
        vi.advanceTimersByTime(PET_REPLY_POLL_MS)
      })
      for (let i = 0; i < 6; i++) await settle()
      expect(h.result().replies.get('yae')).toMatchObject({ text: 'All set.', chat: { id: 'bot-chat' } })
      expect(http.mock.calls.some(call => String(call[1]).startsWith('/api/sessions/ws-1/'))).toBe(false)
      h.unmount()
    }
  })

  it("sorts a new workstream the list names only after its chat is seen answering", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const row = (id: string, key: string) => ({ id, session_key: key, status: 'working', source: 'desktop' })
    let listed: string[] = []
    const rpc = vi.fn(() => Promise.resolve({ sessions: [row('rt-work', 'ws-1')] }))
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(path.startsWith('/api/plugins/conduit_push/workstreams') ? { workstream_sessions: listed } : { messages: [] })
    )
    const h = renderHook(() => usePetReplies(rpc, http, ['yae'], true, true), undefined)
    await settle()
    await settle()
    // Not listed yet: counted as a chat you talk in for now.
    expect([...h.result().working]).toEqual(['yae'])
    listed = ['ws-1']
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 4; i++) await settle()
    expect(h.result().working.size).toBe(0)
    h.unmount()
  })

  it('holds a pet still while its bot\'s work list can\'t be read, and sorts the chat once it can', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let fails = true
    const rpc = vi.fn(() => Promise.resolve({ sessions: [{ id: 'rt-work', session_key: 'ws-1', status: 'working', source: 'desktop' }] }))
    const http = vi.fn((_method: string, path: string) => {
      if (!path.startsWith('/api/plugins/conduit_push/workstreams')) return Promise.resolve({ messages: [] })
      return fails ? Promise.reject(new Error('offline')) : Promise.resolve({ workstream_sessions: ['ws-1'] })
    })
    const h = renderHook(() => usePetReplies(rpc, http, ['yae'], true, true), undefined)
    await settle()
    await settle()
    expect([...h.result().working]).toEqual(['yae'])
    const listReads = () => http.mock.calls.filter(call => String(call[1]).startsWith('/api/plugins/conduit_push/workstreams')).length
    // Not asked again on the very next read: a failed list waits a few reads.
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 4; i++) await settle()
    expect(listReads()).toBe(1)
    expect([...h.result().working]).toEqual(['yae'])
    fails = false
    for (let n = 0; n < PET_REPLY_LIST_RETRY_MS / PET_REPLY_POLL_MS; n++) {
      await act(async () => {
        vi.advanceTimersByTime(PET_REPLY_POLL_MS)
      })
      for (let i = 0; i < 4; i++) await settle()
    }
    expect(h.result().working.size).toBe(0)
    h.unmount()
  })
})
