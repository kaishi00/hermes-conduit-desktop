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

  it('keeps reading a bot whose workstreams only wait: they carry on with no event', async () => {
    vi.useFakeTimers()
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => undefined }
    const capacity = { limit: 12, held: 2, free: 10, waiting: 2, unclear: 0 }
    http.mockImplementation(async (_method, path: string) => (path.includes('atlas') ? { counts: { working: 2, at_work: 0 }, capacity, work: [] } : { counts: { working: 0, at_work: 0 }, work: [] }))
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
      expect([seen.byBot.get('atlas')?.working, seen.byBot.get('atlas')?.waiting]).toEqual([0, 2])
      http.mockClear()
      await act(async () => { await vi.advanceTimersByTimeAsync(DOING_POLL_MS) })
      expect(http.mock.calls.map(call => String(call[1]).includes('atlas'))).toEqual([true])
      // One failed read keeps the wait and forgets how many are free, until it answers again.
      expect(seen.byBot.get('atlas')?.capacity?.free).toBe(10)
      http.mockRejectedValueOnce(new Error('HTTP 502'))
      await act(async () => { await vi.advanceTimersByTimeAsync(DOING_POLL_MS) })
      expect([seen.byBot.get('atlas')?.waiting, seen.byBot.get('atlas')?.capacity]).toEqual([2, null])
      await act(async () => { await vi.advanceTimersByTimeAsync(DOING_POLL_MS) })
      expect(seen.byBot.get('atlas')?.capacity?.free).toBe(10)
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

  it('reads idle bots too on the every-fourth tick, with no event', async () => {
    vi.useFakeTimers()
    ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => undefined }
    const beacon = { working: 0, needs_you: 0 }
    http.mockImplementation(async (_method, path: string) => ({
      counts: path.includes('atlas') ? { working: 1, needs_you: 0 } : { working: beacon.working, needs_you: beacon.needs_you },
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
      // The roster read once: atlas works, beacon does not.
      expect(http).toHaveBeenCalledTimes(2)
      expect(seen.byBot.get('beacon')?.needsYou).toBe(0)
      const tick = async () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(DOING_POLL_MS)
          await flush()
        })
      // beacon needs you with no event; the fast ticks read only the bot that works, so it isn't seen yet.
      beacon.needs_you = 1
      for (let i = 1; i <= 3; i++) {
        await tick()
        expect(http).toHaveBeenCalledTimes(2 + i)
        expect(http.mock.calls[http.mock.calls.length - 1]?.[1]).toContain('atlas')
      }
      expect(seen.byBot.get('beacon')?.needsYou).toBe(0)
      // The fourth reads the whole roster, so the bot that changed without an event is found and lands in the state.
      await tick()
      const fourth = http.mock.calls.slice(5).map(call => String(call[1]))
      expect(fourth.join()).toContain('atlas')
      expect(fourth.join()).toContain('beacon')
      expect(http).toHaveBeenCalledTimes(7)
      expect(seen.byBot.get('beacon')?.needsYou).toBe(1)
    } finally {
      act(() => root.unmount())
    }
  })

  it('resumes the poll when the wind-down full read finds a late-starting bot working', async () => {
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
      expect(seen.byBot.get('atlas')?.working).toBe(1)
      // atlas stops and beacon starts, with no event: the tick reads atlas only, then reads the roster once more.
      working.atlas = 0
      working.beacon = 1
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOING_POLL_MS)
        await flush()
      })
      expect(seen.byBot.get('beacon')?.working).toBe(1)
      // That full read found beacon working, so the poll goes on: the next tick reads it again.
      const calls = http.mock.calls.length
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOING_POLL_MS)
        await flush()
      })
      const after = http.mock.calls.slice(calls).map(call => String(call[1]))
      expect(after.length).toBe(1)
      expect(after.join()).toContain('beacon')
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
