import { describe, expect, it } from 'vitest'
import { GatewayError } from '../src/renderer/src/gateway'
import { receiptFromError, receiptFromResult, receiptLog, sameBinding } from '../src/renderer/src/state/classicDelivery'

describe('classic delivery receipts', () => {
  it('reads admission without calling it persistence', () => {
    expect(receiptFromResult('a', { status: 'queued', admission_id: 'x' })).toMatchObject({ kind: 'accepted', phase: 'queued', persisted: false })
    expect(receiptFromResult('a', { status: 'streaming' })).toMatchObject({ kind: 'accepted', phase: 'running', persisted: false })
    expect(receiptFromResult('a', { status: 'streaming', user_row_id: 7 })).toMatchObject({ persisted: true })
  })
  it('treats voice_stopped as refused and a bare answer as unknown', () => {
    expect(receiptFromResult('a', { voice_stopped: true }).kind).toBe('refused')
    expect(receiptFromResult('a', {}).kind).toBe('unknown')
    expect(receiptFromResult('a', null).kind).toBe('unknown')
  })
  it('only a gateway answer proves a refusal; a lost transport is unknown', () => {
    expect(receiptFromError('a', new GatewayError('no', 4009, 'SESSION_NOT_OWNED')).kind).toBe('refused')
    expect(receiptFromError('a', new Error('socket closed')).kind).toBe('unknown')
    expect(receiptFromError('a', new GatewayError('lost')).kind).toBe('unknown')
  })
  it('logs no words', () => {
    expect(receiptLog({ kind: 'refused', id: 'cv-1', reason: 'secret words!!' }, 5)).not.toMatch(/ |!/g.source.replace(/.*/, '!'))
  })
  it('binds on every field', () => {
    const b = { profile: 'p', chatId: 'c', liveId: 'l', generation: 1 }
    expect(sameBinding(b, { ...b })).toBe(true)
    for (const k of ['profile', 'chatId', 'liveId', 'generation'] as const) expect(sameBinding(b, { ...b, [k]: 'z' as never })).toBe(false)
  })
})
