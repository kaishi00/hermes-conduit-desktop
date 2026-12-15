import { describe, expect, it } from 'vitest'
import { GatewayError } from '../src/renderer/src/gateway'
import { groupQueue, isAutomated, lostRows, queueCounts, queueFrom, queueRefusal, refusalMeansSettled, resendWords, shownQueue, waitingRows, type QueuedPrompt } from '../src/renderer/src/state/chatQueue'
import { addPendingUser, applyEvent, dropHeld, emptyTranscript, holdSent, reholdEdited, releaseHeld } from '../src/renderer/src/state/transcript'

describe('a chat’s queue on the Webapp', () => {
  it('reads Hermes’ pending rows, oldest first, with the verbs it serves', () => {
    const rows = queueFrom([
      { admission_id: 'b', input_id: 's2', text: 'second', status: 'queued', sequence: 2, controls: ['steer', 'replace'] },
      { admission_id: 'a', input_id: 's1', text: 'first', status: 'unknown', sequence: 1, execution_generation: 4, controls: [] },
      { admission_id: 'c', text: 'going in', status: 'started', sequence: 3, steering: true },
      { admission_id: '', status: 'queued' },
      { admission_id: 'd', status: 'weird' }
    ])!
    expect(rows.map(r => r.admissionId)).toEqual(['a', 'b', 'c'])
    expect(rows[1]).toMatchObject({ inputId: 's2', canSendNow: true, canEdit: true, steering: false })
    expect(lostRows(rows)).toMatchObject([{ admissionId: 'a', generation: 4 }])
    expect(waitingRows(rows).map(r => r.admissionId)).toEqual(['b'])
    // The dashboard's snapshot, or a session.info about something else, says nothing about the queue.
    expect(queueFrom(undefined)).toBeNull()
  })

  it('holds back a send Hermes lists for an instant in an idle chat, so the dock doesn’t flash on every send', () => {
    const sent = [{ admission_id: 'a', input_id: 's1', text: 'hello', status: 'queued', sequence: 1, controls: ['steer', 'replace'] }]
    // Hermes lists every send as queued as it takes it, then starts it: in an idle chat that first session.info says no turn runs.
    const idle = queueFrom(sent, { running: false, queue_held: false })!
    expect(idle[0].starting).toBe(true)
    expect(shownQueue(idle, new Set())).toEqual([])
    // Still waiting past its moment (a restart's queue): it shows.
    expect(shownQueue(idle, new Set(['a'])).map(r => r.admissionId)).toEqual(['a'])
    // Behind a running turn, held by a Stop, or behind a turn that started or was cut off, it waits for real and shows at once.
    for (const rows of [
      queueFrom(sent, { running: true }),
      queueFrom(sent, { running: false, queue_held: true }),
      queueFrom([...sent, { admission_id: 'z', text: 'cut off', status: 'unknown', sequence: 0 }], { running: false }),
      queueFrom([...sent, { admission_id: 'r', text: 'running', status: 'started', sequence: 0 }], { running: false })
    ]) expect(waitingRows(shownQueue(rows!, new Set())).map(r => r.admissionId)).toEqual(['a'])
    // A Hermes that doesn't say whether a turn runs keeps the rows drawn at once.
    expect(shownQueue(queueFrom(sent)!, new Set())).toHaveLength(1)
    expect(shownQueue(queueFrom(sent, {})!, new Set())).toHaveLength(1)
  })

  it('tells the gateway’s rows from yours and folds a run of the same automated words, every row kept in order', () => {
    const goal = '[Continuing toward your standing goal]\nGoal: ship it'
    const rows = queueFrom([
      { admission_id: 'b', text: '[IMPORTANT: results]', status: 'queued', sequence: 1, automation: true },
      { admission_id: 'c1', text: goal, status: 'queued', sequence: 2 },
      { admission_id: 'c2', text: goal, status: 'queued', sequence: 3, automation: true },
      { admission_id: 'u1', text: 'again', status: 'queued', sequence: 4 },
      { admission_id: 'u2', text: 'again', status: 'queued', sequence: 5 },
      { admission_id: 'p', text: 'pulse', status: 'queued', sequence: 6, display_kind: 'hidden' },
      // Hermes says it's the user's: pasted goal words stay theirs.
      { admission_id: 'm', text: goal, status: 'queued', sequence: 7, automation: false }
    ])!
    expect(rows.map(isAutomated)).toEqual([true, true, true, false, false, true, false])
    const groups = groupQueue(rows)
    expect(groups.map(g => g.map(r => r.admissionId))).toEqual([['b'], ['c1', 'c2'], ['u1'], ['u2'], ['p'], ['m']])
    expect(queueCounts(rows)).toBe('Yours: 3 · Automated: 4')
    expect(queueCounts(rows.filter(r => !isAutomated(r)))).toBe('3')
    const forwarded: QueuedPrompt = { admissionId: 'f', inputId: '', text: goal, status: 'queued', sequence: 1, canSendNow: false, canEdit: false, steering: false }
    expect(queueCounts([forwarded])).toBe('Automated: 1')
  })

  it('resends the typed words only, and says what became of a refused action', () => {
    expect(resendWords('@file:/tmp/a.png\n\nLook at this')).toBe('Look at this')
    expect(resendWords('@file:/tmp/a.png')).toBe('')
    expect(queueRefusal(new GatewayError('x', -32000, 'session_idle'))).toBe('No reply is running to send it into. It runs next.')
    expect(queueRefusal(new GatewayError('x', -32000, 'admission_terminal'))).toBe('That message isn’t waiting any more.')
    expect(queueRefusal(new Error('socket closed'))).toBe('Hermes couldn’t be reached. Check the queue before you try again.')
    expect(refusalMeansSettled(new GatewayError('not_found'))).toBe(true)
    expect(refusalMeansSettled(new GatewayError('x', 1, 'steer_unavailable'))).toBe(false)
  })

  it('keeps your queued message out of the transcript until its turn starts', () => {
    let state = applyEvent({ ...emptyTranscript, running: true }, { type: 'message.delta', payload: { text: 'Once upon ' } })
    state = addPendingUser(state, 'second', [], 'u-2')
    state = applyEvent(state, { type: 'message.delta', payload: { text: 'a time' } })
    state = holdSent(state, 'u-2', 'adm-2')
    // The reply its bubble split is one again.
    expect(state.items).toMatchObject([{ kind: 'assistant', text: 'Once upon a time', streaming: true }])
    state = applyEvent(state, { type: 'message.complete', payload: {} })
    // The listener names the admission on the event itself.
    state = applyEvent(state, { type: 'message.start', admission_id: 'adm-2' })
    expect(state.items.map(i => i.kind)).toEqual(['assistant', 'user'])
    expect(state.held).toEqual([])
  })

  it('marks a released held message and a live user.message as steers (issue 526)', () => {
    let state = holdSent(addPendingUser(emptyTranscript, 'turn left', [], 'u-1'), 'u-1', 'a1')
    expect(releaseHeld(state, 'a1', true).items).toMatchObject([{ kind: 'user', text: 'turn left', steer: true }])
    state = releaseHeld(state, 'a1')
    expect(state.items).toMatchObject([{ kind: 'user', text: 'turn left' }])
    expect(state.items[0]).not.toHaveProperty('steer')
    // A redirected correction carries display_kind steer; a queued one does not.
    const live = applyEvent(emptyTranscript, { type: 'user.message', payload: { text: 'turn left', display_kind: 'steer' } })
    expect(live.items).toMatchObject([{ kind: 'user', text: 'turn left', steer: true }])
  })

  it('drops a withdrawn one, moves an edited one, and brings a steered one back', () => {
    let state = holdSent(addPendingUser(emptyTranscript, 'hello', [], 'u-1'), 'u-1', 'a1')
    state = reholdEdited(state, 'a1', 'a2', 'hello there')
    expect(state.held).toMatchObject([{ admission: 'a2', item: { text: 'hello there' } }])
    expect(releaseHeld(state, 'a2').items).toMatchObject([{ kind: 'user', text: 'hello there' }])
    expect(dropHeld(state, 'a2').held).toEqual([])
  })
})
