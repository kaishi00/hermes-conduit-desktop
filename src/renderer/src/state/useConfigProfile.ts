import { useCallback, useEffect, useRef, useState } from 'react'
import { gateway } from '../gateway'
import {
  buildConfigProfileReport,
  buildDesktopConfigProfileCatalog,
  CONFIG_PROFILE_CAPABILITY,
  CONFIG_PROFILE_GET_PATH,
  CONFIG_PROFILE_REPORT_PATH,
  configProfileScopeKey,
  isHostVoiceConfigKey,
  keepDefaultKeys,
  loadAllScopeStates,
  parseConfigProfileResponse,
  reapplyDefaultKeys,
  reconcileConfigProfile,
  shouldCheckConfigProfile,
  type ConfigProfileDocument,
  type ConfigProfileScopeState
} from './configProfile'

const SPEECH_PREFIX = 'voice.speech_server.'
const FRONT_MODEL_PREFIX = 'voice.local_live.front_model.'

function hasHostVoiceKeys(doc: ConfigProfileDocument): boolean {
  return (
    Object.keys(doc.enforced).some(isHostVoiceConfigKey) ||
    Object.keys(doc.defaults).some(isHostVoiceConfigKey)
  )
}

async function applyHostVoiceKeys(
  doc: ConfigProfileDocument,
  isFirstApply: boolean
): Promise<string[]> {
  try {
    const cfg = (await gateway.http('GET', '/api/config')) as Record<string, unknown>
    const voice = (cfg?.voice && typeof cfg.voice === 'object' ? cfg.voice : {}) as Record<string, unknown>
    const currentSpeech = (
      voice.speech_server && typeof voice.speech_server === 'object' ? voice.speech_server : {}
    ) as Record<string, unknown>
    const currentLocalLive = (
      voice.local_live && typeof voice.local_live === 'object' ? voice.local_live : {}
    ) as Record<string, unknown>
    const currentFront = (
      currentLocalLive.front_model && typeof currentLocalLive.front_model === 'object'
        ? currentLocalLive.front_model
        : {}
    ) as Record<string, unknown>

    const speechPatch: Record<string, unknown> = {}
    const frontPatch: Record<string, unknown> = {}
    const applied: string[] = []

    const consider = (key: string, value: unknown, enforced: boolean) => {
      if (key.startsWith(SPEECH_PREFIX)) {
        const field = key.slice(SPEECH_PREFIX.length)
        if (!field) return
        if ((enforced || isFirstApply) && currentSpeech[field] !== value) {
          speechPatch[field] = value
          applied.push(key)
        }
      } else if (key.startsWith(FRONT_MODEL_PREFIX)) {
        const field = key.slice(FRONT_MODEL_PREFIX.length)
        if (!field) return
        if ((enforced || isFirstApply) && currentFront[field] !== value) {
          frontPatch[field] = value
          applied.push(key)
        }
      }
    }

    for (const [k, v] of Object.entries(doc.defaults)) {
      if (isHostVoiceConfigKey(k)) consider(k, v, false)
    }
    for (const [k, v] of Object.entries(doc.enforced)) {
      if (isHostVoiceConfigKey(k)) consider(k, v, true)
    }

    if (Object.keys(speechPatch).length === 0 && Object.keys(frontPatch).length === 0) return []
    const voicePatch: Record<string, unknown> = {}
    if (Object.keys(speechPatch).length > 0) voicePatch.speech_server = speechPatch
    if (Object.keys(frontPatch).length > 0) voicePatch.local_live = { front_model: frontPatch }
    await gateway.http('PUT', '/api/config', { config: { voice: voicePatch } })
    return applied
  } catch {
    return []
  }
}

export function useConfigProfile(
  connected: boolean,
  host: string,
  profileName: string,
  capabilities: readonly string[]
) {
  const supported = capabilities.includes(CONFIG_PROFILE_CAPABILITY)
  const scope = host ? configProfileScopeKey(host, profileName || 'default') : ''
  const [state, setState] = useState<ConfigProfileScopeState | null>(() =>
    scope ? loadAllScopeStates()[scope] ?? null : null
  )
  const [dismissed, setDismissed] = useState(false)
  const [checking, setChecking] = useState(false)
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const genRef = useRef(0)

  useEffect(() => {
    setState(scope ? loadAllScopeStates()[scope] ?? null : null)
    setDismissed(false)
  }, [scope])

  const sync = useCallback(
    async (force: boolean) => {
      if (!connected || !supported || !scope) return
      if (!force && !shouldCheckConfigProfile(scope)) return
      const gen = ++genRef.current
      setChecking(true)
      try {
        const raw = await gateway.http('GET', CONFIG_PROFILE_GET_PATH)
        if (scopeRef.current !== scope || genRef.current !== gen) return
        const doc = parseConfigProfileResponse(raw)
        if (!doc) {
          setState(prev => (prev ? { ...prev, lastProfile: null, discrepancies: [] } : null))
          return
        }

        const prevState = loadAllScopeStates()[scope]
        const isFirstApply = !prevState?.appliedProfileId
        const hostApplied = hasHostVoiceKeys(doc) ? await applyHostVoiceKeys(doc, isFirstApply) : []
        if (scopeRef.current !== scope || genRef.current !== gen) return

        const catalog = buildDesktopConfigProfileCatalog(profileName || 'default')
        const { state: nextState, outcome } = reconcileConfigProfile(doc, catalog, scope)
        setState(nextState)
        if (outcome.shouldNotifyUser) setDismissed(false)

        const hostAppliedSet = new Set(hostApplied)
        const mergedOutcome = {
          ...outcome,
          appliedKeys: Array.from(new Set([...outcome.appliedKeys, ...hostApplied])).sort(),
          ignoredKeys: outcome.ignoredKeys.filter(k => !hostAppliedSet.has(k) && !isHostVoiceConfigKey(k))
        }
        const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''
        const report = buildConfigProfileReport({
          profile: doc,
          outcome: mergedOutcome,
          appVersion,
          appliedAt: nextState.appliedAt ?? Date.now() / 1000
        })
        await gateway.http('POST', CONFIG_PROFILE_REPORT_PATH, report).catch(() => undefined)
      } catch {
        // Silent on transient transport error; next scheduled check retries.
      } finally {
        if (genRef.current === gen) setChecking(false)
      }
    },
    [connected, supported, scope, profileName]
  )

  // Initial sync on connect / dashboard switch.
  useEffect(() => {
    if (!connected || !supported || !scope) return
    void sync(true)
  }, [connected, supported, scope, sync])

  // Regular interval re-check while connected and window visible.
  useEffect(() => {
    if (!connected || !supported || !scope) return
    const intervalMs = Math.max(300, Math.min(86_400, state?.lastProfile?.refreshIntervalSeconds ?? 3600)) * 1000
    const timer = window.setInterval(() => {
      if (!document.hidden) void sync(false)
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [connected, supported, scope, state?.lastProfile?.refreshIntervalSeconds, sync])

  const reapplyDefaults = useCallback(
    (keys: string[]) => {
      if (!scope) return
      const catalog = buildDesktopConfigProfileCatalog(profileName || 'default')
      const { state: next } = reapplyDefaultKeys(keys, scope, catalog)
      if (next) setState({ ...next })
      void sync(true)
    },
    [scope, profileName, sync]
  )

  const keepDefaults = useCallback(
    (keys: string[]) => {
      if (!scope) return
      const next = keepDefaultKeys(keys, scope)
      if (next) setState({ ...next })
      void sync(true)
    },
    [scope, sync]
  )

  const dismiss = useCallback(() => setDismissed(true), [])
  const checkNow = useCallback(() => void sync(true), [sync])

  return { state, dismissed, checking, dismiss, checkNow, reapplyDefaults, keepDefaults }
}
