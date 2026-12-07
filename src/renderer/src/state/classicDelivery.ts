import { GatewayError } from '../gateway'

/**
 * One Classic voice utterance, one submit. What the call may know about it afterwards:
 * - refused: the gateway (or this app, before dispatch) proved nothing was admitted. Safe to say so.
 * - accepted: the gateway admitted it. `phase` says queued / running; `persisted` only when it named the durable user row.
 * - unknown: the submit was dispatched and the answer was lost. Never resent from here.
 */
export type DeliveryReceipt =
  | { kind: 'refused'; id: string; reason: string }
  | { kind: 'accepted'; id: string; phase: 'queued' | 'running'; persisted: boolean; admissionId: string | null }
  | { kind: 'unknown'; id: string }

/** What the attempt is bound to: a change in any of these before dispatch refuses it; none retargets it. */
export interface DeliveryBinding {
  profile: string | undefined
  chatId: string | null
  liveId: string | null
  /** Bumped whenever the call's runtime is replaced. */
  generation: number
}

/** Opaque, carries nothing of the words. */
export const newDeliveryId = (): string => `cv-${crypto.randomUUID()}`

export const sameBinding = (a: DeliveryBinding, b: DeliveryBinding): boolean =>
  a.profile === b.profile && a.chatId === b.chatId && a.liveId === b.liveId && a.generation === b.generation

/** The gateway's answer to prompt.submit, read for admission only. Legacy replies with a status admit without proving a row. */
export function receiptFromResult(id: string, result: unknown): DeliveryReceipt {
  const r = (result ?? {}) as { status?: unknown; admission_id?: unknown; user_row_id?: unknown; voice_stopped?: unknown }
  if (r.voice_stopped === true) return { kind: 'refused', id, reason: 'voice_stopped' }
  const admissionId = typeof r.admission_id === 'string' && r.admission_id ? r.admission_id : null
  const persisted = typeof r.user_row_id === 'number'
  if (r.status === 'queued') return { kind: 'accepted', id, phase: 'queued', persisted, admissionId }
  if (r.status === 'streaming' || r.status === 'started' || r.status === 'steered' || r.status === 'redirected') return { kind: 'accepted', id, phase: 'running', persisted, admissionId }
  // An answer that doesn't say it admitted anything proves nothing either way.
  return { kind: 'unknown', id }
}

/** A failed submit: only an answer from the gateway proves a refusal; a lost transport doesn't. */
export function receiptFromError(id: string, e: unknown): DeliveryReceipt {
  if (e instanceof GatewayError && typeof e.code === 'number') return { kind: 'refused', id, reason: e.reason ?? `code_${e.code}` }
  return { kind: 'unknown', id }
}

/** A line safe to log: ids, phase, result code. Never words, errors or audio. */
export const receiptLog = (r: DeliveryReceipt, at: number): string =>
  `voice-delivery id=${r.id} at=${at} result=${r.kind}${r.kind === 'accepted' ? ` phase=${r.phase} persisted=${r.persisted}` : r.kind === 'refused' ? ` reason=${r.reason.replace(/[^\w.-]/g, '').slice(0, 40)}` : ''}`

/** The options a call's send carries; `once` is Classic voice only. */
export interface SendOpts {
  takeOver?: boolean
  spoken?: boolean
  once?: { id: string; stillBound: () => boolean; onReceipt: (receipt: DeliveryReceipt) => void }
}
