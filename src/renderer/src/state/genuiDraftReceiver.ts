import type { GenuiDraftRequest, GenuiFocus } from '../../../shared/ipc'
import { chatDraft, draftStoreKey, type DraftStore } from './composerDrafts'

/** One receiver per visible focus lifetime. Never acknowledge a stale, replayed or ambiguous insertion. */
export function genuiDraftReceiver(focus: GenuiFocus | null, epoch: string, drafts: DraftStore, ack: (id: string, inserted: boolean) => void): (request: GenuiDraftRequest) => void {
  const seen = new Set<string>()
  return request => {
    if (!focus || !request || request.epoch !== epoch || request.focus?.host !== focus.host ||
        request.focus.profile !== focus.profile || request.focus.conversation !== focus.conversation ||
        typeof request.id !== 'string' || seen.has(request.id) || seen.size >= 256 || typeof request.text !== 'string') return
    seen.add(request.id)
    try {
      const inserted = drafts.insertGenuiDraft(draftStoreKey(focus.host, chatDraft(focus.profile, focus.conversation)), request.text)
      ack(request.id, inserted)
    } catch { /* No acknowledgement for an ambiguous insertion; never retry. */ }
  }
}
