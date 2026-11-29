import { useEffect, useState, useSyncExternalStore } from 'react'
import { promptCacheInComposer, promptCacheLive, promptCacheNextChangeMs, promptCacheTimeLeft, subscribePromptCacheInComposer } from './promptCache'

/** Settings > Chat > Show prompt cache in the composer, following a change made in this window or another. */
export function usePromptCacheInComposer(): boolean {
  return useSyncExternalStore(subscribePromptCacheInComposer, promptCacheInComposer)
}

/**
 * The cache's state now: live with its time left, cold, or unknown (`live`
 * undefined). Re-renders only as the minute shown runs out, and once at the
 * deadline, when it turns cold.
 */
export function usePromptCacheState(warmUntil: number | undefined): { live?: boolean; timeLeft?: string } {
  // Only a key for the timer below: each render reads the clock itself.
  const [now, setNow] = useState(() => Date.now())
  const live = promptCacheLive(warmUntil, Date.now())
  useEffect(() => {
    if (warmUntil === undefined || !promptCacheLive(warmUntil, Date.now())) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, promptCacheNextChangeMs(warmUntil, Date.now()) - Date.now()) + 50)
    return () => clearTimeout(timer)
  }, [warmUntil, now])
  return { live, timeLeft: live && warmUntil !== undefined ? promptCacheTimeLeft(warmUntil, Date.now()) : undefined }
}
