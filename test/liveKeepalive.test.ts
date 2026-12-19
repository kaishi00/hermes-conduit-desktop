import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEEPALIVE_INTERVAL_MS, PingWatchdog, keepSocketAlive } from '../src/main/liveKeepalive'

/** A socket like ws's: ping takes the answer as its first argument. */
class Socket {
  pings = 0
  private answer?: (error?: Error | null) => void
  throwPing = false

  ping(answer: (error?: Error | null) => void): void {
    if (this.throwPing) throw new Error('WebSocket is not open: readyState 0 (CONNECTING)')
    this.pings += 1
    this.answer = answer
  }
  pong(): void {
    const answer = this.answer
    this.answer = undefined
    answer?.()
  }
  fail(error = new Error('socket closed')): void {
    const answer = this.answer
    this.answer = undefined
    answer?.(error)
  }
}

describe('transcribe socket keepalive', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('pings a quiet socket after the interval, and a pong keeps it alive', () => {
    const socket = new Socket()
    const silent = vi.fn()
    keepSocketAlive(socket, { onSilent: silent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(1)
    socket.pong()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(2)
    socket.pong()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(3)
    expect(silent).not.toHaveBeenCalled()
  })

  it('a frame from Hermes is proof of life: a busy socket is not pinged and its count resets', () => {
    const socket = new Socket()
    const silent = vi.fn()
    const keepalive = keepSocketAlive(socket, { onSilent: silent })
    for (let i = 0; i < 4; i++) {
      keepalive.heard()
      vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    }
    expect(socket.pings).toBe(0)
    expect(silent).not.toHaveBeenCalled()

    // One unanswered ping, then a frame: the next quiet interval starts fresh.
    keepalive.heard()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(1)
    keepalive.heard()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(1)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(2)
    expect(silent).not.toHaveBeenCalled()
  })

  it('two unanswered pings in a row mean the socket is dead, and the check stops', () => {
    const socket = new Socket()
    const silent = vi.fn()
    keepSocketAlive(socket, { onSilent: silent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(1)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(2)
    expect(silent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(silent).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 5)
    expect(socket.pings).toBe(2)
    expect(silent).toHaveBeenCalledOnce()
  })

  it('a ping that failed, or one on a socket not open yet, counts as a miss', () => {
    const failed = new Socket()
    const failedSilent = vi.fn()
    keepSocketAlive(failed, { onSilent: failedSilent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    failed.fail()
    expect(failedSilent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    failed.fail()
    expect(failedSilent).toHaveBeenCalledOnce()

    const unopened = new Socket()
    unopened.throwPing = true
    const unopenedSilent = vi.fn()
    keepSocketAlive(unopened, { onSilent: unopenedSilent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(unopenedSilent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(unopenedSilent).toHaveBeenCalledOnce()
  })

  it('stop() ends the pings and ignores a late answer', () => {
    const socket = new Socket()
    const silent = vi.fn()
    const keepalive = keepSocketAlive(socket, { onSilent: silent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toBe(1)
    keepalive.stop()
    socket.fail()
    keepalive.heard()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 5)
    expect(socket.pings).toBe(1)
    expect(silent).not.toHaveBeenCalled()
  })

  it('the watchdog counts a ping still outstanding when the next is due, and two misses in a row', () => {
    const silent = new PingWatchdog()
    expect(silent.pingDue()).toBe(false)
    expect(silent.pingDue()).toBe(false)
    expect(silent.pingDue()).toBe(true)

    const failed = new PingWatchdog()
    expect(failed.pingDue()).toBe(false)
    expect(failed.answered(false)).toBe(false)
    expect(failed.pingDue()).toBe(false)
    expect(failed.answered(false)).toBe(true)

    const answered = new PingWatchdog()
    expect(answered.pingDue()).toBe(false)
    expect(answered.pingDue()).toBe(false)
    expect(answered.answered(true)).toBe(false)
    expect(answered.pingDue()).toBe(false)
    expect(answered.pingDue()).toBe(false)
    expect(answered.pingDue()).toBe(true)
  })
})
