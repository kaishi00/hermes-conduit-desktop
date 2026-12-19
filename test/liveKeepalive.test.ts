import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEEPALIVE_INTERVAL_MS, PingWatchdog, keepSocketAlive } from '../src/main/liveKeepalive'

/**
 * A socket like ws's: `ping()` writes the frame at once and its callback is
 * write completion (called even for a path that is dead), never the pong. A
 * pong arrives separately as the `'pong'` event carrying the ping's payload.
 */
class Socket {
  pings: string[] = []
  throwPing = false
  private failNext?: Error
  private listeners = new Set<(payload: unknown) => void>()

  ping(payload: string, done?: (error?: Error | null) => void): void {
    if (this.throwPing) throw new Error('WebSocket is not open: readyState 0 (CONNECTING)')
    this.pings.push(payload)
    const error = this.failNext
    this.failNext = undefined
    done?.(error ?? null)
  }
  /** The next ping's write fails: ws calls its callback with the error. */
  failWrite(error = new Error('socket closed')): void {
    this.failNext = error
  }
  on(event: 'pong', listener: (payload: unknown) => void): void {
    if (event === 'pong') this.listeners.add(listener)
  }
  off(event: 'pong', listener: (payload: unknown) => void): void {
    if (event === 'pong') this.listeners.delete(listener)
  }
  /** A pong for the payload of the ping sent last, unless another payload is given. */
  pong(payload = this.pings.at(-1) ?? ''): void {
    for (const listener of [...this.listeners]) listener(Buffer.from(payload))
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
    expect(socket.pings).toHaveLength(1)
    socket.pong()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(2)
    socket.pong()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(3)
    expect(silent).not.toHaveBeenCalled()
  })

  it('counts a written ping with no pong as a miss, since ws calls the callback on write', () => {
    const socket = new Socket()
    const silent = vi.fn()
    keepSocketAlive(socket, { onSilent: silent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(1)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(silent).toHaveBeenCalledOnce()
  })

  it('only a pong carrying the ping\'s own payload answers it', () => {
    const socket = new Socket()
    const silent = vi.fn()
    keepSocketAlive(socket, { onSilent: silent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    socket.pong('another-ping')
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(2)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(silent).toHaveBeenCalledOnce()
  })

  it('a frame from Hermes is proof of life: a busy socket is not pinged and its count resets', () => {
    const socket = new Socket()
    const silent = vi.fn()
    const keepalive = keepSocketAlive(socket, { onSilent: silent })
    for (let i = 0; i < 4; i++) {
      keepalive.heard()
      vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    }
    expect(socket.pings).toHaveLength(0)
    expect(silent).not.toHaveBeenCalled()

    // One unanswered ping, then a frame: the next quiet interval starts fresh.
    keepalive.heard()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(1)
    keepalive.heard()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(1)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(2)
    expect(silent).not.toHaveBeenCalled()
  })

  it('two unanswered pings in a row mean the socket is dead, and the check stops', () => {
    const socket = new Socket()
    const silent = vi.fn()
    keepSocketAlive(socket, { onSilent: silent })
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(1)
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(socket.pings).toHaveLength(2)
    expect(silent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(silent).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 5)
    expect(socket.pings).toHaveLength(2)
    expect(silent).toHaveBeenCalledOnce()
  })

  it('a ping that failed to write, or one on a socket not open yet, counts as a miss', () => {
    const failed = new Socket()
    const failedSilent = vi.fn()
    keepSocketAlive(failed, { onSilent: failedSilent })
    failed.failWrite()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(failedSilent).not.toHaveBeenCalled()
    failed.failWrite()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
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
    expect(socket.pings).toHaveLength(1)
    keepalive.stop()
    socket.pong()
    keepalive.heard()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 5)
    expect(socket.pings).toHaveLength(1)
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
