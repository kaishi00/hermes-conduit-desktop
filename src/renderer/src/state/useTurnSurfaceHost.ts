import { useEffect, useRef } from 'react'
import { pluginMayHaveChanged, setTurnSurfaceHost } from './turnSurface'

/**
 * The dashboard a window's sends are reported on, and whose plugin says what it takes (turnSurface.ts). Each
 * time the dashboard opens, at first and again after a drop, what its plugin can do is read again: a restart is how a
 * plugin update takes hold, and the answer kept from before it hid Mark for ten minutes and until another
 * chat was opened (Eric, 2026-11-30: "i can't even figure out how to mark something", minutes after updating).
 */
export function useTurnSurfaceHost(phase: string | undefined, url: string | null | undefined): void {
  setTurnSurfaceHost(url ?? '')
  const seen = useRef<'never' | 'open' | 'away'>('never')
  useEffect(() => {
    seen.current = reopened(seen.current, phase, pluginMayHaveChanged)
  }, [phase])
}

/**
 * Where a window stands with its dashboard after this phase; `again` is called each time it opens, the first
 * time too: a dashboard that took minutes to come up has outlasted the asks a chat made while waiting for it,
 * and nothing else would ask again.
 */
export function reopened(seen: 'never' | 'open' | 'away', phase: string | undefined, again: () => void): 'never' | 'open' | 'away' {
  if (phase !== 'open') return seen === 'open' ? 'away' : seen
  if (seen !== 'open') again()
  return 'open'
}
