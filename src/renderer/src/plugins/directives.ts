/**
 * Hermes Desktop's transcript directives (`transcript.directives`): a plugin
 * claims a name and the agent draws its component inline in a reply by
 * writing `::name{key="value"}` where a word starts. The claim is the guard:
 * a name no plugin that is on claimed stays the text it was (or, for the
 * `::name{key="value"}` form, Conduit's card for Hermes Desktop,
 * desktopCards.ts). First registration wins a name. Attributes are model
 * output: plugins check their own. No React here.
 */
import { computed } from 'nanostores'
import { $contributions, isLive, type Contribution } from './contributions'

export const TRANSCRIPT_DIRECTIVE_AREA = 'transcript.directives'

export interface DirectiveClaim {
  /** The contribution's id, `<plugin id>:<its own id>`. */
  key: string
  pluginId: string
  render: (props: DirectiveProps) => unknown
}

/** What a claimed directive's `render` is handed, as Hermes Desktop hands it. */
export interface DirectiveProps {
  attrs: Readonly<Record<string, string>>
  source: string
  streaming: boolean
  sessionId: string | null
}

export interface ParsedDirective {
  name: string
  attrs: Record<string, string>
  source: string
}

const NAME = /^[a-z][a-z0-9-]{0,63}$/

/** The names plugins that are on claim, each to the plugin that registered it first. */
export function directiveClaims(all: readonly Contribution[]): Map<string, DirectiveClaim> {
  const claims = new Map<string, DirectiveClaim>()
  for (const each of all) {
    if (each.area !== TRANSCRIPT_DIRECTIVE_AREA || !isLive(each)) continue
    const data = (each.data ?? {}) as { name?: unknown; render?: unknown }
    const name = typeof data.name === 'string' ? data.name.trim().toLowerCase() : ''
    if (!NAME.test(name) || typeof data.render !== 'function') continue
    if (claims.has(name)) {
      if (claims.get(name)!.pluginId !== each.pluginId) console.warn(`[plugin ${each.pluginId}] ::${name} is already claimed by ${claims.get(name)!.pluginId}`)
      continue
    }
    claims.set(name, { key: each.id, pluginId: each.pluginId, render: data.render as DirectiveClaim['render'] })
  }
  return claims
}

/** The claims now, for the transcript to read. */
export const $directiveClaims = computed($contributions, directiveClaims)

/** Hermes' cap on a directive's brace body: two signed links and a title fit. */
export const DIRECTIVE_BODY_MAX = 2048

// `::name` or `::name{…}` where a word starts, as Hermes Desktop reads it (so `std::vector` never is one).
const DIRECTIVE = new RegExp(String.raw`(?<=^|\s)::([a-z][a-z0-9-]{0,63})(?:\{([^{}]{0,${DIRECTIVE_BODY_MAX}})\})?`, 'g')
// `key="value"`, or single quotes, which models write too.
const ATTRIBUTE = /([a-z][\w-]{0,63})=(?:"([^"]*)"|'([^']*)')/gi

export function directiveAttributes(body: string | undefined): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const pair of (body ?? '').matchAll(ATTRIBUTE)) attrs[pair[1]!.toLowerCase()] = (pair[2] ?? pair[3] ?? '').replace(/^<(https?:\/\/[^<>\s]+)>$/i, '$1')
  return attrs
}

/**
 * The directives in a run of text, Hermes' way, with the text between them, in order; null when there is none. A name
 * whose brace never closes (or runs past the cap) is no directive: half of one would drop its attributes unseen.
 */
export function hermesDirectives(text: string, glued = false): (string | ParsedDirective)[] | null {
  if (!text.includes('::') || text.length > 4800) return null
  const out: (string | ParsedDirective)[] = []
  let at = 0
  for (const match of text.matchAll(DIRECTIVE)) {
    const start = match.index!
    // `glued`: the text follows something else on its line (another directive), so its start is no word start.
    if (glued && start === 0) continue
    if (match[2] === undefined && text[start + match[0].length] === '{') continue
    if (start > at) out.push(text.slice(at, start))
    out.push({ name: match[1]!, attrs: directiveAttributes(match[2]), source: match[0] })
    at = start + match[0].length
  }
  if (!out.length) return null
  if (at < text.length) out.push(text.slice(at))
  return out
}
