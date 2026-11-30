/**
 * One answer to a question Hermes waits on, from its card or a live call.
 * A server request's batch locks each answer (`clarify.lock`) and the last
 * one settles it; the session authority's prompt is one question, answered
 * whole (`clarify.respond`, through the main process, issue 3626).
 */
import type { PendingRequest } from '../../../shared/ipc'
import { gateway } from '../gateway'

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
  return gateway.rpc<LockResult>('clarify.lock', { request_id: request.id, question_id: questionId, answer })
}
