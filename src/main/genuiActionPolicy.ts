/** Host-side payload and acknowledgement policy. This module grants no authority:
 * only a future, authenticated document controller may call its dispatch path.
 * Keep the page's 120-unit ordinary-send rule in GenUI: its force option is
 * resolved before window.hermes.send/draft is called. The host independently
 * enforces the 500-unit absolute send ceiling and pre-model guards. */
export const GENUI_CHAT_BYTES = 256 * 1024
export const GENUI_DIRECT_UNITS = 500
export const GENUI_STATE_BYTES = 20 * 1024
export const GENUI_REQUEST_BYTES = 32 * 1024
const utf8 = new TextEncoder()
const invalidUnicode = /[\uD800-\uDFFF]/u
export type GenuiChatPlan = Readonly<{ operation: 'send' | 'draft'; text: string; guarded: boolean }>
export type GenuiChatResult = 'sent' | 'drafted' | 'blocked' | 'failed' | 'closed' | 'unknown'
export type GenuiSaveResult = 'saved' | 'failed' | 'unknown'

/** Matches the accepted GenUI actsBeforeTheModel rule; not a shell parser. */
export function genuiPreModelGuard(text: string): boolean {
  const cleaned = text.replace(/[\p{Cf}\p{Cc}]/gu, c => c === '\n' || c === '\t' ? c : '').trim()
  return /^[/@!]/.test(cleaned) || /@\w[\w-]*:|@(?:diff|staged)\b/.test(cleaned)
}

export function prepareGenuiChat(operation: unknown, text: unknown): GenuiChatPlan | null {
  if ((operation !== 'send' && operation !== 'draft') || typeof text !== 'string' ||
      text.length > GENUI_CHAT_BYTES || !text.trim() || invalidUnicode.test(text) || utf8.encode(text).length > GENUI_CHAT_BYTES) return null
  const guarded = operation === 'send' && genuiPreModelGuard(text)
  return Object.freeze({ operation: guarded || text.length > GENUI_DIRECT_UNITS ? 'draft' : operation, text, guarded })
}

/** 'blocked' is truthful only when a guarded send has actually been drafted.
 * Rejection, thrown transport, missing receipt and stale completion are never
 * converted into success. The caller maps exceptions to unknown and never retries. */
export function genuiChatReceipt(plan: GenuiChatPlan, receipt: unknown, current: boolean): GenuiChatResult {
  if (!current) return 'unknown'
  if (receipt === 'failed' || receipt === 'closed' || receipt === 'unknown') return receipt
  if (plan.operation === 'send' && receipt === 'sent') return 'sent'
  if (plan.operation === 'draft' && receipt === 'drafted') return plan.guarded ? 'blocked' : 'drafted'
  return 'unknown'
}

/** Bound traversal before serializing; clone plain JSON without calling getters,
 * toJSON or treating historical keys such as __proto__ as assignments. */
export function prepareGenuiState(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  let budget = GENUI_STATE_BYTES
  let floatAllowance = 0
  const ancestors = new Set<object>()
  const charge = (n: number) => { budget -= n; if (budget < 0) throw new Error('state limit') }
  const string = (s: string) => {
    if (s.length > budget || invalidUnicode.test(s)) throw new Error('invalid string')
    charge(utf8.encode(s).length + 2)
    return s
  }
  function copy(value: unknown, depth: number): unknown {
    if (depth > 128) throw new Error('state depth')
    if (value === null || typeof value === 'boolean') { charge(value === true || value === null ? 4 : 5); return value }
    if (typeof value === 'string') return string(value)
    if (typeof value === 'number' && Number.isFinite(value)) {
      const n = JSON.stringify(value)
      charge(n.length)
      // Python's float spelling can differ (e.g. 1e-7 -> 1e-07).
      // A small conservative allowance avoids accepting the exact boundary
      // on our spelling alone. The server remains authoritative.
      if (/[.eE]/.test(n)) floatAllowance += 4
      return value
    }
    if (!value || typeof value !== 'object' || ancestors.has(value)) throw new Error('non-JSON state')
    charge(2); ancestors.add(value)
    try {
      const keys = Reflect.ownKeys(value)
      if (keys.length > budget + 1) throw new Error('state entries')
      const data = (key: PropertyKey) => {
        const d = Object.getOwnPropertyDescriptor(value, key)
        if (!d || !d.enumerable || !('value' in d)) throw new Error('non-JSON entry')
        return copy(d.value, depth + 1)
      }
      if (Array.isArray(value)) {
        if (Object.getPrototypeOf(value) !== Array.prototype || value.length > budget || keys.length !== value.length + 1) throw new Error('non-JSON array')
        const out: unknown[] = []
        for (let i = 0; i < value.length; i++) { if (i) charge(2); out.push(data(String(i))) }
        return out
      }
      const proto = Object.getPrototypeOf(value)
      if (proto !== Object.prototype && proto !== null) throw new Error('non-JSON object')
      const out: Record<string, unknown> = Object.create(null)
      let entries = 0
      for (const key of keys) {
        if (typeof key !== 'string') throw new Error('non-JSON key')
        string(key); charge(2)
        if (entries++) charge(2)
        out[key] = data(key)
      }
      return out
    } finally { ancestors.delete(value) }
  }
  try {
    const state = copy(input, 0)
    const compact = JSON.stringify(state)
    const separators = (compact.match(/"(?:\\.|[^"\\])*"|[:,]/gs) ?? []).filter(token => token === ',' || token === ':').length
    const body = `{"state":${compact}}`
    if (utf8.encode(compact).length + separators + floatAllowance > GENUI_STATE_BYTES || utf8.encode(body).length > GENUI_REQUEST_BYTES) return null
    return body
  } catch { return null }
}

export function genuiSaveReceipt(receipt: unknown, current: boolean): GenuiSaveResult {
  return current && (receipt === 'saved' || receipt === 'failed') ? receipt : 'unknown'
}
