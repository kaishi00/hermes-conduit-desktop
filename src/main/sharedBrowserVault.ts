/**
 * Saved sign-ins filled into the shared browser from Hermes' credential
 * vault (Eric, 2026-11-29: the vault is honored here as in Hermes' own
 * browser). Hermes keeps the secret and writes the script that fills it
 * (`tools/browser_vault_preview.py`); this app only carries that script to
 * ONE document it pinned: `open` pins the page on screen and answers an
 * unguessable target, each `evaluate` runs in that document or not at all,
 * and `close` lets it go. A page that moved on, another tab picked, a chat
 * no longer shown or a paused bot refuses, so a sign-in never lands in a
 * page other than the one its site was checked on.
 *
 * Two askers, as in Hermes Desktop:
 * - the bot's `browser_vault` tool (target `preview`), through the chat's
 *   `preview.act` requests, pinned to the page of the bot whose chat asked;
 * - the user's key button in the browser's bar: the app pins the page first
 *   and asks Hermes to fill (`vault.preview.fill`); Hermes' scripts then come
 *   back with no chat, on the same connection, and the target alone says
 *   which page.
 *
 * The script and what the page answers hold the secret or stand beside it:
 * nothing here logs, keeps or repeats either, and a page's error is answered
 * with fixed words.
 */
import { randomUUID } from 'node:crypto'

export interface VaultDocument {
  tabId: string
  /** The document's number in the app (sharedBrowser.ts `pinned`). */
  document: number
  run(code: string): Promise<unknown>
}

/** Who a pin answers: the dashboard, and the chat that asked ('' for the user's own fill). */
export interface VaultScope {
  host: string
  sessionId: string
}

interface Binding extends VaultScope {
  key: string
  page: VaultDocument
  expires: number
}

export type VaultAnswer = { success: true; target?: string; result?: unknown } | { success: false; error: string }

export const VAULT_NO_PAGE = 'No page is open in the browser beside this chat.'
export const VAULT_CHANGED = 'The page changed since it was picked. Open a new target.'
export const VAULT_INTERRUPTED = 'The vault action was interrupted.'
export const VAULT_PAGE_FAILED = 'The page could not complete the vault action.'
export const VAULT_PAUSED = 'The user paused you in this browser.'
export const VAULT_INVALID = 'The vault operation is invalid.'

/** A bot's pin lasts one vault operation with its prompts; the user's, one fill. */
export const BOT_PIN_MS = 5 * 60_000
export const USER_PIN_MS = 60_000
const MOST_PINS = 16

export interface VaultRequest {
  operation: 'open' | 'evaluate' | 'close'
  target: string
  expression: string
}

/** A `preview.act` request's vault part; null for one that isn't well formed. */
export function vaultRequest(params: Record<string, unknown>): VaultRequest | null {
  const vault = params.vault && typeof params.vault === 'object' ? (params.vault as Record<string, unknown>) : {}
  const operation = vault.operation
  const target = typeof vault.target === 'string' ? vault.target : ''
  const expression = typeof vault.expression === 'string' ? vault.expression : ''
  if (operation === 'open') return { operation, target: '', expression: '' }
  if (operation === 'close' && target) return { operation, target, expression: '' }
  if (operation === 'evaluate' && target && expression) return { operation, target, expression }
  return null
}

export class VaultPins {
  private readonly pins = new Map<string, Binding>()

  constructor(
    private readonly deps: {
      /** Whether a pinned document is still the one on screen in its browser. */
      shows(key: string, page: VaultDocument): boolean
      now?: () => number
    }
  ) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private prune(room = false): void {
    const now = this.now()
    for (const [target, pin] of this.pins) if (pin.expires <= now) this.pins.delete(target)
    while (room && this.pins.size >= MOST_PINS) {
      const oldest = this.pins.keys().next().value
      if (oldest === undefined) return
      this.pins.delete(oldest)
    }
  }

  /** Pins a browser's page for one asker; the target is never shown to the page or the bot. */
  open(scope: VaultScope, key: string, page: VaultDocument, lastsMs: number): string {
    this.prune(true)
    const target = randomUUID()
    this.pins.set(target, { ...scope, key, page, expires: this.now() + lastsMs })
    return target
  }

  /** The pin a target names, when it is this asker's. */
  private pin(scope: VaultScope, target: string): Binding | null {
    this.prune()
    const pin = this.pins.get(target)
    return pin && pin.host === scope.host && pin.sessionId === scope.sessionId ? pin : null
  }

  /** The browser a target is pinned in, for its asker. */
  keyOf(scope: VaultScope, target: string): string | null {
    return this.pin(scope, target)?.key ?? null
  }

  /**
   * Runs Hermes' script in the pinned document. Null for a target that isn't
   * this app's to answer (another client's): the request is declined, so
   * Hermes asks the others. `refused` says why the app won't run it now (the
   * bot is paused, its chat is no longer shown), or null to go on.
   */
  async evaluate(scope: VaultScope, target: string, expression: string, refused: (key: string) => string | null, signal?: AbortSignal): Promise<VaultAnswer | null> {
    const pin = this.pin(scope, target)
    if (!pin) return null
    const stopped = (): VaultAnswer | null => {
      if (signal?.aborted) return { success: false, error: VAULT_INTERRUPTED }
      const why = refused(pin.key)
      if (why) return { success: false, error: why }
      // Read again each time: the pin may have been closed, or the page moved on, while the script ran.
      if (this.pins.get(target) !== pin || !this.deps.shows(pin.key, pin.page)) return { success: false, error: VAULT_CHANGED }
      return null
    }
    const before = stopped()
    if (before) return before
    try {
      const result = await pin.page.run(expression)
      return stopped() ?? { success: true, result: result === undefined ? null : result }
    } catch {
      // The page's error can quote the script, and the script holds the secret.
      return { success: false, error: VAULT_PAGE_FAILED }
    }
  }

  /** Lets a pin go when its operation is over; null for a target that isn't this asker's. */
  close(scope: VaultScope, target: string): VaultAnswer | null {
    if (!this.pin(scope, target)) return null
    this.pins.delete(target)
    return { success: true }
  }

  /** Drops a pin whose fill never reached Hermes. */
  forget(target: string): void {
    this.pins.delete(target)
  }
}

/** A saved sign-in, as Hermes lists it: never its password. */
export interface VaultLogin {
  id: string
  label: string
  identifier: string
}

/** A page's origin, for http and https pages. */
export function pageOrigin(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null
  } catch {
    return null
  }
}

/** The sign-ins saved for exactly this origin, the rule Hermes fills by: no parent site, no wildcard. */
export function loginsFor(answer: unknown, origin: string): VaultLogin[] {
  const items = (answer as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return []
  return items.flatMap(raw => {
    const item = raw as Record<string, unknown> | null
    if (!item || item.kind !== 'login' || typeof item.id !== 'string' || !item.id) return []
    const allowed = Array.isArray(item.allowed_origins) ? item.allowed_origins : []
    if (item.origin !== origin && !allowed.includes(origin)) return []
    return [{ id: item.id, label: typeof item.label === 'string' ? item.label : '', identifier: typeof item.identifier === 'string' ? item.identifier : '' }]
  })
}

/** What Hermes answered a fill with: how many fields, or why not. */
export function fillOutcome(answer: unknown): { filled: number } | { failed: 'locked' | 'other' } {
  const out = answer as { success?: unknown; filled_fields?: unknown; error_type?: unknown } | null
  if (out?.success === true) return { filled: Array.isArray(out.filled_fields) ? out.filled_fields.length : typeof out.filled_fields === 'number' ? out.filled_fields : 1 }
  return { failed: out?.error_type === 'unlock_required' ? 'locked' : 'other' }
}
