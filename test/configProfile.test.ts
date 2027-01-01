import { describe, expect, it } from 'vitest'
import { connectLink, isConnectUrl, linkUrl } from '../src/shared/linkUrls'
import {
  buildConfigProfileReport,
  buildDesktopConfigProfileCatalog,
  configProfileScopeKey,
  isSensitiveConfigKey,
  keepDefaultKeys,
  parseConfigProfileResponse,
  reapplyDefaultKeys,
  reconcileConfigProfile,
  REDACTED_VALUE,
  shouldCheckConfigProfile,
  type StorageLike
} from '../src/renderer/src/state/configProfile'

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

describe('conduit://connect links', () => {
  it('accepts valid farm connect links and rejects invalid ones', () => {
    const raw = 'conduit://connect?url=https%3A%2F%2Falice.hermes.svc.home.malaiwah.com%2F&name=Alice'
    expect(isConnectUrl(raw)).toBe(true)
    expect(linkUrl(raw)).toBe(raw)
    expect(connectLink(raw)).toEqual({
      url: 'https://alice.hermes.svc.home.malaiwah.com/',
      name: 'Alice'
    })
    expect(connectLink('conduit://connect?url=javascript:alert(1)')).toBeNull()
    expect(connectLink('conduit://connect?url=https://a.test&url=https://b.test')).toBeNull()
  })
})

describe('Configuration Profile reconciliation', () => {
  it('applies defaults and enforced settings on first onboarding and ignores unknown keys', () => {
    const storage = new MemoryStorage()
    storage.setItem('conduit.localLiveAgent', 'true')
    storage.setItem('conduit.takeOverChatsAutomatically', 'false')
    const scope = configProfileScopeKey('https://alice.hermes.svc', 'default')
    const catalog = buildDesktopConfigProfileCatalog('default', storage)

    const doc = parseConfigProfileResponse({
      ok: true,
      configured: true,
      profile: {
        id: 'farm-default',
        name: 'Hermes Farm',
        version: '1.0',
        provider: 'farm',
        refresh_interval_seconds: 1800,
        defaults: {
          'voice.mode': 'local',
          'app.take_over_chats': true,
          'ios.only_setting': true
        },
        enforced: {
          'voice.speech_output': 'speechServer',
          'voice.local.agent': false
        }
      }
    })
    expect(doc).not.toBeNull()

    const { state, outcome } = reconcileConfigProfile(doc!, catalog, scope, {
      nowSeconds: 1000,
      storage
    })
    expect(storage.getItem('conduit.voiceMode')).toBe('local')
    expect(storage.getItem('conduit.takeOverChatsAutomatically')).toBe('true')
    expect(storage.getItem('conduit.localLiveAgent')).toBe('false')
    expect(JSON.parse(storage.getItem('conduit.speechOutput.v1')!)).toEqual({ default: 'server' })
    expect(outcome.ignoredKeys).toEqual(['ios.only_setting'])
    expect(outcome.discrepancies).toEqual([])
    expect(outcome.shouldNotifyUser).toBe(false)
    expect(outcome.reportStatus).toBe('applied')
    expect(state.appliedProfileVersion).toBe('1.0')
    expect(shouldCheckConfigProfile(scope, 1500, storage)).toBe(false)
    expect(shouldCheckConfigProfile(scope, 2900, storage)).toBe(true)
  })

  it('re-applies enforced drift, detects default drift, and lets the user keep or re-apply defaults', () => {
    const storage = new MemoryStorage()
    const scope = configProfileScopeKey('https://alice.hermes.svc', 'default')
    const catalog = buildDesktopConfigProfileCatalog('default', storage)
    const doc = parseConfigProfileResponse({
      ok: true,
      configured: true,
      profile: {
        id: 'farm-default',
        name: 'Hermes Farm',
        version: '1.0',
        defaults: { 'voice.mode': 'local' },
        enforced: { 'voice.speech_output': 'speechServer' }
      }
    })!

    reconcileConfigProfile(doc, catalog, scope, { nowSeconds: 1000, storage })

    // User changes both settings locally
    storage.setItem('conduit.voiceMode', 'classic')
    storage.setItem('conduit.speechOutput.v1', JSON.stringify({ default: 'hermes' }))

    const { outcome } = reconcileConfigProfile(doc, catalog, scope, { nowSeconds: 5000, storage })
    expect(JSON.parse(storage.getItem('conduit.speechOutput.v1')!)).toEqual({ default: 'server' })
    expect(storage.getItem('conduit.voiceMode')).toBe('classic')
    expect(outcome.shouldNotifyUser).toBe(true)
    expect(outcome.reportStatus).toBe('discrepancies')
    expect(outcome.discrepancies).toHaveLength(2)
    expect(outcome.discrepancies.find(d => d.key === 'voice.speech_output')?.action).toBe('reapplied')
    expect(outcome.discrepancies.find(d => d.key === 'voice.mode')?.action).toBe('detected')

    // Keep mine suppresses banner on next check
    keepDefaultKeys(['voice.mode'], scope, storage)
    const afterKeep = reconcileConfigProfile(doc, catalog, scope, { nowSeconds: 9000, storage })
    expect(afterKeep.outcome.shouldNotifyUser).toBe(false)

    // Re-apply default restores value
    const { applied } = reapplyDefaultKeys(['voice.mode'], scope, catalog, storage)
    expect(applied).toEqual(['voice.mode'])
    expect(storage.getItem('conduit.voiceMode')).toBe('local')
  })

  it('redacts sensitive keys in client status reports', () => {
    const storage = new MemoryStorage()
    expect(isSensitiveConfigKey('voice.local_live.front_model.api_key')).toBe(true)
    expect(isSensitiveConfigKey('voice.mode')).toBe(false)

    const report = buildConfigProfileReport({
      profile: {
        id: 'farm-default',
        name: 'Farm',
        version: '2',
        refreshIntervalSeconds: 3600,
        defaults: {},
        enforced: {},
        metadata: {}
      },
      outcome: {
        appliedKeys: [],
        ignoredKeys: [],
        shouldNotifyUser: true,
        reportStatus: 'discrepancies',
        discrepancies: [
          {
            key: 'voice.local_live.front_model.api_key',
            title: 'API key',
            mode: 'default',
            action: 'detected',
            expected: 'secret-new',
            actual: 'secret-old',
            expectedDisplay: REDACTED_VALUE,
            actualDisplay: REDACTED_VALUE
          }
        ]
      },
      appVersion: '1.2.6',
      appliedAt: 1000,
      storage
    })

    const discrepancies = report.discrepancies as Array<Record<string, unknown>>
    expect(discrepancies[0].expected).toBe(REDACTED_VALUE)
    expect(discrepancies[0].actual).toBe(REDACTED_VALUE)
    expect(report.platform).toBe('desktop')
    expect(report.profile_version).toBe('2')
  })

  it('writes app-native on/off conventions and surfaces rejected values in ignoredKeys', () => {
    const storage = new MemoryStorage()
    const scope = configProfileScopeKey('https://alice.hermes.svc', 'default')
    const catalog = buildDesktopConfigProfileCatalog('default', storage)

    const doc = parseConfigProfileResponse({
      ok: true,
      configured: true,
      profile: {
        id: 'farm-default',
        name: 'Farm',
        version: '3',
        defaults: {
          'voice.push_to_talk': true,
          'voice.continuous_conversation': false,
          'app.return_key_sends': false,
          'app.take_over_chats': false,
          'voice.local.personality': true
        },
        enforced: {
          'voice.speech_output': 'server',
          'voice.read_aloud_speed': 3.5
        }
      }
    })!

    const { outcome } = reconcileConfigProfile(doc, catalog, scope, { nowSeconds: 1000, storage })
    expect(storage.getItem('conduit.voice.pushToTalk')).toBe('on')
    expect(storage.getItem('conduit.voice.continuousConversation')).toBe('off')
    expect(storage.getItem('conduit.enterSends')).toBe('off')
    expect(storage.getItem('conduit.takeOverChatsAutomatically')).toBe('false')
    expect(storage.getItem('conduit.localLivePersonality')).toBe('true')
    expect(outcome.ignoredKeys).toContain('voice.read_aloud_speed')

    // Re-checking enforced 'server' speech_output does not loop as a discrepancy
    const second = reconcileConfigProfile(doc, catalog, scope, { nowSeconds: 5000, storage })
    expect(second.outcome.discrepancies).toEqual([])
  })
})
