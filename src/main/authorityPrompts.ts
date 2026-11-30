/**
 * The session authority's approvals and questions (Hermes 0.23's gateway
 * listener, the Webapp), after the phone's (HermesClient.swift notePrompt,
 * AppState+Clarify.swift). The authority asks no server request: it sends
 * each prompt to every viewer of the chat as an event (`approval.request`,
 * `clarify.request`, one question per prompt), lists the ones still open in a
 * chat's snapshot (`prompts`), says `approval.settled` / `clarify.settled`
 * once one is answered anywhere or its turn ends, and takes the answer as
 * `approval.respond` / `clarify.respond`, fenced by the turn that asked
 * (`execution_generation`). Here they become Needs you's requests, drawn and
 * answered as Hermes' server requests are (issue 3626).
 */
import type { PendingRequest } from '../shared/ipc'

export type PromptKind = 'approval' | 'clarify'

/** What answering a prompt needs beyond its request: which kind and the turn that asked. */
export interface AuthorityPrompt {
  kind: PromptKind
  generation: number
}

type Row = Record<string, unknown>

const int = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) ? value : undefined)
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((c): c is string => typeof c === 'string') : [])

/**
 * A prompt's event payload or snapshot row as a request; null when it names
 * no prompt or no turn. `asking`: the generation that asked when the prompt
 * names none (a snapshot's running turn).
 */
export function promptRequest(
  sessionId: string,
  raw: unknown,
  eventKind?: PromptKind,
  asking?: number,
  receivedAt = Date.now()
): { entry: PendingRequest; prompt: AuthorityPrompt } | null {
  if (!sessionId || !raw || typeof raw !== 'object') return null
  const row = raw as Row
  const id = typeof row.prompt_id === 'string' ? row.prompt_id : ''
  const kind = row.kind === 'approval' || row.kind === 'clarify' ? row.kind : eventKind
  const generation = int(row.execution_generation) ?? asking
  if (!id || !kind || generation === undefined) return null
  const { prompt_id: _id, execution_generation: _generation, kind: _kind, request_id: _request, ...rest } = row
  const params: Row =
    kind === 'approval'
      ? rest
      : {
          // One question per prompt: its id is the prompt's, so an answer settles that prompt.
          questions: [{ qid: id, question: typeof rest.question === 'string' ? rest.question : '', choices: strings(rest.choices), multi_select: rest.multi_select === true }],
          ...(int(rest.timeout_s) !== undefined ? { timeout_s: rest.timeout_s } : {})
        }
  return { entry: { id, method: kind, sessionId, params, receivedAt, authority: true }, prompt: { kind, generation } }
}

/**
 * The words `clarify.respond` takes for what a card or a call answered: a
 * choice, the choices picked (joined as the card shows them), the user's own
 * words, or a batch's `{answers}` keyed by the prompt; empty skips.
 */
export function clarifyAnswer(promptId: string, result: Row): string {
  const said = (value: unknown): string | null =>
    typeof value === 'string' ? value : Array.isArray(value) ? strings(value).join(', ') : null
  const direct = said(result.answer)
  if (direct !== null) return direct
  const answers = result.answers && typeof result.answers === 'object' ? (result.answers as Row) : {}
  return said(answers[promptId]) ?? ''
}

/**
 * Which kept prompts of a chat a snapshot says are gone: the ones it could
 * have listed and doesn't, as the phone reads a resume (issue 3276). A prompt
 * a later turn asked while the snapshot was on its way stays, and so does one
 * the snapshot's own running turn asked, whose event can land after it.
 */
export function promptsGone(
  kept: readonly { id: string; sessionId: string; prompt: AuthorityPrompt }[],
  snapshot: Row,
  sessionIds: ReadonlySet<string>
): string[] {
  if (!Array.isArray(snapshot.prompts)) return []
  const listed = new Set(snapshot.prompts.map(p => (p && typeof p === 'object' ? (p as Row).prompt_id : undefined)).filter((id): id is string => typeof id === 'string'))
  const generation = int(snapshot.execution_generation)
  if (generation === undefined) return []
  const running = snapshot.running === true
  return kept
    .filter(k => sessionIds.has(k.sessionId) && !listed.has(k.id))
    .filter(k => k.prompt.generation < generation || (k.prompt.generation === generation && !running))
    .map(k => k.id)
}
