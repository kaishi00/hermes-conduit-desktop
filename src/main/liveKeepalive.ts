/**
 * Keepalive pings on a dictation's transcribe socket, after the phone's
 * VoiceSocketKeepalive (issue 2101): Tailscale relays, carrier NATs and
 * proxies drop an idle connection without a close, and a dead socket's
 * receive never fails: nothing comes back while the speaker pauses, so the
 * dictation only found out 10 s after the end of speech, when the upload
 * went instead.
 *
 * Like the phone's, it pings only a quiet socket: any frame from Hermes is
 * proof of life, so a socket busy streaming audio (whose pong may queue
 * behind seconds of PCM on a slow path) is never judged by its pings. Two
 * misses in a row (about three quiet intervals) run `onSilent` once. The
 * first ping can go out before a slow upgrade completes; a handshake that
 * takes that long gets the same fallback as a refused one.
 *
 * A ping is answered only by the matching `'pong'` event: ws's ping callback
 * runs when the frame was written out, which is also true of a path that is
 * already dead, so it says nothing about the peer having heard us.
 */

/** The phone's interval (VoiceSocketKeepalive.interval). */
export const KEEPALIVE_INTERVAL_MS = 10_000

/** One miss can be a late pong after a suspension; two in a row is a dead socket. */
export const MISS_LIMIT = 2

/**
 * The socket's ping (`ws`) and its `'pong'` event. `onError` runs when the
 * frame could not be written, not when the pong returns; only a `'pong'`
 * carrying the ping's own payload proves the peer heard us.
 */
export interface PingSocket {
  ping(payload: string, onError?: (error?: Error | null) => void): void
  on(event: 'pong', listener: (payload: unknown) => void): void
  off(event: 'pong', listener: (payload: unknown) => void): void
}

/**
 * A quiet socket's pings, after the phone's WatchPingWatchdog: a ping still
 * unanswered when the next is due, or one that failed, is a miss.
 */
export class PingWatchdog {
  private misses = 0
  private outstanding = false

  /** A ping is due. True when the socket is dead; otherwise send one. */
  pingDue(): boolean {
    if (this.outstanding) {
      this.misses += 1
      if (this.misses >= MISS_LIMIT) return true
    }
    this.outstanding = true
    return false
  }

  /** A ping's answer. True when the socket is dead. */
  answered(ok: boolean): boolean {
    this.outstanding = false
    if (ok) {
      this.misses = 0
      return false
    }
    this.misses += 1
    return this.misses >= MISS_LIMIT
  }
}

export interface Keepalive {
  /** A frame arrived from Hermes: the socket is alive, and owes no answer to a ping. */
  heard(): void
  /** The socket is over, or was closed: no more pings, and a late answer changes nothing. */
  stop(): void
}

/** A pong's payload as text: ws hands over a Buffer, a stub may give a string. */
const pongText = (payload: unknown): string =>
  typeof payload === 'string'
    ? payload
    : ArrayBuffer.isView(payload)
      ? Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).toString('utf8')
      : String(payload)

export function keepSocketAlive(socket: PingSocket, options: { intervalMs?: number; onSilent: () => void }): Keepalive {
  const intervalMs = options.intervalMs ?? KEEPALIVE_INTERVAL_MS
  let pings = new PingWatchdog()
  let heardSinceTick = false
  let stopped = false
  let timer: ReturnType<typeof setInterval> | undefined
  /** The payload of the ping awaiting its pong, when one is. */
  let sent: string | undefined
  let pingsSent = 0

  function stop(): void {
    if (stopped) return
    stopped = true
    socket.off('pong', onPong)
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }
  const silent = () => {
    if (stopped) return
    stop()
    options.onSilent()
  }
  const answered = (ok: boolean) => {
    if (stopped) return
    if (pings.answered(ok)) silent()
  }
  const onPong = (payload: unknown) => {
    if (stopped || sent === undefined || pongText(payload) !== sent) return
    sent = undefined
    answered(true)
  }
  socket.on('pong', onPong)

  const pingIfQuiet = () => {
    if (stopped) return
    if (heardSinceTick) {
      heardSinceTick = false
      sent = undefined
      pings = new PingWatchdog()
      return
    }
    if (pings.pingDue()) return silent()
    const payload = `keepalive-${++pingsSent}`
    sent = payload
    const writeFailed = (error?: Error | null) => {
      if (!error || stopped || sent !== payload) return
      sent = undefined
      answered(false)
    }
    try {
      socket.ping(payload, writeFailed)
    } catch {
      // Not open yet (a handshake that took this long): the same fallback as a refused one.
      writeFailed(new Error('WebSocket is not open'))
    }
  }
  timer = setInterval(pingIfQuiet, intervalMs)
  return {
    heard() {
      if (!stopped) heardSinceTick = true
    },
    stop
  }
}
