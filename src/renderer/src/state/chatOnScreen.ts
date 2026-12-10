/**
 * Tells the plugin which chat this computer has on screen while a turn runs
 * in it, after the phone's ChatOnScreen (plugin chat_on_screen.py): the reply
 * that lands there sends no push to the iPhone or the Watch, since the user
 * watched it arrive here. Before this, chatting here buzzed the phone for
 * every reply (a Bot Chat's included), as the per-source switches can't
 * quiet Conduit's own sends.
 *
 * Only while a turn runs in the chat on screen (this computer's send, another
 * device's, or a Bot Chat's own work update), with the window in front and
 * someone having typed, clicked or scrolled in it in the last two minutes:
 * an idle chat left open sends nothing, and a long turn left running lets its
 * reply push. Held for 90 seconds, renewed every 30; at the turn's end the
 * renewal stops and the last hold runs out on its own, so the reply's own
 * hooks still find it. Leaving the chat or the window lets it go at once.
 *
 * Held under the chat's own profile (a Bot Chat's bot), whose reply hooks read
 * it. One hold per device kind (`mac`, `windows`, `linux`), as the phone keeps
 * one per iPhone, iPad or Mac; a plugin before 0.210.0 takes only `mac`, and
 * one that refuses a report just lets the reply push, as before.
 */
import { useEffect, useRef, useState } from 'react'
import { pinnedHttp } from '../gateway'
import { STATUS_PATH, askPluginStatus, serves } from './plugin'

export const CHAT_ON_SCREEN_CAPABILITY = 'chat-on-screen'
export const CHAT_ON_SCREEN_PATH = '/api/plugins/conduit_push/notifications/on-screen'
export const RENEW_MS = 30_000
/** Three renewals, so one lost on the way doesn't end the hold (the plugin takes at most 600). */
export const HOLD_S = 90
/**
 * A hold is sent again this soon after it starts: focus moving from one of this computer's windows to another, the
 * one losing it lets the device's hold go, and that release can land after the new window's first hold.
 */
export const SETTLE_MS = 1_500
/** A plugin that didn't take reports is asked again after this, so one updated while a window stays open is found. */
export const ASK_AGAIN_MS = 5 * 60_000
/** Nobody has used the window for this long: the hold goes and the reply pushes, as on the phone. */
export const ENGAGED_MS = 120_000
/** The plugin's own bound on a chat's ids (chat_on_screen.py MAX_IDS). */
const MAX_IDS = 16

export type Device = 'mac' | 'windows' | 'linux'

export function deviceFor(platform: string): Device | null {
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32') return 'windows'
  if (platform === 'linux') return 'linux'
  return null
}

/** What the host holds: a chat, by its own ids, under a profile. */
export interface Claim {
  profile?: string
  sessionIds: string[]
}

export function claimOf(profile: string | undefined, ids: readonly (string | null | undefined)[]): Claim | null {
  const sessionIds = [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id.trim()))].sort().slice(0, MAX_IDS)
  return sessionIds.length ? { profile: profile && profile !== 'default' ? profile : undefined, sessionIds } : null
}

const sameProfile = (a: Claim | null, b: Claim | null) => !!a && !!b && (a.profile ?? '') === (b.profile ?? '')
const sameClaim = (a: Claim | null, b: Claim | null) => sameProfile(a, b) && a!.sessionIds.join('\n') === b!.sessionIds.join('\n')

export function body(device: Device, claim: Claim | null, holdS: number): Record<string, unknown> {
  return claim && holdS > 0 ? { device, session_ids: claim.sessionIds, hold_s: Math.min(holdS, 600) } : { device, hold_s: 0 }
}

export interface HolderDeps {
  device: Device
  /** One report; a failure is dropped (the reply then pushes). */
  send: (profile: string | undefined, body: Record<string, unknown>) => Promise<unknown>
  /** Whether the profile's plugin takes reports. */
  takes: (profile: string | undefined) => Promise<boolean>
  engaged: () => boolean
  now?: () => number
  every?: (ms: number, tick: () => void) => () => void
  after?: (ms: number, run: () => void) => () => void
}

/**
 * The phone's Tracker and its renewal loop in one: `update` with the chat on
 * screen (null when none is) and whether a turn runs in it.
 */
export class ChatOnScreenHolder {
  private held: Claim | null = null
  private stopTimer: (() => void) | null = null
  /** When the host's last hold runs out (0: nothing held). */
  private heldUntil = 0
  private last: Promise<unknown> = Promise.resolve()

  constructor(private deps: HolderDeps) {}

  private now() {
    return (this.deps.now ?? Date.now)()
  }

  update(wanted: Claim | null, running: boolean): void {
    if (this.held && !sameClaim(this.held, wanted)) {
      this.stopRenewing()
      // The same chat learning another id mid-turn: the next hold replaces this one (one per device and profile).
      if (!(wanted && running && sameProfile(this.held, wanted))) this.release(this.held)
      this.held = null
    }
    if (!wanted) return
    if (running) {
      if (!this.stopTimer) {
        this.held = wanted
        this.startRenewing(wanted)
      }
    } else this.stopRenewing()
  }

  /** The window is going: whatever is held goes with it. */
  dispose(): void {
    this.stopRenewing()
    if (this.held) this.release(this.held)
    this.held = null
  }

  private startRenewing(claim: Claim) {
    const every =
      this.deps.every ??
      ((ms: number, tick: () => void) => {
        const timer = setInterval(tick, ms)
        return () => clearInterval(timer)
      })
    const tick = () => {
      if (this.deps.engaged()) {
        this.heldUntil = this.now() + HOLD_S * 1000
        this.report(claim, HOLD_S)
      } else if (this.heldUntil > this.now()) {
        // A long turn left running unattended: its reply pushes.
        this.heldUntil = 0
        this.report(claim, 0)
      }
    }
    const after =
      this.deps.after ??
      ((ms: number, run: () => void) => {
        const timer = setTimeout(run, ms)
        return () => clearTimeout(timer)
      })
    tick()
    const stopEvery = every(RENEW_MS, tick)
    const stopSettle = after(SETTLE_MS, tick)
    this.stopTimer = () => {
      stopEvery()
      stopSettle()
    }
  }

  private stopRenewing() {
    this.stopTimer?.()
    this.stopTimer = null
  }

  private release(claim: Claim) {
    // A hold that already ran out needs nothing.
    if (this.heldUntil <= this.now()) return
    this.heldUntil = 0
    this.report(claim, 0)
  }

  /** In order, after any report still on its way, so the last one sent is the one the host keeps. */
  private report(claim: Claim, holdS: number) {
    const payload = body(this.deps.device, claim, holdS)
    const previous = this.last
    this.last = (async () => {
      await previous
      try {
        if (await this.deps.takes(claim.profile)) await this.deps.send(claim.profile, payload)
      } catch {
        // Dropped: the reply pushes, as before.
      }
    })()
  }

  /** For tests: the reports sent so far have settled. */
  settled(): Promise<unknown> {
    return this.last
  }
}

// Someone used this window: typed, clicked, scrolled or touched it. A window nobody has touched yet isn't in use.
let usedAt = Date.now() - ENGAGED_MS - 1
let watchingUse = false
function watchUse() {
  if (watchingUse || typeof window === 'undefined') return
  watchingUse = true
  const note = () => {
    usedAt = Date.now()
  }
  for (const name of ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const) window.addEventListener(name, note, { capture: true, passive: true })
}
export const usedWithin = (ms: number, now = Date.now()) => now - usedAt <= ms

/** Whether this window is in front and shown. */
function useWindowInFront(): boolean {
  const [on, setOn] = useState(() => document.hasFocus() && document.visibilityState === 'visible')
  useEffect(() => {
    const update = () => setOn(document.hasFocus() && document.visibilityState === 'visible')
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return on
}

export const withProfile = (path: string, profile?: string) => (profile ? `${path}?profile=${encodeURIComponent(profile)}` : path)

/**
 * How often a docked chat asks whether the main window is in front, while its pane is shown: between turns too, so
 * a turn never starts from a stale answer and a turn's end doesn't let its last hold go before it runs out. A turn
 * starting asks at once too, so the main window just brought to front counts from its first hold.
 */
const DOCKED_CHECK_MS = 5_000
/** How long one ask may stay unanswered before the next poll may try again. */
export const ASK_GIVE_UP_MS = 15_000

/** Whether the page is watched, by `watched` (a docked chat: the main window in front), asked while `asking`. */
function useWatched(watched: (() => Promise<boolean>) | undefined, asking: boolean, running: boolean): boolean {
  const [on, setOn] = useState(false)
  const askNow = useRef<(() => void) | null>(null)
  const wasRunning = useRef(running)
  useEffect(() => {
    if (!watched || !asking) return
    let live = true
    let inFlight = false
    let generation = 0
    let stalled: ReturnType<typeof setTimeout> | null = null
    // One ask at a time: a stalled one doesn't pile others up behind it. A turn start is urgent: it replaces a
    // pending answer instead of using it, and only the newest answer may set the hold.
    const ask = (urgent = false) => {
      if (inFlight && !urgent) return
      const mine = ++generation
      inFlight = true
      if (stalled) clearTimeout(stalled)
      // An answer that never comes must not keep every later poll from asking.
      stalled = setTimeout(() => {
        if (live && mine === generation) inFlight = false
        stalled = null
      }, ASK_GIVE_UP_MS)
      let answer: Promise<boolean>
      try {
        answer = Promise.resolve(watched())
      } catch {
        inFlight = false
        if (stalled) clearTimeout(stalled)
        stalled = null
        if (live && mine === generation) setOn(false)
        return
      }
      void answer
        .then(v => { if (live && mine === generation) setOn(v === true) },
          () => { if (live && mine === generation) setOn(false) })
        .finally(() => {
          if (mine === generation) {
            inFlight = false
            if (stalled) clearTimeout(stalled)
            stalled = null
          }
        })
    }
    ask()
    askNow.current = () => ask(true)
    const timer = setInterval(ask, DOCKED_CHECK_MS)
    return () => {
      live = false
      askNow.current = null
      clearInterval(timer)
      if (stalled) clearTimeout(stalled)
      // Shown again, it starts from a fresh answer, never the last one: a stale yes would hold, then release.
      setOn(false)
    }
  }, [watched, asking])
  // A turn starting asks at once, so the main window just brought to front counts without waiting for the next ask.
  // A chat that mounts during a turn already asked above; asking again would throw that first answer away.
  useEffect(() => {
    if (running && !wasRunning.current) askNow.current?.()
    wasRunning.current = running
  }, [running])
  return on
}

/**
 * Holds the chat this window shows as on screen while a turn runs in it.
 * `shown` is false while something covers it (another section, a docked chat's hidden pane). A docked chat passes
 * `watched`, since the main window's focus, wherever it is, is what counts there, not the docked page's own.
 */
export function useChatOnScreen(
  profile: string | undefined,
  ids: readonly (string | null | undefined)[],
  running: boolean,
  shown: boolean,
  connected: boolean,
  host: string,
  watched?: () => Promise<boolean>
): void {
  const ownFront = useWindowInFront()
  const dockedFront = useWatched(watched, shown && connected, running)
  const inFront = watched ? dockedFront : ownFront
  const holder = useRef<ChatOnScreenHolder | null>(null)
  // Pinned to this window's host: after a switch, main refuses a late report or release instead of sending it to
  // the next dashboard, where a release would wipe that host's hold (issue 1570, as computerInUse does). The old
  // host's last hold then runs out on its own, within HOLD_S. Read when each leg goes, so a host known only after
  // mounting is the one used; a switch remounts the shell, and with it this holder.
  const hostRef = useRef(host)
  hostRef.current = host
  const device = deviceFor(window.conduit.platform)
  if (!holder.current && device) {
    const http: ReturnType<typeof pinnedHttp> = (method, path, body, timeoutMs) =>
      pinnedHttp(hostRef.current || undefined)(method, path, body, timeoutMs)
    // The plugin's answer per profile: a yes is kept for this window's life, a no for ASK_AGAIN_MS, and one that
    // couldn't tell is asked again next time.
    const takes = new Map<string, { answer: boolean; at: number }>()
    holder.current = new ChatOnScreenHolder({
      device,
      engaged: () => usedWithin(ENGAGED_MS),
      send: (p, b) => http('PUT', withProfile(CHAT_ON_SCREEN_PATH, p), b, 5_000),
      takes: async p => {
        const key = p ?? ''
        const known = takes.get(key)
        if (known && (known.answer || Date.now() - known.at < ASK_AGAIN_MS)) return known.answer
        const status = await askPluginStatus(() => http('GET', withProfile(STATUS_PATH, p), undefined, 10_000))
        if (!status) return false
        const answer = serves(status, [CHAT_ON_SCREEN_CAPABILITY])
        takes.set(key, { answer, at: Date.now() })
        return answer
      }
    })
  }
  const claim = connected && shown && inFront ? claimOf(profile, ids) : null
  const key = claim ? `${claim.profile ?? ''}\n${claim.sessionIds.join('\n')}` : ''
  useEffect(() => {
    holder.current?.update(claim, running)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the claim is its key
  }, [key, running])
  useEffect(() => {
    watchUse()
    return () => holder.current?.dispose()
  }, [])
}
