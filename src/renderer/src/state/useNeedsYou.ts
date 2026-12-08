import { useCallback, useEffect, useRef, useState } from 'react'
import { gateway } from '../gateway'
import { isNeedsYouRequest, type PendingRequest } from '../../../shared/ipc'
import { noteRequests, takeCancel } from './expiredQuestions'
import { WAITING_CHANGED } from './lockAnswer'
import { WAITING_POLL_MS, isMissingList, listAvailable, waitingFromResponse, waitingPath, type WaitingRow } from './needsYou'

/** The approvals and questions waiting on this window, as the main process holds them; `all` adds the screen install's sudo asks. */
export function useRequests(all = false): PendingRequest[] {
  const [requests, setRequests] = useState<PendingRequest[]>([])
  useEffect(() => {
    const take = (list: PendingRequest[]) => {
      // Remembered, so a question whose wait runs out keeps its card (expiredQuestions.ts).
      noteRequests(list)
      setRequests(all ? list : list.filter(isNeedsYouRequest))
    }
    const off = window.conduit.onRequests(take)
    const offCancel = window.conduit.onEvent(event => {
      if (event.type === 'request.cancel') takeCancel(event.payload)
    })
    void window.conduit.requests().then(take)
    return () => {
      off()
      offCancel()
    }
  }, [all])
  return requests
}

/**
 * Every profile's waiting list from the Conduit plugin, read every 20 s
 * while the window is on screen and when a turn ends. A profile that answers 404 shows nothing
 * of its own and is asked again each read; the list is unavailable only when every profile 404s.
 */
export function useWaiting(connected: boolean, profiles: readonly string[]) {
  const [rows, setRows] = useState<WaitingRow[]>([])
  const [available, setAvailable] = useState(true)
  const missing = useRef(new Set<string>())
  const byProfile = useRef(new Map<string, WaitingRow[]>())
  const profileKey = profiles.join('\n')

  const read = useCallback(async () => {
    if (document.hidden) return
    const names = profileKey ? profileKey.split('\n') : ['']
    await Promise.all(
      names.map(async name => {
        try {
          const body = await gateway.http('GET', waitingPath(name || undefined))
          byProfile.current.set(name, waitingFromResponse(body, name || undefined))
          missing.current.delete(name)
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e)
          // One profile's 404 hides only that profile, and it is asked again on the next read.
          if (isMissingList(message)) {
            missing.current.add(name)
            byProfile.current.delete(name)
          }
          // Otherwise quiet: the profile keeps what it showed.
        }
      })
    )
    for (const name of [...byProfile.current.keys()]) if (!names.includes(name)) byProfile.current.delete(name)
    const all = [...byProfile.current.values()].flat().sort((a, b) => b.at - a.at)
    setAvailable(listAvailable(names, missing.current))
    setRows(all)
  }, [profileKey])

  useEffect(() => {
    if (!connected) return
    void read()
    const timer = setInterval(() => void read(), WAITING_POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void read()
    }
    document.addEventListener('visibilitychange', onVisible)
    const onChanged = () => void read()
    window.addEventListener(WAITING_CHANGED, onChanged)
    let soon: ReturnType<typeof setTimeout> | null = null
    const off = window.conduit.onEvent(event => {
      if (event.type === 'message.complete' || event.type === 'request.cancel') {
        if (soon) clearTimeout(soon)
        soon = setTimeout(() => void read(), 800)
      }
    })
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(WAITING_CHANGED, onChanged)
      off()
      if (soon) clearTimeout(soon)
    }
  }, [connected, read])

  return { rows, available, refresh: read }
}
