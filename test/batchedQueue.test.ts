import { describe, expect, it } from 'vitest'
import { addPendingUser, applyEvent, emptyTranscript, holdSent, joinBatched, type TranscriptState } from '../src/renderer/src/state/transcript'
import { queueFrom, type QueuedPrompt } from '../src/renderer/src/state/chatQueue'

// Hermes 1.0.7 (gateway/session_queue_batch.py) runs one sender's waiting messages as one turn: the
// `message.start` names the first's admission, and the `session.info` after it lists every one of them
// `started` in that turn's generation.
const row = (admission: string, sequence: number, status: string, generation?: number, extra: Record<string, unknown> = {}) => ({
  admission_id: admission, input_id: `in-${admission}`, text: admission, status, sequence,
  ...(generation === undefined ? {} : { execution_generation: generation }), ...extra
})
const rows = (...raw: Record<string, unknown>[]) => queueFrom(raw, { running: true }) as QueuedPrompt[]

/** A reply running, two messages of ours sent into it and held in the dock. */
function twoHeld(): TranscriptState {
  let state = applyEvent(emptyTranscript, { type: 'message.start', admission_id: 'adm-0' })
  state = applyEvent(state, { type: 'message.delta', payload: { text: 'Working on it.' } })
  state = addPendingUser(state, 'First', [], 'k1')
  state = holdSent(state, 'k1', 'adm-1')
  state = addPendingUser(state, 'Second', [], 'k2')
  state = holdSent(state, 'k2', 'adm-2')
  state = applyEvent(state, { type: 'message.complete', payload: { text: 'Working on it.' } })
  return state
}

const users = (state: TranscriptState) => state.items.filter(i => i.kind === 'user').map(i => ('text' in i ? i.text : ''))

describe("a batched turn's messages (Hermes 1.0.7)", () => {
  it('brings the later message back into the first one’s bubble, as Hermes stores the turn', () => {
    let state = applyEvent(twoHeld(), { type: 'message.start', admission_id: 'adm-1' })
    // Before the fix the second stayed held: out of the chat, and gone from the dock once listed started.
    expect(state.held?.map(h => h.admission)).toEqual(['adm-2'])
    state = joinBatched(state, rows(row('adm-1', 2, 'started', 7), row('adm-2', 3, 'started', 7)))
    expect(state.held).toEqual([])
    expect(users(state)).toEqual(['First\n\nSecond'])
    expect(state.items.at(-1)?.kind).toBe('user')
  })

  it('joins nothing on Hermes 1.0.6, where each message is its own turn', () => {
    let state = applyEvent(twoHeld(), { type: 'message.start', admission_id: 'adm-1' })
    const next = joinBatched(state, rows(row('adm-1', 2, 'started', 7), row('adm-2', 3, 'queued')))
    expect(next).toBe(state)
    state = applyEvent(state, { type: 'message.complete', payload: {} })
    state = applyEvent(state, { type: 'message.start', admission_id: 'adm-2' })
    expect(users(state)).toEqual(['First', 'Second'])
  })

  it('leaves a message held whose turn this chat didn’t see start', () => {
    const state = twoHeld()
    expect(joinBatched(state, rows(row('adm-1', 2, 'started', 7), row('adm-2', 3, 'started', 7)))).toBe(state)
  })

  it('never takes a message on its way into the running turn (Send now) as batched', () => {
    const state = applyEvent(twoHeld(), { type: 'message.start', admission_id: 'adm-1' })
    expect(joinBatched(state, rows(row('adm-1', 2, 'started', 7), row('adm-2', 3, 'started', undefined, { steering: true })))).toBe(state)
  })

  it('draws ours on its own, above the replies, when the turn began with an automated message', () => {
    // A background result Hermes queued heads the turn; it draws no bubble of the user's.
    let state = applyEvent(twoHeld(), { type: 'message.start', admission_id: 'adm-auto' })
    state = joinBatched(state, rows(row('adm-auto', 1, 'started', 7, { automation: true }), row('adm-1', 2, 'started', 7), row('adm-2', 3, 'started', 7)))
    expect(users(state)).toEqual(['First', 'Second'])
    expect(state.held).toEqual([])
    state = applyEvent(state, { type: 'message.delta', payload: { text: 'Both done.' } })
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: 'Both done.' })
  })

  it('puts ours at the turn’s start when its reply began before the push, and the reply stays whole', () => {
    let state = applyEvent(twoHeld(), { type: 'message.start', admission_id: 'adm-auto' })
    state = applyEvent(state, { type: 'message.delta', payload: { text: 'On ' } })
    state = joinBatched(state, rows(row('adm-auto', 1, 'started', 7, { automation: true }), row('adm-1', 2, 'started', 7), row('adm-2', 3, 'started', 7)))
    state = applyEvent(state, { type: 'message.delta', payload: { text: 'it.' } })
    expect(state.items.slice(-3).map(i => [i.kind, 'text' in i ? i.text : ''])).toEqual([['user', 'First'], ['user', 'Second'], ['assistant', 'On it.']])
  })

  it('puts a later message below the first, above a reply that already began', () => {
    let state = applyEvent(twoHeld(), { type: 'message.start', admission_id: 'adm-auto' })
    state = joinBatched(state, rows(row('adm-auto', 1, 'started', 7, { automation: true }), row('adm-1', 2, 'started', 7)))
    state = applyEvent(state, { type: 'message.delta', payload: { text: 'On it.' } })
    state = joinBatched(state, rows(row('adm-auto', 1, 'started', 7, { automation: true }), row('adm-1', 2, 'started', 7), row('adm-2', 3, 'started', 7)))
    expect(state.items.slice(-3).map(i => i.kind)).toEqual(['user', 'user', 'assistant'])
  })
})
