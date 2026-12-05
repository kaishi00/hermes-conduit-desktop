import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import { GatewayError, pinnedHttp } from '../gateway'
import { dashboardProfilePath } from './dashboardProfile'
import { availability as geminiAvailability, STATUS_PATH as GEMINI_STATUS } from './geminiLive'
import { availability as gptAvailability, gptLiveBilling, STATUS_PATH as GPT_STATUS, VOICE_MODES, withProfile, type Billing, type VoiceMode } from './gptLive'
import { availability as grokAvailability, STATUS_PATH as GROK_STATUS } from './grokLive'
import { STATUS_PATH as LOCAL_STATUS } from './localLive'
import { availability as qwenAvailability, STATUS_PATH as QWEN_STATUS } from './qwenLive'

type ChoiceSnapshot = { modes: readonly VoiceMode[]; checking: boolean; failed: boolean }
export type VoiceModeChoices = ChoiceSnapshot & { refresh: () => void }

const classicOnly: ChoiceSnapshot = { modes: ['classic'], checking: false, failed: false }
const checkedForMs = 30_000
const retryAfterMs = 5_000
type CachedCheck = { expires: number; result: Promise<ChoiceSnapshot>; snapshot?: ChoiceSnapshot }
const checks = new Map<string, CachedCheck>()

function checkModes(key: string, host: string, profile: string | undefined, billing: Billing, localPath: string) {
  const now = Date.now()
  for (const [scope, check] of checks) if (check.expires <= now) checks.delete(scope)
  const previous = checks.get(key)
  if (previous) return previous

  const http = pinnedHttp(host)
  const check = async (path: string, timeout: number, usable: (body: unknown) => boolean): Promise<boolean | null> => {
    try {
      const body = await http('GET', path, undefined, timeout)
      // Each engine's own availability reads its body: GPT-Live on API billing
      // answers under `api`, with no top-level `available`. An array body is no
      // answer at all: treat it as a failed check, not a definitive "no".
      if (!body || typeof body !== 'object' || Array.isArray(body)) return null
      return usable(body)
    } catch (error) {
      return error instanceof GatewayError && error.code === 404 ? false : null
    }
  }
  // Keep only readiness in this cache. In particular, Local Live's setup response includes its key.
  const read = async (mode: VoiceMode, path: string, timeout: number, usable: (body: unknown) => boolean) => ({
    mode,
    available: await check(path, timeout, usable)
  })
  const entry: CachedCheck = {
    expires: Infinity,
    result: Promise.all([
      read('gemini', withProfile(GEMINI_STATUS, profile), 12_000, body => geminiAvailability(body).ok),
      read('qwen', withProfile(QWEN_STATUS, profile), 12_000, body => qwenAvailability(body).ok),
      read('gpt', withProfile(GPT_STATUS, profile), 12_000, body => gptAvailability(body, billing).ok),
      read('grok', withProfile(GROK_STATUS, profile), 30_000, body => grokAvailability(body).ok),
      read('local', localPath, 30_000, body => (body as { available?: unknown }).available === true)
    ]).then(results => {
      const snapshot: ChoiceSnapshot = {
        modes: ['classic', ...results.filter(result => result.available === true).map(result => result.mode)],
        checking: false,
        failed: results.some(result => result.available === null)
      }
      entry.snapshot = snapshot
      entry.expires = Date.now() + (snapshot.failed ? retryAfterMs : checkedForMs)
      return snapshot
    })
  }
  checks.set(key, entry)
  return entry
}

/**
 * Prefetch when a dashboard connects or the profile or billing changes. Opening the picker
 * refreshes expired results without discarding the choices for that same dashboard and profile.
 */
export function useVoiceModeChoices(host: string | undefined, profile?: string, billing = gptLiveBilling()): VoiceModeChoices {
  const [refreshes, setRefreshes] = useState(0)
  const [reported, setReported] = useState<{ key: string; snapshot: ChoiceSnapshot } | null>(null)
  const scope = profile === 'default' ? undefined : profile
  const localPath = dashboardProfilePath(LOCAL_STATUS, scope)
  const key = JSON.stringify([host, scope, billing, localPath])

  useEffect(() => {
    if (!host) return
    let live = true
    const entry = checkModes(key, host, scope, billing, localPath)
    setReported(previous => ({
      key,
      snapshot: entry.snapshot ?? { ...(previous?.key === key ? previous.snapshot : classicOnly), checking: true, failed: false }
    }))
    void entry.result.then(snapshot => {
      if (live) setReported({ key, snapshot })
    })
    return () => {
      live = false
    }
  }, [key, host, scope, billing, localPath, refreshes])

  return {
    ...(reported?.key === key ? reported.snapshot : classicOnly),
    refresh: () => setRefreshes(refreshes => refreshes + 1)
  }
}

export function voiceModeCheckMessage({ checking, failed }: ChoiceSnapshot): string | null {
  if (checking) return t('Checking…')
  return failed ? t("Couldn't check some live voice modes.") : null
}

/** The available modes plus the current one, so a picker never hides the mode
 * a call takes, in the order Settings and the header show them. */
export function modesWithCurrent(modes: readonly VoiceMode[], current: VoiceMode): VoiceMode[] {
  return VOICE_MODES.filter(mode => mode === current || modes.includes(mode))
}
