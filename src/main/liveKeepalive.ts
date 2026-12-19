/**
 * Keepalive pings on the live dictation socket (`/api/audio/transcribe-stream`), as the phone's
 * VoiceSocketKeepalive: Tailscale relays, carrier NATs and proxies drop an idle connection without a close,
 * and nothing comes back on it while the speaker pauses, so a dead path was found only at the 10 seconds
 * after the end of speech (feature map Hermes live dictation, desktop#2101).
 *
 * Only a quiet socket is pinged: any frame from Hermes is proof of life, so a socket busy with words is never
 * judged by its pings. Two quiet intervals with a ping unanswered (about three intervals) end it once. A
 * socket still opening counts as one that owes an answer, so a handshake that takes that long ends the same way.
 */

/** The phone's interval. */
export const LIVE_KEEPALIVE_MS = 10_000

/** What the `ws` library's socket offers for pings. */
export interface Pingable {
  readyState: number
  ping?(): void
  on?(event: 'pong', listener: () => void): unknown
  off?(event: 'pong', listener: () => void): unknown
}

export interface Keepalive {
  /** A frame arrived: the socket is alive and owes no answer. */
  heard(): void
  /** The socket ended: no more pings, and a late answer changes nothing. */
  stop(): void
}

export function keepAlive(socket: Pingable, onSilent: () => void, intervalMs = LIVE_KEEPALIVE_MS): Keepalive {
  if (typeof socket.ping !== 'function' || typeof socket.on !== 'function') return { heard() {}, stop() {} }
  let heardSinceTick = false
  let owed = false
  let misses = 0
  let stopped = false
  let opening = false
  const pong = () => {
    owed = false
    misses = 0
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    socket.off?.('pong', pong)
  }
  const silent = () => {
    stop()
    onSilent()
  }
  socket.on('pong', pong)
  const timer = setInterval(() => {
    if (heardSinceTick) {
      heardSinceTick = false
      pong()
      return
    }
    // The open answers what an opening socket owed, so its first ping gets the same two intervals as any
    if (opening && socket.readyState === 1) pong()
    opening = socket.readyState !== 1
    if (owed && ++misses >= 2) return silent()
    owed = true
    if (opening) return // still opening: it owes the open
    try {
      socket.ping?.()
    } catch {
      silent()
    }
  }, intervalMs)
  return {
    heard() {
      heardSinceTick = true
    },
    stop
  }
}
