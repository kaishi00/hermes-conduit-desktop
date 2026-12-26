/**
 * Hermes' notice that a message waiting in a chat's queue won't run (`SessionAuthority._settle_cancelled`): one the user
 * took back or edited, one put into the running reply, or a background update a newer one replaced. It comes as a
 * `message.complete` with no text and no `status`, while another turn may be running in the chat. Read as that turn's
 * end, it told of a reply nobody wrote, drew the running reply as over and forgot what it had said so far.
 * A turn's own end always says its `status`.
 */
export function withdrawnFromQueue(event: { type: string; payload?: unknown }): boolean {
  if (event.type !== 'message.complete' || !event.payload || typeof event.payload !== 'object') return false
  const { outcome, status, text } = event.payload as { outcome?: unknown; status?: unknown; text?: unknown }
  return (outcome === 'cancelled' || outcome === 'steered') && status == null && !text
}
