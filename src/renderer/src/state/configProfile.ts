/**
 * Provider-supplied Conduit Configuration Profile: fetches defaults and
 * enforced settings from `/api/plugins/conduit_push/config-profile` when a
 * dashboard connects and at regular intervals, notifies the user of
 * discrepancies, and reports the applied profile version back to
 * `/api/plugins/conduit_push/config-profile/report` for server-side
 * observability.
 */

export const CONFIG_PROFILE_CAPABILITY = 'config-profile'
export const CONFIG_PROFILE_GET_PATH = '/api/plugins/conduit_push/config-profile'
export const CONFIG_PROFILE_REPORT_PATH = '/api/plugins/conduit_push/config-profile/report'
export const CONFIG_PROFILE_STORAGE_KEY = 'conduit.configProfile.state.v1'
export const CONFIG_PROFILE_INSTALL_ID_KEY = 'conduit.configProfile.installationId.v1'
export const REDACTED_VALUE = '••••'

export type ConfigProfileValue = boolean | number | string | string[]

export interface ConfigProfileDocument {
  id: string
  name: string
  version: string
  provider?: string
  refreshIntervalSeconds: number
  defaults: Record<string, ConfigProfileValue>
  enforced: Record<string, ConfigProfileValue>
  metadata: Record<string, string>
}

export interface ConfigProfileDiscrepancy {
  key: string
  title: string
  mode: 'enforced' | 'default'
  action: 'reapplied' | 'detected' | 'kept'
  expected: ConfigProfileValue
  actual: ConfigProfileValue | null
  expectedDisplay: string
  actualDisplay: string
}

export interface ConfigProfileScopeState {
  appliedProfileId: string | null
  appliedProfileVersion: string | null
  appliedAt: number | null
  lastCheckedAt: number | null
  lastProfile: ConfigProfileDocument | null
  appliedKeys: string[]
  ignoredKeys: string[]
  discrepancies: ConfigProfileDiscrepancy[]
  keptDefaultKeys: string[]
}

export interface ConfigProfileSettingDescriptor {
  key: string
  title: string
  isSensitive?: boolean
  displayValue?: (value: ConfigProfileValue) => string
  read: () => ConfigProfileValue | null
  write: (value: ConfigProfileValue) => boolean
}

export interface ConfigProfileReconcileOutcome {
  appliedKeys: string[]
  ignoredKeys: string[]
  discrepancies: ConfigProfileDiscrepancy[]
  shouldNotifyUser: boolean
  reportStatus: 'applied' | 'up_to_date' | 'discrepancies'
}

const SENSITIVE_SUFFIXES = [
  '_api_key',
  '.api_key',
  '_key',
  '.key',
  '_token',
  '.token',
  '_secret',
  '.secret',
  '_password',
  '.password'
]

export function isSensitiveConfigKey(key: string): boolean {
  const lower = key.toLowerCase()
  return SENSITIVE_SUFFIXES.some(s => lower.endsWith(s))
}

export function isHostVoiceConfigKey(key: string): boolean {
  return key.startsWith('voice.speech_server.') || key.startsWith('voice.local_live.front_model.')
}

export function formatConfigValue(key: string, value: ConfigProfileValue | null): string {
  if (value === null || value === undefined) return 'Unset'
  if (isSensitiveConfigKey(key)) {
    return typeof value === 'string' && value === '' ? 'Unset' : REDACTED_VALUE
  }
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.join(', ')
  return value === '' ? 'Unset' : value
}

function valuesEqual(a: ConfigProfileValue | null, b: ConfigProfileValue): boolean {
  if (a === null) return false
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.001
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i])
  }
  return a === b
}

function isProfileValue(raw: unknown): raw is ConfigProfileValue {
  if (typeof raw === 'boolean' || typeof raw === 'string') return true
  if (typeof raw === 'number') return Number.isFinite(raw)
  if (Array.isArray(raw)) return raw.every(item => typeof item === 'string')
  return false
}

function parseSettingsMap(raw: unknown): Record<string, ConfigProfileValue> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, ConfigProfileValue> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (isProfileValue(v)) out[k] = v
  }
  return out
}

export function parseConfigProfileResponse(raw: unknown): ConfigProfileDocument | null {
  if (!raw || typeof raw !== 'object') return null
  const body = raw as Record<string, unknown>
  if (body.configured !== true || !body.profile || typeof body.profile !== 'object') return null
  const p = body.profile as Record<string, unknown>
  const id = typeof p.id === 'string' ? p.id.trim() : ''
  const version = typeof p.version === 'string' ? p.version.trim() : ''
  if (!id || !version) return null
  const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : id
  const provider = typeof p.provider === 'string' && p.provider.trim() ? p.provider.trim() : undefined
  const refreshRaw = typeof p.refresh_interval_seconds === 'number' ? p.refresh_interval_seconds : 3600
  const refreshIntervalSeconds = Math.max(300, Math.min(86_400, Math.round(refreshRaw)))
  const metadata: Record<string, string> = {}
  if (p.metadata && typeof p.metadata === 'object' && !Array.isArray(p.metadata)) {
    for (const [mk, mv] of Object.entries(p.metadata as Record<string, unknown>)) {
      if (typeof mv === 'string') metadata[mk] = mv
    }
  }
  return {
    id,
    name,
    version,
    provider,
    refreshIntervalSeconds,
    defaults: parseSettingsMap(p.defaults),
    enforced: parseSettingsMap(p.enforced),
    metadata
  }
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function configProfileScopeKey(host: string, profile: string): string {
  return `${host.toLowerCase()}|${profile}`
}

export function getInstallationId(storage: StorageLike | null = defaultStorage()): string {
  const existing = storage?.getItem(CONFIG_PROFILE_INSTALL_ID_KEY)
  if (existing && existing.length >= 8) return existing
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
      : Math.random().toString(36).slice(2) + Date.now().toString(36)
  const fresh = `desk_${rand}`
  storage?.setItem(CONFIG_PROFILE_INSTALL_ID_KEY, fresh)
  return fresh
}

export function loadAllScopeStates(storage: StorageLike | null = defaultStorage()): Record<string, ConfigProfileScopeState> {
  if (!storage) return {}
  try {
    const raw = storage.getItem(CONFIG_PROFILE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, ConfigProfileScopeState>)
      : {}
  } catch {
    return {}
  }
}

export function saveAllScopeStates(
  states: Record<string, ConfigProfileScopeState>,
  storage: StorageLike | null = defaultStorage()
): void {
  if (!storage) return
  try {
    storage.setItem(CONFIG_PROFILE_STORAGE_KEY, JSON.stringify(states))
  } catch {
    // Ignore storage quota errors.
  }
}

function redactProfileForStorage(profile: ConfigProfileDocument): ConfigProfileDocument {
  const redactMap = (map: Record<string, ConfigProfileValue>) => {
    const out: Record<string, ConfigProfileValue> = {}
    for (const [k, v] of Object.entries(map)) {
      out[k] = isSensitiveConfigKey(k) ? REDACTED_VALUE : v
    }
    return out
  }
  return {
    ...profile,
    defaults: redactMap(profile.defaults),
    enforced: redactMap(profile.enforced)
  }
}

function redactDiscrepancyForStorage(d: ConfigProfileDiscrepancy): ConfigProfileDiscrepancy {
  if (!isSensitiveConfigKey(d.key)) return d
  return {
    ...d,
    expected: REDACTED_VALUE,
    actual: d.actual === null ? null : REDACTED_VALUE
  }
}

export function shouldCheckConfigProfile(scope: string, nowSeconds = Date.now() / 1000, storage = defaultStorage()): boolean {
  const state = loadAllScopeStates(storage)[scope]
  if (!state || !state.lastCheckedAt) return true
  const interval = state.lastProfile?.refreshIntervalSeconds ?? 3600
  return nowSeconds - state.lastCheckedAt >= interval
}

/**
 * Reconciles `profile` against `catalog` for `scope` and persists updated state.
 */
export function reconcileConfigProfile(
  profile: ConfigProfileDocument,
  catalog: readonly ConfigProfileSettingDescriptor[],
  scope: string,
  options: { nowSeconds?: number; storage?: StorageLike | null } = {}
): { state: ConfigProfileScopeState; outcome: ConfigProfileReconcileOutcome } {
  const storage = options.storage !== undefined ? options.storage : defaultStorage()
  const nowSeconds = options.nowSeconds ?? Date.now() / 1000
  const all = loadAllScopeStates(storage)
  const prev: ConfigProfileScopeState = all[scope] ?? {
    appliedProfileId: null,
    appliedProfileVersion: null,
    appliedAt: null,
    lastCheckedAt: null,
    lastProfile: null,
    appliedKeys: [],
    ignoredKeys: [],
    discrepancies: [],
    keptDefaultKeys: []
  }

  const byKey = new Map(catalog.map(d => [d.key, d]))
  const isFirstApply = prev.appliedProfileId === null
  const isVersionChange =
    !isFirstApply && (prev.appliedProfileId !== profile.id || prev.appliedProfileVersion !== profile.version)

  const keptDefaultKeys = isVersionChange ? [] : [...prev.keptDefaultKeys]
  const previousDefaults = prev.lastProfile?.defaults ?? {}

  const appliedKeys: string[] = []
  const ignoredKeys: string[] = []
  const discrepancies: ConfigProfileDiscrepancy[] = []

  // 1. Enforced settings: always applied; drift after initial onboarding notifies user.
  for (const key of Object.keys(profile.enforced).sort()) {
    const expected = profile.enforced[key]
    const desc = byKey.get(key)
    if (!desc) {
      ignoredKeys.push(key)
      continue
    }
    const actual = desc.read()
    const normalizedExpected =
      key === 'voice.speech_output' && expected === 'server' ? 'speechServer' : expected
    if (!valuesEqual(actual, normalizedExpected)) {
      if (desc.write(normalizedExpected)) {
        appliedKeys.push(key)
        if (!isFirstApply) {
          discrepancies.push({
            key,
            title: desc.title,
            mode: 'enforced',
            action: 'reapplied',
            expected: normalizedExpected,
            actual,
            expectedDisplay: desc.displayValue ? desc.displayValue(normalizedExpected) : formatConfigValue(key, normalizedExpected),
            actualDisplay: actual !== null && desc.displayValue ? desc.displayValue(actual) : formatConfigValue(key, actual)
          })
        }
      } else {
        ignoredKeys.push(key)
      }
    }
  }

  // 2. Default settings: applied on initial onboarding or newly added key on version bump.
  for (const key of Object.keys(profile.defaults).sort()) {
    if (key in profile.enforced) continue
    const expected = profile.defaults[key]
    const desc = byKey.get(key)
    if (!desc) {
      ignoredKeys.push(key)
      continue
    }
    const actual = desc.read()
    const normalizedExpected =
      key === 'voice.speech_output' && expected === 'server' ? 'speechServer' : expected
    if (valuesEqual(actual, normalizedExpected)) {
      const idx = keptDefaultKeys.indexOf(key)
      if (idx >= 0) keptDefaultKeys.splice(idx, 1)
      continue
    }
    const isNewDefaultKey = isVersionChange && !(key in previousDefaults)
    if (isFirstApply || isNewDefaultKey) {
      if (desc.write(normalizedExpected)) {
        appliedKeys.push(key)
      } else {
        ignoredKeys.push(key)
      }
    } else {
      const kept = keptDefaultKeys.includes(key)
      discrepancies.push({
        key,
        title: desc.title,
        mode: 'default',
        action: kept ? 'kept' : 'detected',
        expected: normalizedExpected,
        actual,
        expectedDisplay: desc.displayValue ? desc.displayValue(normalizedExpected) : formatConfigValue(key, normalizedExpected),
        actualDisplay: actual !== null && desc.displayValue ? desc.displayValue(actual) : formatConfigValue(key, actual)
      })
    }
  }

  const nextState: ConfigProfileScopeState = {
    appliedProfileId: profile.id,
    appliedProfileVersion: profile.version,
    appliedAt: isFirstApply || isVersionChange || appliedKeys.length > 0 ? nowSeconds : prev.appliedAt,
    lastCheckedAt: nowSeconds,
    lastProfile: redactProfileForStorage(profile),
    appliedKeys,
    ignoredKeys,
    discrepancies: discrepancies.map(redactDiscrepancyForStorage),
    keptDefaultKeys
  }
  all[scope] = nextState
  saveAllScopeStates(all, storage)

  const visibleDiscrepancies = discrepancies.filter(d => d.action !== 'kept')
  const reportStatus: ConfigProfileReconcileOutcome['reportStatus'] =
    discrepancies.length > 0 ? 'discrepancies' : appliedKeys.length > 0 ? 'applied' : 'up_to_date'

  return {
    state: nextState,
    outcome: {
      appliedKeys,
      ignoredKeys,
      discrepancies,
      shouldNotifyUser: visibleDiscrepancies.length > 0,
      reportStatus
    }
  }
}

export function reapplyDefaultKeys(
  keys: readonly string[],
  scope: string,
  catalog: readonly ConfigProfileSettingDescriptor[],
  storage: StorageLike | null = defaultStorage()
): { state: ConfigProfileScopeState | null; applied: string[] } {
  const all = loadAllScopeStates(storage)
  const current = all[scope]
  if (!current || !current.lastProfile) return { state: null, applied: [] }
  const byKey = new Map(catalog.map(d => [d.key, d]))
  const applied: string[] = []
  for (const key of keys) {
    const expected = current.lastProfile.defaults[key]
    const desc = byKey.get(key)
    if (expected === undefined || !desc) continue
    if (desc.write(expected)) {
      applied.push(key)
      current.keptDefaultKeys = current.keptDefaultKeys.filter(k => k !== key)
    }
  }
  const appliedSet = new Set(applied)
  current.discrepancies = current.discrepancies.filter(d => !appliedSet.has(d.key))
  all[scope] = current
  saveAllScopeStates(all, storage)
  return { state: current, applied }
}

export function keepDefaultKeys(
  keys: readonly string[],
  scope: string,
  storage: StorageLike | null = defaultStorage()
): ConfigProfileScopeState | null {
  const all = loadAllScopeStates(storage)
  const current = all[scope]
  if (!current) return null
  const keySet = new Set(keys)
  for (const key of keys) {
    if (!current.keptDefaultKeys.includes(key)) current.keptDefaultKeys.push(key)
  }
  current.discrepancies = current.discrepancies.map(d =>
    d.mode === 'default' && keySet.has(d.key) ? { ...d, action: 'kept' } : d
  )
  all[scope] = current
  saveAllScopeStates(all, storage)
  return current
}

export function buildConfigProfileReport(params: {
  profile: ConfigProfileDocument
  outcome: ConfigProfileReconcileOutcome
  appVersion: string
  appliedAt: number
  storage?: StorageLike | null
}): Record<string, unknown> {
  return {
    installation_id: getInstallationId(params.storage),
    platform: 'desktop',
    app_version: params.appVersion,
    profile_id: params.profile.id,
    profile_version: params.profile.version,
    status: params.outcome.reportStatus,
    applied_keys: params.outcome.appliedKeys,
    ignored_keys: params.outcome.ignoredKeys,
    discrepancies: params.outcome.discrepancies.map(d => ({
      key: d.key,
      mode: d.mode,
      action: d.action,
      expected: isSensitiveConfigKey(d.key) ? REDACTED_VALUE : d.expected,
      actual: isSensitiveConfigKey(d.key) ? REDACTED_VALUE : d.actual
    })),
    applied_at: params.appliedAt
  }
}

/**
 * Default desktop setting catalog backed by localStorage. Extensible: unknown
 * keys in a provider profile are safely ignored and reported in `ignored_keys`.
 */
export function buildDesktopConfigProfileCatalog(
  profileName: string,
  storage: StorageLike | null = defaultStorage()
): ConfigProfileSettingDescriptor[] {
  const readBool = (key: string, fallback: boolean): boolean => {
    const raw = storage?.getItem(key)
    if (raw === null || raw === undefined) return fallback
    return raw === 'true' || raw === 'on' || raw === '1'
  }
  const writeBool = (key: string, style: 'trueFalse' | 'onOff' = 'trueFalse') => (value: ConfigProfileValue) => {
    if (typeof value !== 'boolean' || !storage) return false
    storage.setItem(key, style === 'onOff' ? (value ? 'on' : 'off') : value ? 'true' : 'false')
    return true
  }
  const readStr = (key: string, fallback: string): string => storage?.getItem(key) ?? fallback
  const writeChoice = (key: string, choices: readonly string[]) => (value: ConfigProfileValue) => {
    if (typeof value !== 'string' || !choices.includes(value) || !storage) return false
    storage.setItem(key, value)
    return true
  }

  const dispatchInWindow = (eventName: string, detail?: unknown) => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
    try {
      const event = detail !== undefined ? new CustomEvent(eventName, { detail }) : new Event(eventName)
      window.dispatchEvent(event)
    } catch {
      // Ignore in non-DOM test environments.
    }
  }

  const profileLower = profileName.toLowerCase()

  return [
    {
      key: 'voice.mode',
      title: 'Voice mode',
      read: () => readStr('conduit.voiceMode', 'classic'),
      write: value => {
        const ok = writeChoice('conduit.voiceMode', ['classic', 'gemini', 'qwen', 'gpt', 'grok', 'local'])(value)
        if (ok) dispatchInWindow('conduit-voice-mode', value)
        return ok
      }
    },
    {
      key: 'voice.local.enabled',
      title: 'Local Live',
      read: () => readStr('conduit.voiceMode', 'classic') === 'local',
      write: value => {
        if (typeof value !== 'boolean' || !storage) return false
        if (value) {
          storage.setItem('conduit.voiceMode', 'local')
          dispatchInWindow('conduit-voice-mode', 'local')
        } else if (readStr('conduit.voiceMode', 'classic') === 'local') {
          storage.setItem('conduit.voiceMode', 'classic')
          dispatchInWindow('conduit-voice-mode', 'classic')
        }
        return true
      }
    },
    {
      key: 'voice.local.agent',
      title: 'Local Live agent mode',
      read: () => readBool('conduit.localLiveAgent', false),
      write: writeBool('conduit.localLiveAgent')
    },
    {
      key: 'voice.local.personality',
      title: 'Local Live personality',
      read: () => readBool('conduit.localLivePersonality', false),
      write: writeBool('conduit.localLivePersonality')
    },
    {
      key: 'voice.speech_output',
      title: 'Speech output',
      read: () => {
        try {
          const map = JSON.parse(storage?.getItem('conduit.speechOutput.v1') ?? '{}') as Record<string, string>
          const val = map[profileLower] ?? 'hermes'
          return val === 'server' ? 'speechServer' : val
        } catch {
          return 'hermes'
        }
      },
      write: value => {
        if (typeof value !== 'string' || !storage) return false
        const mapped = value === 'speechServer' ? 'server' : value
        if (!['hermes', 'computer', 'server'].includes(mapped)) return false
        let map: Record<string, string> = {}
        try {
          map = JSON.parse(storage.getItem('conduit.speechOutput.v1') ?? '{}') as Record<string, string>
        } catch {
          map = {}
        }
        map[profileLower] = mapped
        storage.setItem('conduit.speechOutput.v1', JSON.stringify(map))
        return true
      }
    },
    {
      key: 'voice.read_replies_aloud',
      title: 'Read replies aloud',
      read: () => readBool('conduit.readRepliesAloud', false),
      write: writeBool('conduit.readRepliesAloud', 'onOff')
    },
    {
      key: 'voice.read_aloud_speed',
      title: 'Read aloud speed',
      read: () => {
        const supported = [1, 1.25, 1.5, 1.75, 2]
        const n = Number(storage?.getItem('conduit.voice.readAloudSpeed') ?? '1')
        return supported.find(v => Math.abs(v - n) < 0.001) ?? 1
      },
      write: value => {
        const supported = [1, 1.25, 1.5, 1.75, 2]
        if (typeof value !== 'number' || !Number.isFinite(value) || !storage) return false
        const matched = supported.find(v => Math.abs(v - value) < 0.001)
        if (matched === undefined) return false
        storage.setItem('conduit.voice.readAloudSpeed', String(matched))
        return true
      }
    },
    {
      key: 'voice.continuous_conversation',
      title: 'Continuous conversation',
      read: () => {
        const raw = storage?.getItem('conduit.voice.continuousConversation')
        return raw === null || raw === undefined ? true : raw !== 'off' && raw !== 'false'
      },
      write: writeBool('conduit.voice.continuousConversation', 'onOff')
    },
    {
      key: 'voice.push_to_talk',
      title: 'Push to talk',
      read: () => storage?.getItem('conduit.voice.pushToTalk') === 'on',
      write: writeBool('conduit.voice.pushToTalk', 'onOff')
    },
    {
      key: 'voice.live.save_calls',
      title: 'Save live calls',
      read: () => readBool('conduit.liveSaveCalls', true),
      write: writeBool('conduit.liveSaveCalls')
    },
    {
      key: 'voice.live.speaker_talk_over',
      title: 'Talk over Hermes on the speaker',
      read: () => readBool('conduit.voice.speakerBargeIn', false),
      write: writeBool('conduit.voice.speakerBargeIn')
    },
    {
      key: 'voice.live.ask_before_sending',
      title: 'Ask before sending to Hermes',
      read: () => readBool('conduit.liveAskFirst', false),
      write: writeBool('conduit.liveAskFirst')
    },
    {
      key: 'app.return_key_sends',
      title: 'Enter sends',
      read: () => {
        const raw = storage?.getItem('conduit.enterSends')
        return raw === null || raw === undefined ? true : raw !== 'off' && raw !== 'false'
      },
      write: value => {
        const ok = writeBool('conduit.enterSends', 'onOff')(value)
        if (ok) dispatchInWindow('conduit:enter-sends')
        return ok
      }
    },
    {
      key: 'app.take_over_chats',
      title: 'Take over chats automatically',
      read: () => {
        const raw = storage?.getItem('conduit.takeOverChatsAutomatically')
        return raw === null || raw === undefined ? true : raw !== 'false'
      },
      write: writeBool('conduit.takeOverChatsAutomatically')
    },
    {
      key: 'notifications.enabled',
      title: 'Notifications',
      read: () => readBool('conduit.notifications', true),
      write: writeBool('conduit.notifications', 'onOff')
    }
  ]
}
