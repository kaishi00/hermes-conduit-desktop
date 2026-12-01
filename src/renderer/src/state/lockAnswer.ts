/**
 * One answer to a question Hermes waits on, from its card or a live call.
 * A server request's batch locks each answer (`clarify.lock`) and the last
 * one settles it; the session authority's prompt is one question, answered
 * whole (`clarify.respond`, through the main process, issue 3626); a
 * relayed question drawn from its Needs you row answers through the plugin
 * (`/waiting/answer`), which hands it to the clarify loop as a call's answer.
 */
import type { PendingRequest } from '../../../shared/ipc'
import { gateway } from '../gateway'
import { noteRowSettled, waitingAnswerPath } from './needsYou'

/** Asks the waiting lists to read again: a relayed question answered here leaves them. */
export const WAITING_CHANGED = 'conduit:waiting-changed'

export interface LockResult {
  status?: string
  /** The questions still unanswered; empty once the request is settled. */
  remaining?: unknown
}

export async function lockAnswer(request: PendingRequest, questionId: string, answer: string | string[] | null): Promise<LockResult | null> {
  if (request.authority) {
    // Gone means answered elsewhere or its turn ended: Hermes no longer waits for it here.
    const ok = await window.conduit.answerRequest(request.id, { answer: answer ?? '' })
    return ok ? { status: 'ok', remaining: [] } : { status: 'expired' }
  }
  if (request.relay) {
    const reply = await gateway.http<{ status?: string; remaining?: unknown }>('POST', waitingAnswerPath(request.relay.profile), {
      request_id: request.relay.requestId,
      question_id: questionId,
      answer
    })
    const gone = reply?.status === 'not_waiting'
    const done = gone || (Array.isArray(reply?.remaining) && reply.remaining.length === 0)
    if (done) {
      noteRowSettled(request.relay.requestId)
      window.dispatchEvent(new Event(WAITING_CHANGED))
    }
    return gone ? { status: 'expired' } : { status: 'ok', remaining: reply?.remaining }
  }
  return gateway.rpc<LockResult>('clarify.lock', { request_id: request.id, question_id: questionId, answer })
}
