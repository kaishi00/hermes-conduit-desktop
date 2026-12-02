import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingRequest } from '../src/shared/ipc'
import { ANSWER_CLOCK_SLACK_MS, rowCards, waitingFromResponse } from '../src/renderer/src/state/needsYou'
import { answeredOnHermesCard, lockAnswer } from '../src/renderer/src/state/lockAnswer'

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

describe("a relayed question answered on Hermes' own card (issue 1011)", () => {
  afterEach(() => vi.unstubAllGlobals())
  const long = 'Rebuild the Mac launcher with its own UUID before signing, and keep the helpers as Electron ships them'
  const asked = (id: string, session = 'live-1', question = 'Which build?'): PendingRequest => ({
    id,
    method: 'clarify',
    sessionId: session,
    params: { questions: [{ qid: id, question, choices: [long, 'Leave it'] }] },
    receivedAt: 0,
    authority: true
  })
  const relayed = (requestId: string, question = 'Which build?', sessions = ['live-1']) => ({
    id: `w-${requestId}`,
    kind: 'question',
    session_ids: sessions,
    title: 'Release',
    summary: question,
    questions: 1,
    at: 20,
    decision: { kind: 'clarify', request_id: requestId, question, choices: [long.slice(0, 80), 'Leave it'] }
  })
  const stub = (answered: boolean) => {
    const events: string[] = []
    vi.stubGlobal('window', { conduit: { answerRequest: vi.fn(async () => answered) }, dispatchEvent: (event: Event) => events.push(event.type) })
    return events
  }

  it("draws no second card from the rows read before the click, and reads them again", async () => {
    const events = stub(true)
    const hermes = asked('clr-a')
    const rows = waitingFromResponse({ waiting: [relayed('conduit-push-a')], card_answers: true }, 'furina')
    expect(rowCards(rows, [hermes], 'furina', ['live-1'])).toEqual([])
    expect(await lockAnswer(hermes, 'clr-a', long)).toEqual({ status: 'ok', remaining: [] })
    // Hermes' card is gone from the requests; the stale row is still there until the next read.
    expect(rowCards(rows, [], 'furina', ['live-1'])).toEqual([])
    expect(events).toEqual(['conduit:waiting-changed'])
  })

  it('still draws the relay card for another question, or the same words in another chat', async () => {
    stub(true)
    await lockAnswer(asked('clr-b', 'live-2', 'Which host?'), 'clr-b', 'A')
    const other = waitingFromResponse({ waiting: [relayed('conduit-push-b', 'Which region?', ['live-2'])], card_answers: true }, 'furina')
    expect(rowCards(other, [], 'furina', ['live-2']).map(c => c.id)).toEqual(['relay-conduit-push-b'])
    const elsewhere = waitingFromResponse({ waiting: [relayed('conduit-push-c', 'Which host?', ['live-3'])], card_answers: true }, 'furina')
    expect(rowCards(elsewhere, [], 'furina', ['live-3']).map(c => c.id)).toEqual(['relay-conduit-push-c'])
  })

  it("keeps the relay card when Hermes' card couldn't take the answer: it may be the only way left to answer", async () => {
    stub(false)
    const hermes = asked('clr-d', 'live-4', 'Which tag?')
    expect(await lockAnswer(hermes, 'clr-d', 'Leave it')).toEqual({ status: 'expired' })
    const rows = waitingFromResponse({ waiting: [relayed('conduit-push-d', 'Which tag?', ['live-4'])], card_answers: true }, 'furina')
    expect(rowCards(rows, [], 'furina', ['live-4']).map(c => c.id)).toEqual(['relay-conduit-push-d'])
  })

  // A server clarify card (no authority) locks one question at a time through the gateway.
  const served = (id: string, session: string, ...questions: string[]): PendingRequest => ({
    id,
    method: 'clarify',
    sessionId: session,
    params: { questions: questions.map((question, i) => ({ qid: `${id}-${i}`, question, choices: ['A', 'B'] })) },
    receivedAt: 0
  })
  const stubLock = (status: string) => {
    const events: string[] = []
    vi.stubGlobal('window', {
      conduit: { rpcOutcome: vi.fn(async () => ({ ok: true, result: { status, remaining: [] } })) },
      dispatchEvent: (event: Event) => events.push(event.type)
    })
    return events
  }

  it('keeps the relay card when a clarify.lock comes back expired, and hides it when the lock lands', async () => {
    const events = stubLock('expired')
    expect(await lockAnswer(served('clr-e', 'live-5', 'Which zone?'), 'clr-e-0', 'A')).toEqual({ status: 'expired', remaining: [] })
    expect(events).toEqual([])
    const rows = waitingFromResponse({ waiting: [relayed('conduit-push-e', 'Which zone?', ['live-5'])], card_answers: true }, 'furina')
    expect(rowCards(rows, [], 'furina', ['live-5']).map(c => c.id)).toEqual(['relay-conduit-push-e'])
    stubLock('answered')
    await lockAnswer(served('clr-e', 'live-5', 'Which zone?'), 'clr-e-0', 'A')
    expect(rowCards(rows, [], 'furina', ['live-5'])).toEqual([])
  })

  it('draws the card again for the same words asked after the answer', async () => {
    stub(true)
    const answeredAt = Date.now()
    await lockAnswer(asked('clr-f', 'live-6', 'Ship it?'), 'clr-f', 'Leave it')
    const before = waitingFromResponse({ waiting: [relayed('conduit-push-f', 'Ship it?', ['live-6'])], card_answers: true }, 'furina')
    expect(rowCards(before, [], 'furina', ['live-6'])).toEqual([])
    const later = { ...relayed('conduit-push-g', 'Ship it?', ['live-6']), at: answeredAt + ANSWER_CLOCK_SLACK_MS + 60_000 }
    const again = waitingFromResponse({ waiting: [later], card_answers: true }, 'furina')
    expect(rowCards(again, [], 'furina', ['live-6']).map(c => c.id)).toEqual(['relay-conduit-push-g'])
  })

  it("takes a row stamped by a host clock running a minute fast for the question answered", async () => {
    stub(true)
    const answeredAt = Date.now()
    await lockAnswer(asked('clr-k', 'live-9', 'Merge now?'), 'clr-k', 'Leave it')
    // The host stamped its wait a minute after this computer's answer time, though it began before the click.
    const fast = { ...relayed('conduit-push-k', 'Merge now?', ['live-9']), at: answeredAt + 60_000 }
    expect(rowCards(waitingFromResponse({ waiting: [fast], card_answers: true }, 'furina'), [], 'furina', ['live-9'])).toEqual([])
  })

  it('draws the card for a row with no time (an older plugin), even after the same words were answered', async () => {
    stub(true)
    await lockAnswer(asked('clr-l', 'live-10', 'Restart it?'), 'clr-l', 'Leave it')
    const { at: _at, ...untimed } = relayed('conduit-push-l', 'Restart it?', ['live-10'])
    const rows = waitingFromResponse({ waiting: [untimed], card_answers: true }, 'furina')
    expect(rows[0].at).toBe(0)
    expect(rowCards(rows, [], 'furina', ['live-10']).map(c => c.id)).toEqual(['relay-conduit-push-l'])
  })

  // The row's question as the plugin's sanitize_decision leaves it: whitespace collapsed, first 500 code points.
  const asPlugin = (question: string) => Array.from(question.split(/\s+/).filter(Boolean).join(' ')).slice(0, 500).join('')

  it('matches a long question the way the plugin keeps it: 500 characters after collapsing whitespace', async () => {
    stub(true)
    const question = `  Pick one.\n\n${'x'.repeat(700)}`
    await lockAnswer(asked('clr-m', 'live-11', question), 'clr-m', 'Leave it')
    const row = relayed('conduit-push-m', asPlugin(question), ['live-11'])
    expect(asPlugin(question)).toHaveLength(500)
    expect(rowCards(waitingFromResponse({ waiting: [row], card_answers: true }, 'furina'), [], 'furina', ['live-11'])).toEqual([])
  })

  it('matches a question whose line breaks and tabs the plugin collapsed, and counts an emoji as one character', async () => {
    stub(true)
    const question = `Which\tbranch?\n\n  ${'🚀'.repeat(3)}${'y'.repeat(600)}`
    await lockAnswer(asked('clr-o', 'live-13', question), 'clr-o', 'Leave it')
    const row = relayed('conduit-push-o', asPlugin(question), ['live-13'])
    expect(rowCards(waitingFromResponse({ waiting: [row], card_answers: true }, 'furina'), [], 'furina', ['live-13'])).toEqual([])
  })

  it('hides only the row it took: the same words asked again within the clock slack draw their card', async () => {
    stub(true)
    const answeredAt = Date.now()
    await lockAnswer(asked('clr-p', 'live-14', 'Continue?'), 'clr-p', 'Leave it')
    const first = relayed('conduit-push-p', 'Continue?', ['live-14'])
    expect(rowCards(waitingFromResponse({ waiting: [first], card_answers: true }, 'furina'), [], 'furina', ['live-14'])).toEqual([])
    // A minute later the loop asks again: another wait, another row, inside the two minutes.
    const again = { ...relayed('conduit-push-q', 'Continue?', ['live-14']), at: answeredAt + 60_000 }
    const rows = waitingFromResponse({ waiting: [first, again], card_answers: true }, 'furina')
    expect(rowCards(rows, [], 'furina', ['live-14']).map(c => c.id)).toEqual(['relay-conduit-push-q'])
  })

  it('gives the answer to the older row when a re-ask arrives in the same read, newest first as the lists sort', async () => {
    stub(true)
    const answeredAt = Date.now()
    await lockAnswer(asked('clr-s', 'live-16', 'Continue?'), 'clr-s', 'Leave it')
    const stale = { ...relayed('conduit-push-s', 'Continue?', ['live-16']), at: answeredAt - 10_000 }
    const reask = { ...relayed('conduit-push-t', 'Continue?', ['live-16']), at: answeredAt + 60_000 }
    // useWaiting sorts newest first: the re-ask comes before the row that was open when it was answered.
    const rows = waitingFromResponse({ waiting: [reask, stale], card_answers: true }, 'furina')
    expect(rows[0].at).toBeGreaterThan(rows[1].at)
    expect(rowCards(rows, [], 'furina', ['live-16']).map(c => c.id)).toEqual(['relay-conduit-push-t'])
    // And on the next read, in either order.
    expect(rowCards([...rows].reverse(), [], 'furina', ['live-16']).map(c => c.id)).toEqual(['relay-conduit-push-t'])
  })

  it("keeps each row its own answer when the re-ask is answered on Hermes' card too, while both rows are still listed", async () => {
    stub(true)
    const answeredAt = Date.now()
    await lockAnswer(asked('clr-v', 'live-18', 'Continue?'), 'clr-v', 'Leave it')
    const stale = { ...relayed('conduit-push-v', 'Continue?', ['live-18']), at: answeredAt - 10_000 }
    const reask = { ...relayed('conduit-push-w', 'Continue?', ['live-18']), at: answeredAt + 60_000 }
    const rows = waitingFromResponse({ waiting: [reask, stale], card_answers: true }, 'furina')
    expect(rowCards(rows, [], 'furina', ['live-18']).map(c => c.id)).toEqual(['relay-conduit-push-w'])
    // The re-ask is answered on Hermes' card; the next read still lists both rows.
    await lockAnswer(asked('clr-w', 'live-18', 'Continue?'), 'clr-w', 'Leave it')
    expect(rowCards(rows, [], 'furina', ['live-18'])).toEqual([])
    expect(rowCards([...rows].reverse(), [], 'furina', ['live-18'])).toEqual([])
    // A third ask of the same words, with both answers taken, draws its card.
    const third = { ...relayed('conduit-push-x', 'Continue?', ['live-18']), at: answeredAt + 90_000 }
    const all = waitingFromResponse({ waiting: [third, reask, stale], card_answers: true }, 'furina')
    expect(rowCards(all, [], 'furina', ['live-18']).map(c => c.id)).toEqual(['relay-conduit-push-x'])
  })

  it("collapses whitespace as Python's str.split() does: U+001F splits, U+FEFF doesn't", async () => {
    stub(true)
    const question = 'Do it\ufeffnow?\x1fOr later?'
    await lockAnswer(asked('clr-u', 'live-17', question), 'clr-u', 'Leave it')
    // " ".join(question.split()) in Python gives "Do it\ufeffnow? Or later?".
    const row = relayed('conduit-push-u', 'Do it\ufeffnow? Or later?', ['live-17'])
    expect(rowCards(waitingFromResponse({ waiting: [row], card_answers: true }, 'furina'), [], 'furina', ['live-17'])).toEqual([])
  })

  it('reads the lists again only when a question was noted', () => {
    const events = stubLock('answered')
    answeredOnHermesCard(served('clr-n', 'live-12', 'Which zone?'), ['not-a-question'])
    expect(events).toEqual([])
  })

  it("remembers every question Skip all left blank on Hermes' card", () => {
    const events = stubLock('answered')
    const batch = served('clr-h', 'live-7', 'Which zone?', 'Which size?')
    answeredOnHermesCard(batch, ['clr-h-0', 'clr-h-1'])
    expect(events).toEqual(['conduit:waiting-changed'])
    const rows = waitingFromResponse(
      { waiting: [relayed('conduit-push-h', 'Which zone?', ['live-7']), relayed('conduit-push-i', 'Which size?', ['live-7'])], card_answers: true },
      'furina'
    )
    expect(rowCards(rows, [], 'furina', ['live-7'])).toEqual([])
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
