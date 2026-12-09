/**
 * A call's request that waits for its reply, as far as its turn count goes: the finished-turn count of the chat it
 * was dispatched against, and whether that turn has started.
 */
export interface WaitingRequest {
  from: number
  started: boolean
}

/**
 * Issue 1501: on a long chat, a call drew the home chat's `running` / `turnsDone` while that chat's call was still
 * deciding whether its requests run in a side chat (`requestChatId: null`). A delegation arriving in that window is
 * dispatched with the home chat's count, while the send itself waits for the decision and the reply is matched
 * against the chat it went into; once the side chat is decided its own count (0) read as a finished turn, and the
 * model was told there was no reply.
 *
 * `drawn` is the chat the call was last drawn with. Called on every `requestChatId` change, this notices a request
 * that is still waiting for its reply when the chat is decided, and re-bases its count to the chat it went into.
 * It leaves the queue, the send and the props alone.
 *
 * `before === null` keeps a mode switch, where the chat may go to `null` from a chat, from moving an in-flight
 * request's baseline; `started` keeps a request the earlier chat already began answering untouched, since its
 * `from` now belongs to that turn. A prop a call omits counts as `null`, the undecided side chat.
 */
export function rebaseSideChatRequest(
  drawn: { current: string | null | undefined },
  requestChatId: string | null | undefined,
  request: WaitingRequest | null,
  turnsDone: number
): void {
  const before = drawn.current ?? null
  const after = requestChatId ?? null
  drawn.current = after
  if (before === null && after !== null && request && !request.started) request.from = turnsDone
}
