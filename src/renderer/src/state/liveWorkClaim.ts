/**
 * A live voice that says work is done, or that it's about to do it, without
 * handing anything over (hermes-conduit issue 5324): "I've created the note."
 * with no tool called. Nothing runs, and nothing on the call shows it.
 *
 * Kept from what happened on the call: the user asked for something, and no
 * tool call, delegation or result has come since. Only then are the voice's own
 * words read, and it's told that nothing ran. Conduit never sends the request
 * itself on such a guess. English only; the rule in every call's instructions
 * covers the other languages. The phone's twin is Shared/GeminiLive/LiveWorkClaim.swift.
 */

/** The voice has this long after its turn to make the call it talked about. */
export const CLAIM_GRACE_MS = 4000
/** A transcript lags the voice: words that land this soon after a call were said before it. */
export const LATE_WORDS_MS = 3000

/**
 * Tools that only look something up: calling one does nothing the user asked to have done. Not list_jobs,
 * read_last_reply or read_chat: what they return can truly say that earlier work is done.
 */
const LOOKUPS = new Set(['web_search', 'recall_memory', 'find_chat', 'open_chat', 'conduit_health', 'conduit_location'])

const DONE_VERBS = 'created|updated|added|saved|sent|edited|deleted|removed|renamed|scheduled|booked|recorded|logged|set up|written|wrote|changed|moved'
const DO_VERBS = 'create|update|add|save|send|edit|delete|remove|rename|schedule|book|record|log|set up|write|change|move'
const THINGS = 'note|file|document|list|reminder|event|message|email|task|change|entry|page'
/** "I've created the note", "I just added that", "I've made the change". */
const DONE = new RegExp(
  `\\b(?:i've|i have|i)(?: (?:just|now|already|also|gone ahead and|went ahead and))* (?:(?:${DONE_VERBS})\\b(?! (?:up|on|my mind)\\b)|made (?:a|an|the|that|those|your) (?:[a-z]+ )?(?:${THINGS})s?\\b)`
)
/** "The note has been updated", "Your reminder is set up". */
const DONE_TO = new RegExp(`\\b(?:the|your|that) (?:[a-z]+ ){0,2}(?:${THINGS})s? (?:has been|have been|is|are)(?: now)? (?:${DONE_VERBS})\\b`)
const ALL_DONE = /^(?:(?:okay|ok|alright|great|sure|there|right)[, ]+)*(?:it's|that's|it is|that is|all)(?: (?:now|all))? (?:done|set|saved|updated|created|added|sent|scheduled|booked)$/
/** "Got it, I'll update it." */
const WILL_DO = new RegExp(
  `^(?:(?:okay|ok|sure|alright|all right|right|got it|yes|yep|of course|absolutely|no problem|sure thing|great)[, ]+)*(?:i'll|i will|i'm going to|let me)(?: (?:just|now|also|go ahead and))* (?:(?:${DO_VERBS})\\b(?! (?:up|on|the subject)\\b)|make (?:a|an|the|that|those|your) (?:[a-z]+ )?(?:${THINGS})s?\\b)`
)
const HEDGE = /\b(?:can|could|should|shall|would|might|may|if|once|when|after|before|until|unless|not|never|nothing|unable|want me|wish)\b|n't\b/
/** A promise longer than this is an answer that happens to open like one. */
const PROMISE_WORDS = 12

/** Whether the voice's turn says work was done, or is about to be. */
export function claimsWork(text: string): boolean {
  const normalized = text.toLowerCase().replace(/\u2019/g, "'").trim()
  // A turn that ends asking waits for the user.
  if (!normalized || normalized.endsWith('?')) return false
  return (normalized.match(/[^.!?\n]+[.!?\n]?/g) ?? []).some(part => {
    if (part.endsWith('?')) return false
    const line = part.replace(/[.!\n]+$/, '').trim()
    if (ALL_DONE.test(line)) return true
    const done = DONE.exec(line) ?? DONE_TO.exec(line)
    // "If I've created …", "I can't say the note has been …": only what comes first can take it back.
    if (done && !HEDGE.test(line.slice(0, done.index))) return true
    return WILL_DO.test(line) && line.split(/\s+/).length <= PROMISE_WORDS && !HEDGE.test(line)
  })
}

const PLEASANTRY = /^(?:(?:thanks|thank you|okay|ok|great|cool|nice|perfect|awesome|good|got it|alright|wow|hello|hi|hey|bye|goodbye|so much|very much|a lot)\b[\s,.!]*)+$/
const STATUS_QUESTION = /^(?:(?:so|and|but|okay|ok|hey|wait|um|well)[\s,]+)*(?:did|have you|has|is|are|was|were|what|when|where|which|who|why|how)\b/

/** Whether the user's words can ask for work: not thanks, nor a question about how things stand. */
export function asksForWork(text: string): boolean {
  const words = text.toLowerCase().replace(/\u2019/g, "'").trim()
  return !!words && !PLEASANTRY.test(words) && !STATUS_QUESTION.test(words)
}

/** Told to the voice (written for the model, so not translated). `handOff`: how this mode hands work over. */
export const workClaimNote = (handOff: string): string =>
  `[Conduit: nothing has run for what the user last asked. You called nothing, so nothing was started, created, changed, saved or sent. If you told them it's done, or that you'd do it, put that right now: ${handOff}, with their complete request, and tell them in a few words that it wasn't done yet and you're doing it now. If it can't be done, say plainly that it isn't done. If a result earlier on this call or in this chat already told you it was done, or you were only talking, leave it at that and don't mention this note.]`

export const ASK_THREAD_CLAIM_NOTE = workClaimNote('call the tool that does it (send_request if a request waited for their yes and they gave it, ask_thread when no other fits)')
export const DELEGATION_CLAIM_NOTE = workClaimNote('delegate it')

export class LiveWorkClaim {
  /** The user asked for something and nothing has been handed over since. */
  private owed = false
  /** `owed` as the utterance still being heard began. */
  private owedBefore = false
  private actedAt = Number.NEGATIVE_INFINITY
  private heardAt = Number.NEGATIVE_INFINITY
  private claimedAt: number | null = null

  /** The user's words: a whole utterance, or with `more` the same one so far. `saidAt`: when they were said, where the mode knows. */
  heard(text: string, { at = Date.now(), saidAt = at - LATE_WORDS_MS, more = false }: { at?: number; saidAt?: number; more?: boolean } = {}): void {
    if (!text.trim()) return
    this.heardAt = at
    if (!more) this.owedBefore = this.owed
    // Said before the call that already took them.
    if (saidAt <= this.actedAt) return
    this.owed = this.owedBefore || asksForWork(text)
  }

  /** Work was handed over, or a result of some came back. */
  acted(tool?: string, at = Date.now()): void {
    if (tool && LOOKUPS.has(tool)) return
    this.owed = this.owedBefore = false
    this.claimedAt = null
    this.actedAt = at
  }

  /** The voice's finished words. */
  said(text: string, at = Date.now()): void {
    if (!text.trim()) return
    if (this.owed && claimsWork(text)) this.claimedAt = at
    // It answered newer words without claiming anything ("Sure, never mind.").
    else if (this.claimedAt !== null && this.heardAt > this.claimedAt) this.claimedAt = null
  }

  /** Whether to tell the voice now that nothing ran: once per request. */
  take(at = Date.now()): boolean {
    if (this.claimedAt === null || at - this.claimedAt < CLAIM_GRACE_MS || at - this.heardAt < CLAIM_GRACE_MS) return false
    this.claimedAt = null
    this.owed = this.owedBefore = false
    return true
  }
}
