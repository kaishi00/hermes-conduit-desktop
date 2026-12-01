import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingRequest } from '../src/shared/ipc'
import { rowCards, waitingFromResponse } from '../src/renderer/src/state/needsYou'
import { lockAnswer } from '../src/renderer/src/state/lockAnswer'

const card = {
  kind: 'clarify',
  request_id: 'conduit-push-d',
  question: 'Which environment?',
  questions: [
    { qid: 'q0', question: 'Which environment?', choices: ['staging', 'prod'] },
    { qid: 'q1', question: 'Which tests?', choices: ['unit', 'ui'], multi_select: true }
  ]
}
const row = { id: 'w1', kind: 'question', session_ids: ['live-1', 'stored-1'], title: 'Release', summary: 'Which environment?', questions: 2, at: 10, decision: card }

describe("a relayed question's card, drawn from its Needs you row (issue 3626)", () => {
  it('is read only from a plugin that takes its answer', () => {
    expect(waitingFromResponse({ waiting: [row] }, 'furina')[0]!.decision).toBeUndefined()
    expect(waitingFromResponse({ waiting: [row], card_answers: true }, 'furina')[0]!.decision).toEqual({
      requestId: 'conduit-push-d',
      questions: [
        { qid: 'q0', question: 'Which environment?', choices: ['staging', 'prod'], multiSelect: false },
        { qid: 'q1', question: 'Which tests?', choices: ['unit', 'ui'], multiSelect: true }
      ]
    })
    // A one-question card carries no batch.
    const single = { ...row, decision: { kind: 'clarify', request_id: 'conduit-push-e', question: 'Go on?', choices: ['Yes', 'No'] } }
    expect(waitingFromResponse({ waiting: [single], card_answers: true })[0]!.decision?.questions).toEqual([
      { qid: '0', question: 'Go on?', choices: ['Yes', 'No'], multiSelect: false }
    ])
    // ...and keeps letting the user pick several when it says so.
    const several = { ...row, decision: { kind: 'clarify', request_id: 'conduit-push-f', question: 'Which?', choices: ['a', 'b'], multi_select: true } }
    expect(waitingFromResponse({ waiting: [several], card_answers: true })[0]!.decision?.questions[0]!.multiSelect).toBe(true)
  })

  it("is drawn in the chat that asked, on its profile, unless Hermes' own card holds the question there", () => {
    const rows = waitingFromResponse({ waiting: [row], card_answers: true }, 'furina')
    const [drawn] = rowCards(rows, [], 'furina', ['live-9', 'stored-1'])
    expect(drawn).toEqual({
      id: 'relay-conduit-push-d',
      method: 'clarify',
      sessionId: 'live-9',
      params: {
        questions: [
          { qid: 'q0', question: 'Which environment?', choices: ['staging', 'prod'], multi_select: false },
          { qid: 'q1', question: 'Which tests?', choices: ['unit', 'ui'], multi_select: true }
        ]
      },
      receivedAt: 10_000,
      relay: { requestId: 'conduit-push-d', profile: 'furina' }
    })
    expect(rowCards(rows, [], 'default', ['live-1'])).toEqual([])
    expect(rowCards(rows, [], 'furina', ['other'])).toEqual([])
    const hermes: PendingRequest = { id: 'clr-1', method: 'clarify', sessionId: 'live-1', params: {}, receivedAt: 0, authority: true }
    expect(rowCards(rows, [hermes], 'furina', ['live-1'])).toEqual([])
  })
})

describe("answering a relayed question's card", () => {
  afterEach(() => vi.unstubAllGlobals())

  it('goes through the plugin one question at a time, and the card goes once the last is answered', async () => {
    const sent: unknown[] = []
    const replies = [{ status: 'answered', remaining: ['q1'] }, { status: 'answered', remaining: [] }, { status: 'not_waiting' }]
    const events: string[] = []
    vi.stubGlobal('window', {
      conduit: {
        httpOutcome: vi.fn(async (method: string, path: string, body: unknown) => {
          sent.push([method, path, body])
          return { ok: true, result: replies.shift() }
        })
      },
      dispatchEvent: (event: Event) => events.push(event.type)
    })
    const rows = waitingFromResponse({ waiting: [row], card_answers: true }, 'furina')
    const [drawn] = rowCards(rows, [], 'furina', ['live-1'])
    expect(await lockAnswer(drawn!, 'q0', 'prod')).toEqual({ status: 'ok', remaining: ['q1'] })
    expect(events).toEqual([])
    expect(await lockAnswer(drawn!, 'q1', ['unit', 'ui'])).toEqual({ status: 'ok', remaining: [] })
    expect(sent).toEqual([
      ['POST', '/api/plugins/conduit_push/waiting/answer?profile=furina', { request_id: 'conduit-push-d', question_id: 'q0', answer: 'prod' }],
      ['POST', '/api/plugins/conduit_push/waiting/answer?profile=furina', { request_id: 'conduit-push-d', question_id: 'q1', answer: ['unit', 'ui'] }]
    ])
    expect(events).toEqual(['conduit:waiting-changed'])
    expect(rowCards(rows, [], 'furina', ['live-1'])).toEqual([])
    // Skip sends null, and a question Hermes no longer waits on reads as expired.
    expect(await lockAnswer(drawn!, 'q1', null)).toEqual({ status: 'expired' })
    expect(sent.at(-1)).toEqual(['POST', '/api/plugins/conduit_push/waiting/answer?profile=furina', { request_id: 'conduit-push-d', question_id: 'q1', answer: null }])
  })
})
