import { describe, expect, it } from 'vitest'
import {
  BOT_PIN_MS,
  USER_PIN_MS,
  VAULT_CHANGED,
  VAULT_INTERRUPTED,
  VAULT_PAGE_FAILED,
  VAULT_PAUSED,
  VaultPins,
  fillOutcome,
  loginsFor,
  pageOrigin,
  vaultRequest,
  type VaultDocument
} from '../src/main/sharedBrowserVault'

const bot = { host: 'https://hermes.example', sessionId: 'chat-1' }
const user = { host: 'https://hermes.example', sessionId: '' }
const KEY = 'https://hermes.example\u001fwork'

function rig() {
  let now = 1000
  /** The document on screen in the browser. */
  let onScreen = 7
  const ran: string[] = []
  const page = (document = 7): VaultDocument => ({
    tabId: 'tab-1',
    document,
    run: async code => {
      ran.push(code)
      return { filled: 2 }
    }
  })
  const pins = new VaultPins({ shows: (_key, pinned) => pinned.document === onScreen, now: () => now })
  return { pins, page, ran, moveTo: (document: number) => (onScreen = document), pass: (ms: number) => (now += ms) }
}

describe('a vault request', () => {
  it('is an open, an evaluate with its target and script, or a close with its target', () => {
    expect(vaultRequest({ action: 'vault', vault: { operation: 'open' } })).toEqual({ operation: 'open', target: '', expression: '' })
    expect(vaultRequest({ vault: { operation: 'evaluate', target: 't', expression: 'x()' } })).toEqual({ operation: 'evaluate', target: 't', expression: 'x()' })
    expect(vaultRequest({ vault: { operation: 'close', target: 't' } })).toEqual({ operation: 'close', target: 't', expression: '' })
  })

  it('is refused when it names no target, no script or another operation', () => {
    expect(vaultRequest({ vault: { operation: 'evaluate', target: 't' } })).toBeNull()
    expect(vaultRequest({ vault: { operation: 'evaluate', expression: 'x()' } })).toBeNull()
    expect(vaultRequest({ vault: { operation: 'close' } })).toBeNull()
    expect(vaultRequest({ vault: { operation: 'read', target: 't' } })).toBeNull()
    expect(vaultRequest({})).toBeNull()
  })
})

describe('a pinned page', () => {
  it('runs Hermes’ script in the document it was pinned to', async () => {
    const { pins, page, ran } = rig()
    const target = pins.open(bot, KEY, page(), BOT_PIN_MS)
    expect(await pins.evaluate(bot, target, 'fill()', () => null)).toEqual({ success: true, result: { filled: 2 } })
    expect(ran).toEqual(['fill()'])
  })

  it('answers null for a script that returns nothing', async () => {
    const { pins } = rig()
    const target = pins.open(bot, KEY, { tabId: 'tab-1', document: 7, run: async () => undefined }, BOT_PIN_MS)
    expect(await pins.evaluate(bot, target, 'stamp()', () => null)).toEqual({ success: true, result: null })
  })

  it('refuses once the page moved on, and runs nothing', async () => {
    const { pins, page, ran, moveTo } = rig()
    const target = pins.open(bot, KEY, page(), BOT_PIN_MS)
    moveTo(8)
    expect(await pins.evaluate(bot, target, 'fill()', () => null)).toEqual({ success: false, error: VAULT_CHANGED })
    expect(ran).toEqual([])
  })

  it('says the page changed when it moved on while the script ran', async () => {
    const { pins, moveTo } = rig()
    const target = pins.open(bot, KEY, { tabId: 'tab-1', document: 7, run: async () => (moveTo(8), 'done') }, BOT_PIN_MS)
    expect(await pins.evaluate(bot, target, 'fill()', () => null)).toEqual({ success: false, error: VAULT_CHANGED })
  })

  it('is declined for another chat, another dashboard or a target nobody pinned', async () => {
    const { pins, page, ran } = rig()
    const target = pins.open(bot, KEY, page(), BOT_PIN_MS)
    expect(await pins.evaluate({ ...bot, sessionId: 'chat-2' }, target, 'fill()', () => null)).toBeNull()
    expect(await pins.evaluate({ ...bot, host: 'https://other.example' }, target, 'fill()', () => null)).toBeNull()
    expect(await pins.evaluate(user, target, 'fill()', () => null)).toBeNull()
    expect(await pins.evaluate(bot, 'made-up', 'fill()', () => null)).toBeNull()
    expect(pins.close({ ...bot, sessionId: 'chat-2' }, target)).toBeNull()
    expect(ran).toEqual([])
  })

  it('answers the user’s own fill with no chat, by its target alone', async () => {
    const { pins, page } = rig()
    const target = pins.open(user, KEY, page(), USER_PIN_MS)
    expect(await pins.evaluate(user, target, 'fill()', () => null)).toEqual({ success: true, result: { filled: 2 } })
    expect(await pins.evaluate(bot, target, 'fill()', () => null)).toBeNull()
  })

  it('doesn’t run for a paused bot or a stopped request', async () => {
    const { pins, page, ran } = rig()
    const target = pins.open(bot, KEY, page(), BOT_PIN_MS)
    expect(await pins.evaluate(bot, target, 'fill()', () => VAULT_PAUSED)).toEqual({ success: false, error: VAULT_PAUSED })
    const stop = new AbortController()
    stop.abort()
    expect(await pins.evaluate(bot, target, 'fill()', () => null, stop.signal)).toEqual({ success: false, error: VAULT_INTERRUPTED })
    expect(ran).toEqual([])
  })

  it('answers a page’s error with fixed words, never the error', async () => {
    const { pins } = rig()
    const target = pins.open(bot, KEY, { tabId: 'tab-1', document: 7, run: async () => Promise.reject(new Error('hunter2 is not defined')) }, BOT_PIN_MS)
    const got = await pins.evaluate(bot, target, 'fill("hunter2")', () => null)
    expect(got).toEqual({ success: false, error: VAULT_PAGE_FAILED })
    expect(JSON.stringify(got)).not.toContain('hunter2')
  })

  it('is let go by a close, and after its time', async () => {
    const { pins, page, pass } = rig()
    const closed = pins.open(bot, KEY, page(), BOT_PIN_MS)
    expect(pins.close(bot, closed)).toEqual({ success: true })
    expect(await pins.evaluate(bot, closed, 'fill()', () => null)).toBeNull()
    const old = pins.open(user, KEY, page(), USER_PIN_MS)
    pass(USER_PIN_MS + 1)
    expect(await pins.evaluate(user, old, 'fill()', () => null)).toBeNull()
  })

  it('keeps no more than sixteen pins: the oldest goes', () => {
    const { pins, page } = rig()
    const first = pins.open(bot, KEY, page(), BOT_PIN_MS)
    for (let i = 0; i < 16; i++) pins.open(bot, KEY, page(), BOT_PIN_MS)
    expect(pins.keyOf(bot, first)).toBeNull()
  })

  it('names its browser to its asker only', () => {
    const { pins, page } = rig()
    const target = pins.open(bot, KEY, page(), BOT_PIN_MS)
    expect(pins.keyOf(bot, target)).toBe(KEY)
    expect(pins.keyOf(user, target)).toBeNull()
    pins.forget(target)
    expect(pins.keyOf(bot, target)).toBeNull()
  })
})

describe('the sign-ins for a page', () => {
  const listed = {
    items: [
      { id: 'a', kind: 'login', label: 'Shop', origin: 'https://shop.example', identifier: 'eric@example.com' },
      { id: 'b', kind: 'login', label: 'Shop admin', origin: 'https://admin.shop.example', identifier: 'root' },
      { id: 'c', kind: 'payment', label: 'Card', origin: 'https://shop.example' },
      { id: 'd', kind: 'login', label: 'Both', origin: 'https://other.example', allowed_origins: ['https://other.example', 'https://shop.example'] },
      { kind: 'login', origin: 'https://shop.example' },
      null
    ]
  }

  it('are the logins saved for exactly that origin', () => {
    expect(loginsFor(listed, 'https://shop.example')).toEqual([
      { id: 'a', label: 'Shop', identifier: 'eric@example.com' },
      { id: 'd', label: 'Both', identifier: '' }
    ])
    expect(loginsFor(listed, 'http://shop.example')).toEqual([])
    expect(loginsFor(listed, 'https://example')).toEqual([])
    expect(loginsFor(null, 'https://shop.example')).toEqual([])
  })

  it('takes a web page’s origin, and no other page’s', () => {
    expect(pageOrigin('https://shop.example/login?next=/cart')).toBe('https://shop.example')
    expect(pageOrigin('http://192.0.2.2:8765/x')).toBe('http://192.0.2.2:8765')
    expect(pageOrigin('file:///etc/passwd')).toBeNull()
    expect(pageOrigin('about:blank')).toBeNull()
    expect(pageOrigin('')).toBeNull()
  })

  it('reads a fill’s outcome: how many fields, a locked manager, or anything else', () => {
    expect(fillOutcome({ success: true, filled_fields: 2, origin: 'https://shop.example' })).toEqual({ filled: 2 })
    expect(fillOutcome({ success: false, error_type: 'unlock_required', error: 'Unlock 1Password first.' })).toEqual({ failed: 'locked' })
    expect(fillOutcome({ success: false, error_type: 'origin_mismatch' })).toEqual({ failed: 'other' })
    expect(fillOutcome(null)).toEqual({ failed: 'other' })
  })
})
