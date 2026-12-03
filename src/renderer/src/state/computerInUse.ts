/**
 * Tells the plugin that someone is using Conduit on this computer, so no
 * reply push goes to the phone meanwhile: the computer shows each finished
 * turn's notification itself, and the phone buzzing too only doubles it (Eric,
 * hermes-conduit#3607; plugin chat_on_screen.py `computer_in_use`). Only the
 * reply push: approvals, questions, failed turns, calls and Pulse still reach
 * the phone.
 *
 * In use means one of Conduit's windows is in front and the computer had
 * input in the last two minutes (the main process asks), with this computer's
 * notifications on in Settings: with them off nothing here would tell the
 * user, so the phone keeps its pushes. Reported to each of the host's
 * profiles, whose reply hooks read it, held for 90 seconds and renewed every
 * 30; once that stops being true, or the host goes, it's let go at once. A
 * plugin before 0.223.0 doesn't take the report, and the phone pushes as
 * before.
 */
import { useEffect, useRef } from 'react'
import { shownHostHttp } from '../gateway'
import { deviceFor, withProfile, type Device } from './chatOnScreen'
import { notificationsEnabled } from './notifications'
import { STATUS_PATH, askPluginStatus, serves } from './plugin'

export const COMPUTER_IN_USE_CAPABILITY = 'computer-in-use'
export const COMPUTER_IN_USE_PATH = '/api/plugins/conduit_push/notifications/computer-in-use'
export const RENEW_MS = 30_000
/** Three renewals, so one lost on the way doesn't end it (the plugin takes at most 600). */
export const HOLD_S = 90
/** A plugin that didn't take reports is asked again after this, so one updated meanwhile is found. */
export const ASK_AGAIN_MS = 5 * 60_000
/** A stalled dashboard holds up the reports queued behind one for no longer than this. */
export const SEND_TIMEOUT_MS = 5_000
export const ASK_TIMEOUT_MS = 10_000

export interface InUseDeps {
  device: Device
  /** One report; a failure is dropped (the phone then pushes). */
  send: (profile: string | undefined, body: Record<string, unknown>) => Promise<unknown>
  /** Whether the profile's plugin takes reports. */
  takes: (profile: string | undefined) => Promise<boolean>
  /** Whether someone is using Conduit on this computer now. */
  inUse: () => Promise<boolean>
}

const profileOf = (name: string) => (name && name !== 'default' ? name : undefined)

/** Reports, per profile, whether the computer is in use; `tick` once per renewal with the host's profiles. */
export class ComputerInUseReporter {
  /** The profiles told it's in use, whose report hasn't been let go. */
  private held = new Set<string>()
  private last: Promise<unknown> = Promise.resolve()

  constructor(private deps: InUseDeps) {}

  private disposed = false
  /** Ticks run one at a time, in the order they came, so an earlier read of "in use" never lands after a later one. */
  private ticks: Promise<void> = Promise.resolve()

  tick(profiles: readonly string[]): Promise<void> {
    const run = this.ticks.then(() => this.runTick(profiles))
    this.ticks = run.catch(() => undefined)
    return run
  }

  private async runTick(profiles: readonly string[]): Promise<void> {
    if (this.disposed) return
    let using = false
    try {
      using = await this.deps.inUse()
    } catch {
      using = false
    }
    // Let go while this read was on its way: it holds nothing again.
    if (this.disposed) return
    const wanted = new Set(profiles.map(p => profileOf(p) ?? ''))
    for (const key of [...this.held]) {
      if (!using || !wanted.has(key)) this.release(key)
    }
    if (!using) return this.settled()
    for (const key of wanted) {
      this.held.add(key)
      this.report(key, HOLD_S)
    }
    return this.settled()
  }

  /** The host is going: every report goes with it. */
  dispose(): void {
    this.disposed = true
    for (const key of [...this.held]) this.release(key)
  }

  private release(key: string) {
    this.held.delete(key)
    this.report(key, 0)
  }

  /** In order, after any report still on its way, so the last one sent is the one the host keeps. */
  private report(key: string, holdS: number) {
    const profile = key || undefined
    const payload = { device: this.deps.device, hold_s: holdS }
    const previous = this.last
    this.last = (async () => {
      await previous
      try {
        if (await this.deps.takes(profile)) await this.deps.send(profile, payload)
      } catch {
        // Dropped: the phone pushes, as before.
      }
    })()
  }

  /** The reports sent so far have settled. */
  settled(): Promise<void> {
    return this.last.then(() => undefined)
  }
}

/** Whether this computer can notify: Conduit's switch on and notifications granted to this window. */
export function computerNotifies(): boolean {
  return notificationsEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted'
}

/** The main window's report for its host, while `connected`, to each of `profiles`. */
export function useComputerInUse(connected: boolean, host: string, profiles: readonly string[]): void {
  const device = deviceFor(window.conduit.platform)
  const key = profiles.join('\n')
  const profilesRef = useRef(profiles)
  profilesRef.current = profiles
  useEffect(() => {
    if (!connected || !device || !host) return
    // The plugin's answer per profile: a yes is kept while connected, a no for ASK_AGAIN_MS.
    const takes = new Map<string, { answer: boolean; at: number }>()
    // Pinned to this host: after a switch, main refuses a late report or release instead of sending it to the next
    // dashboard (issue 1024's hazard). The old host's last hold then runs out on its own, within HOLD_S.
    const http = shownHostHttp(host)
    const reporter = new ComputerInUseReporter({
      device,
      send: (p, b) => http('PUT', withProfile(COMPUTER_IN_USE_PATH, p), b, SEND_TIMEOUT_MS),
      takes: async p => {
        const k = p ?? ''
        const known = takes.get(k)
        if (known && (known.answer || Date.now() - known.at < ASK_AGAIN_MS)) return known.answer
        const status = await askPluginStatus(() => http('GET', withProfile(STATUS_PATH, p), undefined, ASK_TIMEOUT_MS))
        if (!status) return false
        const answer = serves(status, [COMPUTER_IN_USE_CAPABILITY])
        takes.set(k, { answer, at: Date.now() })
        return answer
      },
      inUse: async () => computerNotifies() && (await window.conduit.computerInUse())
    })
    const tick = () => void reporter.tick(profilesRef.current)
    tick()
    const timer = setInterval(tick, RENEW_MS)
    // Coming back to the window, or leaving it, counts at once, not at the next renewal.
    window.addEventListener('focus', tick)
    window.addEventListener('blur', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', tick)
      window.removeEventListener('blur', tick)
      reporter.dispose()
    }
  }, [connected, device, host, key])
}
