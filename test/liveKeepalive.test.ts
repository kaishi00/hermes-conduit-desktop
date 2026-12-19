import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIVE_KEEPALIVE_MS, keepAlive } from '../src/main/liveKeepalive'

function socket(readyState = 1) {
  let pong: (() => void) | undefined
  return {
    readyState,
    ping: vi.fn(),
    on: vi.fn((_event: 'pong', listener: () => void) => (pong = listener)),
    off: vi.fn(),
    answer: () => pong?.()
  }
}

describe('live dictation keepalive (desktop#2101, as the phone’s VoiceSocketKeepalive)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('pings a quiet socket, and ends it after two intervals with a ping unanswered', () => {
    const ws = socket()
    const silent = vi.fn()
    keepAlive(ws, silent)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(ws.ping).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(silent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(silent).toHaveBeenCalledOnce()
    expect(ws.off).toHaveBeenCalled()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 5)
    expect(silent).toHaveBeenCalledOnce()
  })

  it('an answered ping or any frame keeps it, and a frame means no ping that interval', () => {
    const ws = socket()
    const silent = vi.fn()
    const alive = keepAlive(ws, silent)
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
      ws.answer()
    }
    const pings = ws.ping.mock.calls.length
    for (let i = 0; i < 6; i++) {
      alive.heard()
      vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    }
    expect(ws.ping.mock.calls.length).toBe(pings)
    expect(silent).not.toHaveBeenCalled()
  })

  it('a socket that opens between ticks gets two intervals for its first ping', () => {
    const ws = socket(0)
    const silent = vi.fn()
    keepAlive(ws, silent)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    ws.readyState = 1
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(ws.ping).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(silent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(silent).toHaveBeenCalledOnce()
  })

  it('a socket still opening owes its open, and stop ends the pings', () => {
    const opening = socket(0)
    const silent = vi.fn()
    keepAlive(opening, silent)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 3)
    expect(opening.ping).not.toHaveBeenCalled()
    expect(silent).toHaveBeenCalledOnce()
    const ws = socket()
    const later = vi.fn()
    keepAlive(ws, later).stop()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 5)
    expect(ws.ping).not.toHaveBeenCalled()
    expect(later).not.toHaveBeenCalled()
  })
})
