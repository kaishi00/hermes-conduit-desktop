import { useSyncExternalStore } from 'react'

/**
 * Settings > Chat > Scheduled job reports, after the phone's (issue desktop#785, Eric 2026-11-30): a report a
 * job only shows in a Bot Chat opens in full instead of folded to its first lines. Kept on this computer, off
 * by default.
 */
const OPEN_KEY = 'conduit.cronReportsOpenInFull'
const listeners = new Set<() => void>()

export function cronReportsOpenInFull(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === 'true'
  } catch {
    return false
  }
}

export function setCronReportsOpenInFull(on: boolean): void {
  try {
    if (on) localStorage.setItem(OPEN_KEY, 'true')
    else localStorage.removeItem(OPEN_KEY)
  } catch {
    // Folded next time.
  }
  for (const listener of listeners) listener()
}

/** For useSyncExternalStore: the switch, in this window or another (through the storage event). */
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === OPEN_KEY || event.key === null) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** The switch, following a change made in this window or another. */
export function useCronReportsOpenInFull(): boolean {
  return useSyncExternalStore(subscribe, cronReportsOpenInFull, cronReportsOpenInFull)
}
