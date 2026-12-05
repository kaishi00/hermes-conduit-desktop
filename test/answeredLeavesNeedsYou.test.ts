// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'

const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: (...args: unknown[]) => http(...args) } }))

import {
  ANSWER_CLOCK_SLACK_MS,
  noteQuestionAnswered,
  resetNeedsYou,
  rowAnsweredHere,
  waitingFromResponse
} from '../src/renderer/src/state/needsYou'
import { lockAnswer } from '../src/renderer/src/state/lockAnswer'
import { useWaiting } from '../src/renderer/src/state/useNeedsYou'
import type { PendingRequest } from '../src/shared/ipc'

/** The plugin's row for a question it still waits on: it keeps the row until its loop sees the answer. */
const listed = (at: number, requestId = 'conduit-push-a', question = 'Ship it?', sessions = ['live-1']) => ({
  card_answers: true,
  waiting: [
    {
      id: `w-${requestId}`,
      kind: 'question',
      session_ids: sessions,
      title: 'Release',
      summary: question,
      questions: 1,
      at,
      decision: { kind: 'clarify', request_id: requestId, question, questions: [{ qid: 'q0', question, choices: ['Yes', 'No'] }] }
    }
  ]
})

/** Hermes' own card for the question, in the chat it was asked. */
const asked = (id = 'clr-a', session = 'live-1', question = 'Ship it?'): PendingRequest => ({
  id,
  method: 'clarify',
  sessionId: session,
  params: { questions: [{ qid: 'q0', question, choices: ['Yes', 'No'] }] },
  receivedAt: 0,
  authority: true
})

const stubWindow = (answered = true) => {
  ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => {}, onChatGone: () => () => {}, answerRequest: vi.fn(async () => answered) }
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-04T22:00:00Z'))
  resetNeedsYou()
  http.mockReset()
  stubWindow()
})
afterEach(() => vi.useRealTimers())

describe("a question answered on Hermes' card here leaves the Needs you list (issue 1259)", () => {
  it('publishes no row for the wait it answered, though the plugin still lists it', async () => {
    http.mockResolvedValue(listed(10))
    const hook = renderHook(() => useWaiting(true, ['furina']), undefined)
    await settle()
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-conduit-push-a'])

    expect(await lockAnswer(asked(), 'q0', 'Yes')).toEqual({ status: 'ok', remaining: [] })
    await settle()
    // The list still holds the row; the answer given here takes it off at once, not when the plugin drops it.
    expect(http.mock.calls.length).toBeGreaterThan(1)
    expect(hook.result().rows).toEqual([])
    hook.unmount()
  })

  it('still lists the same words asked again after the clock slack', async () => {
    http.mockResolvedValue(listed(10))
    const hook = renderHook(() => useWaiting(true, ['furina']), undefined)
    await settle()
    await lockAnswer(asked(), 'q0', 'Yes')
    await settle()
    expect(hook.result().rows).toEqual([])

    const answeredAt = Date.now()
    http.mockResolvedValue(listed((answeredAt + ANSWER_CLOCK_SLACK_MS + 60_000) / 1000, 'conduit-push-b'))
    await advance(20_000)
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-conduit-push-b'])
    hook.unmount()
  })

  it('takes only a wait in that chat: the same words in another chat keep their row', async () => {
    http.mockResolvedValue(listed(10))
    const hook = renderHook(() => useWaiting(true, ['furina']), undefined)
    await settle()
    await lockAnswer(asked('clr-c', 'live-2'), 'q0', 'Yes')
    await settle()
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-conduit-push-a'])
    hook.unmount()
  })

  it("keeps the row when Hermes' card could not take the answer", async () => {
    stubWindow(false)
    http.mockResolvedValue(listed(10))
    const hook = renderHook(() => useWaiting(true, ['furina']), undefined)
    await settle()
    expect(await lockAnswer(asked(), 'q0', 'Yes')).toEqual({ status: 'expired' })
    await settle()
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-conduit-push-a'])
    hook.unmount()
  })

  it('leaves the list for a row from a plugin without card answers too', async () => {
    // A plugin before 0.215.0 lists the wait without a `decision`: its row has only the summary to go by.
    http.mockResolvedValue({
      waiting: [{ id: 'w-plain', kind: 'question', session_ids: ['live-1'], title: 'Release', summary: 'Ship it?', questions: 1, at: 10 }]
    })
    const hook = renderHook(() => useWaiting(true, ['furina']), undefined)
    await settle()
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-plain'])
    expect(await lockAnswer(asked(), 'q0', 'Yes')).toEqual({ status: 'ok', remaining: [] })
    await settle()
    expect(hook.result().rows).toEqual([])
    hook.unmount()
  })

  it('takes the older of two rows asking the same words, never the newer one', async () => {
    const now = Date.now()
    // Both listed when the question is answered: the wait that was open then is the older one, as `rowCards` reads them.
    const two = {
      card_answers: true,
      waiting: [...listed(10, 'conduit-push-a').waiting, ...listed((now + 60_000) / 1000, 'conduit-push-b').waiting]
    }
    http.mockResolvedValue(two)
    const hook = renderHook(() => useWaiting(true, ['furina']), undefined)
    await settle()
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-conduit-push-b', 'w-conduit-push-a'])
    await lockAnswer(asked(), 'q0', 'Yes')
    await settle()
    expect(hook.result().rows.map(r => r.id)).toEqual(['w-conduit-push-b'])
    hook.unmount()
  })
})

describe('rowAnsweredHere', () => {
  it('is false with no answer given here, and true for the wait the answer was given for', () => {
    const [row] = waitingFromResponse(listed(10), 'furina')
    expect(rowAnsweredHere(row)).toBe(false)
    noteQuestionAnswered('live-1', 'Ship it?', Date.now())
    expect(rowAnsweredHere(row)).toBe(true)
    // Another chat's identical words were not answered here.
    const [other] = waitingFromResponse(listed(10, 'conduit-push-y', 'Ship it?', ['live-9']), 'furina')
    expect(rowAnsweredHere(other)).toBe(false)
    // A row with no time (an older plugin) takes nothing, as its card does not (issue 1011).
    const { at: _at, ...untimed } = listed(10).waiting[0]
    expect(rowAnsweredHere(waitingFromResponse({ card_answers: true, waiting: [untimed] }, 'furina')[0])).toBe(false)
  })

  it('matches a question row with no decision by its summary, and never an approval', () => {
    const [plain] = waitingFromResponse(
      { waiting: [{ id: 'w-plain', kind: 'question', session_ids: ['live-1'], title: 'Release', summary: 'Ship it?', questions: 1, at: 10 }] },
      'furina'
    )
    expect(plain.decision).toBeUndefined()
    expect(rowAnsweredHere(plain)).toBe(false)
    noteQuestionAnswered('live-1', 'Ship it?', Date.now())
    expect(rowAnsweredHere(plain)).toBe(true)
    // A wait in another chat with the same words took no answer here.
    const [elsewhere] = waitingFromResponse(
      { waiting: [{ id: 'w-plain', kind: 'question', session_ids: ['live-9'], title: 'Release', summary: 'Ship it?', questions: 1, at: 10 }] },
      'furina'
    )
    expect(rowAnsweredHere(elsewhere)).toBe(false)
    // An approval carries no question: the same words do not make it one answered here.
    const [approval] = waitingFromResponse(
      { waiting: [{ id: 'w-appr', kind: 'approval', session_ids: ['live-1'], title: 'Run', summary: 'Ship it?', at: 10 }] },
      'furina'
    )
    expect(rowAnsweredHere(approval)).toBe(false)
  })

  it('never takes a decision-less batch on its summary: one answer is not the whole row', () => {
    // A plugin before 0.215.0 lists a batch of two as one row whose summary is all it carries; its first answer must not
    // take the row while the other question still waits.
    const [batch] = waitingFromResponse(
      { waiting: [{ id: 'w-batch', kind: 'question', session_ids: ['live-1'], title: 'Release', summary: 'Which day?', questions: 2, at: 10 }] },
      'furina'
    )
    noteQuestionAnswered('live-1', 'Which day?', Date.now())
    expect(rowAnsweredHere(batch)).toBe(false)
    // A row that does not say how many questions it asks could be a batch too: its summary takes nothing.
    const [uncounted] = waitingFromResponse(
      { waiting: [{ id: 'w-uncounted', kind: 'question', session_ids: ['live-1'], title: 'Release', summary: 'Which day?', at: 10 }] },
      'furina'
    )
    expect(uncounted.questions).toBe(0)
    expect(rowAnsweredHere(uncounted)).toBe(false)
    // A single question answering the same words is taken, as it is on #1284's merged path.
    const [single] = waitingFromResponse(
      { waiting: [{ id: 'w-single', kind: 'question', session_ids: ['live-1'], title: 'Release', summary: 'Which day?', questions: 1, at: 10 }] },
      'furina'
    )
    expect(rowAnsweredHere(single)).toBe(true)
  })
})
