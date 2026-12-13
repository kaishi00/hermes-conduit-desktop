import { describe, expect, it } from 'vitest'
import { prepareGenuiChat, genuiChatReceipt, prepareGenuiState, genuiSaveReceipt, GENUI_STATE_BYTES, GENUI_CHAT_BYTES } from '../src/main/genuiActionPolicy'

describe('GenUI host chat policy (no authority or dispatch)', () => {
  it.each(['/reset', ' !ls', '@file:x', 'Summarize @url:https://example.test', 'show @diff', 'review @staged', '\u200b/reset', '\u200d!ls', '\ufeff@file:x'])('requires a draft for guarded send %s', text => {
    const plan = prepareGenuiChat('send', text)!
    expect(plan).toEqual({ operation: 'draft', text, guarded: true })
    expect(genuiChatReceipt(plan, 'drafted', true)).toBe('blocked')
    expect(genuiChatReceipt(plan, 'failed', true)).toBe('failed')
    expect(genuiChatReceipt(plan, 'unknown', true)).toBe('unknown')
  })
  it.each(['Email name@example.com', 'Meet @ 5pm', 'Plan day 2'])('keeps ordinary text %s', text => {
    expect(prepareGenuiChat('send', text)?.operation).toBe('send')
  })
  it('keeps the 500 UTF-16 unit ceiling independent of UTF-8', () => {
    expect(prepareGenuiChat('send', 'x'.repeat(500))?.operation).toBe('send')
    expect(prepareGenuiChat('send', 'x'.repeat(501))?.operation).toBe('draft')
    expect(prepareGenuiChat('send', '😀'.repeat(250))?.operation).toBe('send')
    expect(prepareGenuiChat('send', '😀'.repeat(251))?.operation).toBe('draft')
  })
  it('limits chat bytes, rejects empty and malformed values', () => {
    expect(prepareGenuiChat('draft', 'é'.repeat(GENUI_CHAT_BYTES / 2))).not.toBeNull()
    expect(prepareGenuiChat('draft', 'é'.repeat(GENUI_CHAT_BYTES / 2 + 1))).toBeNull()
    for (const value of [null, {}, '', '  ', '\ud800']) expect(prepareGenuiChat('send', value)).toBeNull()
    expect(prepareGenuiChat('rpc', 'hello')).toBeNull()
  })
  it('preserves explicit draft text without claiming it was sent', () => {
    const plan = prepareGenuiChat('draft', '/reset')!
    expect(plan).toEqual({ operation: 'draft', text: '/reset', guarded: false })
    expect(genuiChatReceipt(plan, 'drafted', true)).toBe('drafted')
    expect(genuiChatReceipt(plan, 'sent', true)).toBe('unknown')
  })
  it('cannot manufacture success from stale or malformed receipts', () => {
    const plan = prepareGenuiChat('send', 'hello')!
    expect(genuiChatReceipt(plan, 'sent', true)).toBe('sent')
    for (const value of [true, undefined, 'drafted', 'blocked', { ok: true }]) expect(genuiChatReceipt(plan, value, true)).toBe('unknown')
    expect(genuiChatReceipt(plan, 'sent', false)).toBe('unknown')
    expect(genuiChatReceipt(plan, 'closed', true)).toBe('closed')
  })
})

describe('GenUI host whole-state policy', () => {
  it('serializes exact state including arbitrary historical keys', () => {
    const state = JSON.parse('{"__proto__":{"x":true},"0":[1,2],"2":{"answer":"a:b,c"}}')
    expect(JSON.parse(prepareGenuiState(state)!)).toEqual({ state })
    expect(({} as { x?: boolean }).x).toBeUndefined()
  })
  it('accepts empty state and enforces stored bytes including separators', () => {
    expect(prepareGenuiState({})).toBe('{"state":{}}')
    expect(prepareGenuiState({ x: 'a'.repeat(GENUI_STATE_BYTES - 9) })).not.toBeNull()
    expect(prepareGenuiState({ x: 'a'.repeat(GENUI_STATE_BYTES - 8) })).toBeNull()
  })
  it('counts UTF-8 and escaped characters', () => {
    expect(prepareGenuiState({ x: 'é'.repeat(11000) })).toBeNull()
    expect(prepareGenuiState({ x: '\n'.repeat(11000) })).toBeNull()
    expect(prepareGenuiState({ x: '😀' })).not.toBeNull()
    expect(prepareGenuiState({ x: '\ud800' })).toBeNull()
  })
  it('rejects non-JSON values and nonplain objects', () => {
    for (const x of [null, [], 1, new Date(), { x: NaN }, { x: Infinity }, { x: undefined }, { x: () => 1 }, { x: Symbol() }, { x: 1n }]) expect(prepareGenuiState(x)).toBeNull()
  })
  it('does not invoke a getter or toJSON', () => {
    let calls = 0
    const state = { get x() { calls++; return 1 } }
    expect(prepareGenuiState(state)).toBeNull()
    expect(prepareGenuiState({ toJSON: () => { calls++; return {} } })).toBeNull()
    expect(calls).toBe(0)
  })
  it('rejects cycles, sparse arrays, symbol keys and extra array properties', () => {
    const cyclic: Record<string, unknown> = {}; cyclic.x = cyclic
    expect(prepareGenuiState(cyclic)).toBeNull()
    expect(prepareGenuiState({ x: new Array(2) })).toBeNull()
    expect(prepareGenuiState({ [Symbol()]: 1 })).toBeNull()
    expect(prepareGenuiState({ x: Object.assign([1], { extra: true }) })).toBeNull()
  })
  it('bounds depth and number of entries', () => {
    let nested: unknown = null
    for (let i = 0; i < 130; i++) nested = { x: nested }
    expect(prepareGenuiState(nested)).toBeNull()
    expect(prepareGenuiState({ x: Array.from({ length: 22000 }, () => 1) })).toBeNull()
  })
  it('preserves valid finite floating point state away from limits', () => {
    expect(JSON.parse(prepareGenuiState({ x: 1e-7, y: 0.123 })!)).toEqual({ state: { x: 1e-7, y: 0.123 } })
  })
  it('only accepts explicit save acknowledgement from a current dispatch', () => {
    expect(genuiSaveReceipt('saved', true)).toBe('saved')
    expect(genuiSaveReceipt('failed', true)).toBe('failed')
    for (const x of [undefined, true, { ok: true }, 'unknown', 'sent']) expect(genuiSaveReceipt(x, true)).toBe('unknown')
    expect(genuiSaveReceipt('saved', false)).toBe('unknown')
  })
})
