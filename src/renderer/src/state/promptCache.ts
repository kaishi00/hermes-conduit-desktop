/**
 * Whether the open chat's prompt cache is live or cold, after Hermes' own
 * status bar pill (hermes-agent#161103): while it's live the next message
 * reuses the provider's cached prompt, so it costs less and starts faster;
 * cold, the whole prompt is processed again. Hermes sends the deadline
 * (epoch seconds) and each viewer judges it on its own clock: on every
 * `session.usage` frame (each model call, and each idle keep-alive, which
 * moves it on), on `message.complete`, and in a resume's or `session.info`'s
 * `usage`. A model switch, compaction or `/new` sends 0, cold at once. Only
 * hosts on the Hermes gateway newer than v0.23.5 send it; elsewhere the
 * window is unknown and nothing shows.
 */
import { formatDate, locale, t } from '../../../shared/i18n'

/** What a frame says about the deadline: a new one, unknown now, or nothing. */
export type PromptCacheReading = { kind: 'until'; at: number } | { kind: 'unknown' } | { kind: 'unchanged' }

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * Reads a `session.usage` / `message.complete` payload, or a snapshot's `usage`
 * (pass it as `{ usage }`). Hermes sends the deadline only while the window is
 * known, so a complete usage view (one with `calls`, as every builder sends)
 * without it means the window is unknown now; a partial frame changes nothing.
 * Same rule as Hermes' `mergeUsage`.
 */
export function promptCacheReading(payload: unknown): PromptCacheReading {
  if (!payload || typeof payload !== 'object') return { kind: 'unchanged' }
  const frame = payload as Record<string, unknown>
  if (finite(frame.prompt_cache_warm_until)) return { kind: 'until', at: Math.max(0, frame.prompt_cache_warm_until) }
  const usage = frame.usage
  if (!usage || typeof usage !== 'object') return { kind: 'unchanged' }
  const view = usage as Record<string, unknown>
  if (finite(view.cache_warm_until)) return { kind: 'until', at: Math.max(0, view.cache_warm_until) }
  return view.calls !== undefined ? { kind: 'unknown' } : { kind: 'unchanged' }
}

/** The chat's deadline after a reading: undefined while unknown. */
export function applyPromptCache(previous: number | undefined, reading: PromptCacheReading): number | undefined {
  if (reading.kind === 'until') return reading.at
  if (reading.kind === 'unknown') return undefined
  return previous
}

/** True while the cache is live at `nowMs`, false at or after its deadline (0 included), undefined while unknown. */
export function promptCacheLive(warmUntil: number | undefined, nowMs: number): boolean | undefined {
  return finite(warmUntil) ? nowMs < warmUntil * 1000 : undefined
}

const units = new Map<string, Intl.NumberFormat>()
function unit(value: number, name: 'minute' | 'hour'): string {
  const key = `${locale() ?? 'en'}\t${name}`
  let format = units.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale() ?? 'en', { style: 'unit', unit: name, unitDisplay: 'narrow' })
    units.set(key, format)
  }
  return format.format(value)
}

/**
 * How long a live cache has left, in whole minutes (`4m`, `1h 5m`), `<1m` in the
 * last one, so the chip changes once a minute. Hermes' `promptCacheTimeLeft` rule,
 * in the person's language.
 */
export function promptCacheTimeLeft(warmUntil: number, nowMs: number): string {
  const remaining = Math.floor(warmUntil - nowMs / 1000)
  if (remaining < 60) return `<${unit(1, 'minute')}`
  const hours = Math.floor(remaining / 3600)
  const minutes = Math.floor(remaining / 60) % 60
  if (!hours) return unit(minutes, 'minute')
  return minutes ? `${unit(hours, 'hour')} ${unit(minutes, 'minute')}` : unit(hours, 'hour')
}

/** When the time left next changes (ms epoch): as each whole minute runs out, the last one at the deadline. */
export function promptCacheNextChangeMs(warmUntil: number, nowMs: number): number {
  return (warmUntil - 60 * Math.floor(Math.max(0, warmUntil - nowMs / 1000) / 60)) * 1000
}

/** The clock time it goes cold, as the person's computer shows times. */
export const promptCacheClock = (warmUntil: number) => formatDate(warmUntil * 1000, { hour: 'numeric', minute: '2-digit' })

export const promptCacheChipLabel = (live: boolean, timeLeft: string) => (live ? t('Cache live · {time}', { time: timeLeft }) : t('Cache cold'))

export const promptCacheChipTitle = (live: boolean, warmUntil: number) =>
  live
    ? t('Prompt cache live until {time}: your next message reuses it, so it costs less and starts faster', { time: promptCacheClock(warmUntil) })
    : t('Prompt cache cold: your next message processes the whole prompt again at full price')

const COMPOSER_KEY = 'conduit.hidePromptCacheInComposer'
const listeners = new Set<() => void>()

/** Show prompt cache in the composer: on unless turned off on this computer. */
export function promptCacheInComposer(): boolean {
  try {
    return localStorage.getItem(COMPOSER_KEY) !== 'true'
  } catch {
    return true
  }
}

export function setPromptCacheInComposer(on: boolean): void {
  try {
    if (on) localStorage.removeItem(COMPOSER_KEY)
    else localStorage.setItem(COMPOSER_KEY, 'true')
  } catch {
    // Shown next time.
  }
  for (const listener of listeners) listener()
}

/** For useSyncExternalStore: the switch, in this window or another (through the storage event). */
export function subscribePromptCacheInComposer(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === COMPOSER_KEY || event.key === null) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
