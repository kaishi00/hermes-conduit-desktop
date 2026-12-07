// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useChat } from '../src/renderer/src/state/useChat'
import { forgetTranscripts } from '../src/renderer/src/state/transcriptCache'
import { forgetChatLengths } from '../src/renderer/src/state/chatLength'
import type { DeliveryReceipt } from '../src/renderer/src/state/classicDelivery'

type Answer = { ok: true; result: unknown } | { ok: false; error: string; code?: number; reason?: string } | 'lost'
let methods: string[] = []
let submitParams: Record<string, unknown>[] = []
let submitAnswers: Answer[] = []
let mounted: { unmount: () => void }[] = []
/** 6th arg of useChat is sessionAuthority when true. */
let authority = false

beforeEach(() => {
  forgetTranscripts()
  forgetChatLengths()
  methods = []
  submitParams = []
  submitAnswers = []
  authority = false
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: (method: string, params: Record<string, unknown>) => {
      methods.push(method)
      if (method === 'session.resume') return Promise.resolve({ ok: true, result: { session_id: `live-${params.session_id}`, stored_session_id: params.session_id, messages: [] } })
      if (method === 'prompt.submit') {
        submitParams.push({ ...params })
        const answer = submitAnswers.shift() ?? { ok: true, result: { status: 'streaming' } }
        return answer === 'lost' ? Promise.reject(new Error('socket closed')) : Promise.resolve(answer)
      }
      return Promise.resolve({ ok: true, result: {} })
    },
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 }),
    onEvent: () => () => undefined
  }
})
afterEach(() => {
  mounted.forEach(h => h.unmount())
  mounted = []
})

async function classicSend(bound: () => boolean = () => true, id = 'cv-1') {
  // useChat(storedId, profile, sessionAuthority, connected, botChat, folder, host, ...)
  const hook = renderHook(() => useChat('a', undefined, authority, true, false, undefined, 'h1', undefined), {})
  mounted.push(hook)
  await settle()
  const receipts: DeliveryReceipt[] = []
  let returned: unknown
  await act(async () => {
    returned = await hook.result().send('next', [], undefined, { takeOver: true, spoken: true, once: { id, stillBound: bound, onReceipt: r => receipts.push(r) } })
  })
  return { receipts, returned, submits: methods.filter(m => m === 'prompt.submit').length, params: submitParams }
}

describe('Classic voice one-shot submit', () => {
  it('reports an admitted submit as accepted, queued or running, never as persisted without a row', async () => {
    submitAnswers = [{ ok: true, result: { status: 'queued', admission_id: 'adm' } }]
    const r = await classicSend()
    expect(r.receipts).toEqual([{ kind: 'accepted', id: 'cv-1', phase: 'queued', persisted: false, admissionId: 'adm' }])
    expect(r.submits).toBe(1)
  })
  it('sends the attempt id as input_id (Desktop path) so admission can match it', async () => {
    submitAnswers = [{ ok: true, result: { status: 'streaming', admission_id: 'a1' } }]
    const r = await classicSend(() => true, 'cv-attempt-9')
    expect(r.params[0]).toMatchObject({ input_id: 'cv-attempt-9' })
    expect(r.params[0].submission_id).toBeUndefined()
  })
  it('with sessionAuthority, uses the same attempt id as submission_id (request_id), not a fresh uuid', async () => {
    authority = true
    submitAnswers = [{ ok: true, result: { status: 'streaming', admission_id: 'a2' } }]
    const r = await classicSend(() => true, 'cv-auth-7')
    expect(r.params[0]).toMatchObject({ input_id: 'cv-auth-7', submission_id: 'cv-auth-7' })
  })
  it('a gateway refusal is proven refused, with no take-over and no second submit', async () => {
    submitAnswers = [{ ok: false, error: 'owned elsewhere', code: 4009, reason: 'SESSION_NOT_OWNED' }]
    const r = await classicSend()
    expect(r.receipts).toHaveLength(1)
    expect(r.receipts[0]).toMatchObject({ kind: 'refused' })
    expect(r.submits).toBe(1)
    expect(methods.filter(m => m === 'session.resume')).toHaveLength(1) // the open only
  })
  it('a lost transport after dispatch is delivery unknown, never resubmitted', async () => {
    submitAnswers = [{ ok: false, error: 'runtime gone', code: 4001, reason: 'SESSION_NOT_FOUND' }, { ok: true, result: { status: 'streaming' } }]
    const gone = await classicSend()
    expect(gone.submits).toBe(1)
    methods = []
    submitAnswers = ['lost', { ok: true, result: { status: 'streaming' } }]
    const lost = await classicSend()
    expect(lost.receipts).toEqual([{ kind: 'unknown', id: 'cv-1' }])
    expect(lost.submits).toBe(1)
  })
  it('a binding that changed before dispatch sends nothing', async () => {
    const r = await classicSend(() => false)
    expect(r.receipts).toEqual([{ kind: 'refused', id: 'cv-1', reason: 'binding_changed' }])
    expect(r.submits).toBe(0)
  })
  it('voice_stopped is refused, not accepted', async () => {
    submitAnswers = [{ ok: true, result: { voice_stopped: true } }]
    const r = await classicSend()
    expect(r.receipts[0]).toMatchObject({ kind: 'refused', reason: 'voice_stopped' })
  })
  it('reconnect after acceptance: a second once send is a new attempt, never a resend of the first id', async () => {
    submitAnswers = [
      { ok: true, result: { status: 'streaming', admission_id: 'first' } },
      { ok: true, result: { status: 'streaming', admission_id: 'second' } }
    ]
    const first = await classicSend(() => true, 'cv-first')
    expect(first.receipts[0]).toMatchObject({ kind: 'accepted', id: 'cv-first' })
    const second = await classicSend(() => true, 'cv-second')
    expect(second.receipts[0]).toMatchObject({ kind: 'accepted', id: 'cv-second' })
    expect(submitParams.map(p => p.input_id)).toEqual(['cv-first', 'cv-second'])
    expect(methods.filter(m => m === 'prompt.submit')).toHaveLength(2)
  })
  it('same-chat reentrant once: two in-flight attempts stay distinct; neither resubmits the other', async () => {
    let release1!: (a: Answer) => void
    let release2!: (a: Answer) => void
    const p1 = new Promise<Answer>(r => (release1 = r))
    const p2 = new Promise<Answer>(r => (release2 = r))
    let n = 0
    ;(window as unknown as { conduit: { rpcOutcome: Function } }).conduit.rpcOutcome = (method: string, params: Record<string, unknown>) => {
      methods.push(method)
      if (method === 'session.resume') return Promise.resolve({ ok: true, result: { session_id: `live-${params.session_id}`, stored_session_id: params.session_id, messages: [] } })
      if (method === 'prompt.submit') {
        submitParams.push({ ...params })
        const i = n++
        return (i === 0 ? p1 : p2).then(answer => (answer === 'lost' ? Promise.reject(new Error('socket closed')) : answer))
      }
      return Promise.resolve({ ok: true, result: {} })
    }
    const hook = renderHook(() => useChat('a', undefined, false, true, false, undefined, 'h1', undefined), {}) // sessionAuthority=false
    mounted.push(hook)
    await settle()
    const receipts: DeliveryReceipt[] = []
    let a!: Promise<unknown>
    let b!: Promise<unknown>
    await act(async () => {
      a = hook.result().send('next', [], undefined, { spoken: true, once: { id: 'cv-a', stillBound: () => true, onReceipt: r => receipts.push(r) } })
      b = hook.result().send('yes', [], undefined, { spoken: true, once: { id: 'cv-b', stillBound: () => true, onReceipt: r => receipts.push(r) } })
    })
    await settle()
    expect(submitParams.map(p => p.input_id).sort()).toEqual(['cv-a', 'cv-b'])
    release1({ ok: true, result: { status: 'queued', admission_id: 'adm-a' } })
    release2({ ok: true, result: { status: 'streaming', admission_id: 'adm-b' } })
    await act(async () => { await Promise.all([a, b]) })
    expect(receipts).toHaveLength(2)
    expect(receipts.map(r => r.id).sort()).toEqual(['cv-a', 'cv-b'])
    expect(methods.filter(m => m === 'prompt.submit')).toHaveLength(2)
  })
})
