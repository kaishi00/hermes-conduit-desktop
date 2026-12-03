// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { rpc: vi.fn(), http: (...args: unknown[]) => http(...args) }
}))

afterEach(() => {
  document.body.innerHTML = ''
  http.mockReset()
  vi.useRealTimers()
})

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

describe("the bots' workstreams read", () => {
  it('bounds the initial roster burst and coalesces events during a slow refresh', async () => {
    vi.useFakeTimers()
    let event: (event: { type: string }) => void = () => undefined
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: (fn: typeof event) => { event = fn; return () => undefined } }
    const replies: Array<() => void> = []
    http.mockImplementation(() => new Promise<void>(resolve => replies.push(resolve)).then(() => ({ work: [] })))
    const { useWorkSessions } = await import('../src/renderer/src/state/useWork')
    function Probe() {
      useWorkSessions(['atlas', 'beacon', 'cirrus', 'delta'], true)
      return null
    }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(createElement(Probe)))
      expect(http).toHaveBeenCalledTimes(2)
      for (let i = 0; i < 2; i++) {
        await act(async () => {
          event({ type: 'message.complete' })
          await vi.advanceTimersByTimeAsync(3000)
        })
        expect(http).toHaveBeenCalledTimes(2)
      }
      for (const total of [4, 6, 8, 8]) {
        await act(async () => replies.splice(0).forEach(resolve => resolve()))
        expect(http).toHaveBeenCalledTimes(total)
      }
    } finally {
      act(() => root.unmount())
    }
  })

  it('polls only working bots on the fast interval and rediscovers idle bots on a roster event', async () => {
    vi.useFakeTimers()
    let event: (event: { type: string }) => void = () => undefined
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: (fn: typeof event) => { event = fn; return () => undefined } }
    http.mockImplementation(async (_method, path: string) => ({ counts: { working: path.includes('atlas') ? 1 : 0 }, work: [] }))
    const { useWorkSessions, DOING_POLL_MS } = await import('../src/renderer/src/state/useWork')
    function Probe() {
      useWorkSessions(['atlas', 'beacon'], true)
      return null
    }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(createElement(Probe)))
      expect(http).toHaveBeenCalledTimes(2)
      await act(async () => { await vi.advanceTimersByTimeAsync(DOING_POLL_MS) })
      expect(http).toHaveBeenCalledTimes(3)
      expect(http.mock.calls[2]?.[1]).toContain('atlas')
      await act(async () => {
        event({ type: 'sessions.changed' })
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(http.mock.calls.slice(3).map(call => call[1]).join()).toContain('beacon')
    } finally {
      act(() => root.unmount())
    }
  })

  it('reads every bot once more when the last working one stops, so one that started without an event is found', async () => {
    vi.useFakeTimers()
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => undefined }
    const working: Record<string, number> = { atlas: 1, beacon: 0 }
    http.mockImplementation(async (_method, path: string) => ({
      counts: { working: path.includes('atlas') ? working.atlas : working.beacon },
      work: []
    }))
    const { useWorkSessions, DOING_POLL_MS } = await import('../src/renderer/src/state/useWork')
    let seen: ReturnType<typeof useWorkSessions> = { sessions: new Set(), byBot: new Map() }
    function Probe() {
      seen = useWorkSessions(['atlas', 'beacon'], true)
      return null
    }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(createElement(Probe)))
      await act(flush)
      expect(seen.byBot.get('beacon')?.working).toBe(0)
      // beacon starts with no event, and atlas stops before the fourth tick's full read.
      working.atlas = 0
      working.beacon = 1
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOING_POLL_MS)
        await flush()
      })
      expect(seen.byBot.get('beacon')?.working).toBe(1)
    } finally {
      act(() => root.unmount())
    }
  })

  it("keeps a bot's last answer through a failed read, keeps polling while it works, and drops a bot whose reads keep failing", async () => {
    vi.useFakeTimers()
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => undefined }
    http.mockResolvedValueOnce({ counts: { working: 1, needs_you: 0 }, work: [], workstream_sessions: ['w1'] })
    const { useWorkSessions, DOING_POLL_MS, STAND_IN_READS } = await import('../src/renderer/src/state/useWork')
    let seen: ReturnType<typeof useWorkSessions> = { sessions: new Set(), byBot: new Map() }
    function Probe() {
      seen = useWorkSessions(['atlas'], true)
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(createElement(Probe)))
    await act(flush)
    expect(seen.byBot.get('atlas')?.working).toBe(1)
    expect([...seen.sessions]).toEqual(['w1'])

    // The plugin restarts: one read fails. The row keeps its state and the poll goes on.
    http.mockRejectedValueOnce(new Error('502'))
    await act(async () => {
      vi.advanceTimersByTime(DOING_POLL_MS)
      await flush()
    })
    expect(http).toHaveBeenCalledTimes(2)
    expect(seen.byBot.get('atlas')?.working).toBe(1)
    expect([...seen.sessions]).toEqual(['w1'])

    // A plugin that stays gone: after a few failed reads in a row the bot is dropped and the poll stops.
    http.mockRejectedValue(new Error('404'))
    for (let i = 1; i < STAND_IN_READS; i++) {
      await act(async () => {
        vi.advanceTimersByTime(DOING_POLL_MS)
        await flush()
      })
    }
    expect(seen.byBot.has('atlas')).toBe(false)
    expect(seen.sessions.size).toBe(0)
    const calls = http.mock.calls.length
    await act(async () => {
      vi.advanceTimersByTime(DOING_POLL_MS * 3)
      await flush()
    })
    expect(http.mock.calls.length).toBe(calls)
    act(() => root.unmount())
  })

  it('counts failures in a row only: a good read between them starts over', async () => {
    vi.useFakeTimers()
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => undefined }
    const { useWorkSessions, DOING_POLL_MS, STAND_IN_READS } = await import('../src/renderer/src/state/useWork')
    const working = { counts: { working: 1, needs_you: 0 }, work: [] }
    http.mockResolvedValueOnce(working)
    let seen: ReturnType<typeof useWorkSessions> = { sessions: new Set(), byBot: new Map() }
    function Probe() {
      seen = useWorkSessions(['atlas'], true)
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(createElement(Probe)))
    await act(flush)
    const tick = async () =>
      act(async () => {
        vi.advanceTimersByTime(DOING_POLL_MS)
        await flush()
      })
    for (let round = 0; round < 2; round++) {
      for (let i = 1; i < STAND_IN_READS; i++) {
        http.mockRejectedValueOnce(new Error('502'))
        await tick()
      }
      http.mockResolvedValueOnce(working)
      await tick()
      expect(seen.byBot.get('atlas')?.working).toBe(1)
    }
    http.mockResolvedValueOnce({ counts: { working: 0, needs_you: 0 }, work: [] })
    await tick()
    expect(seen.byBot.get('atlas')?.working).toBe(0)
    act(() => root.unmount())
  })
})
