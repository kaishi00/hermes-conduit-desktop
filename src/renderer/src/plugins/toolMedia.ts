/**
 * Hermes Desktop's tool media renderers (`transcript.toolMedia`): a plugin
 * draws the `MEDIA:` files its package's own tools produced, in place of
 * Conduit's built-in card or picture. Ownership is provenance, never file
 * type: the producer is the earliest successful tool call, up to the reply,
 * whose result names the whole path (a path the user named first has none),
 * and a claim counts only when the plugin is the desktop half of the package
 * Hermes says registered that tool (`plugins.manage list`, each row's
 * `tools`). Anything else keeps the built-in card. After Hermes Desktop's
 * lib/tool-media-renderers.ts. No React here.
 */
import { atom, computed } from 'nanostores'
import { gateway } from '../gateway'
import type { TranscriptItem } from '../state/transcript'
import { $contributions, isLive, type Contribution } from './contributions'
import { $plugins } from './pluginList'

export const TOOL_MEDIA_RENDERER_AREA = 'transcript.toolMedia'

export interface ToolMediaClaim {
  /** The contribution's id, `<plugin id>:<its own id>`. */
  key: string
  pluginId: string
  tools: readonly string[]
  render: (props: unknown) => unknown
}

/** The renderers plugins that are on registered, in registration order (the first matching owned claim wins). */
export function toolMediaClaims(all: readonly Contribution[]): ToolMediaClaim[] {
  return all.flatMap(each => {
    if (each.area !== TOOL_MEDIA_RENDERER_AREA || !isLive(each)) return []
    const data = (each.data ?? {}) as { tools?: unknown; render?: unknown }
    if (typeof data.render !== 'function' || !Array.isArray(data.tools)) return []
    const tools = data.tools.filter((tool): tool is string => typeof tool === 'string' && !!tool)
    return tools.length ? [{ key: each.id, pluginId: each.pluginId, tools, render: data.render as ToolMediaClaim['render'] }] : []
  })
}

export const $toolMediaClaims = computed($contributions, toolMediaClaims)

// --- the producing call ------------------------------------------------------------------

/** A tool call as a renderer is handed it. */
export interface ProducingCall {
  toolName: string
  toolCallId: string
  args: Record<string, unknown>
  result: unknown
}

const MAX_LEAVES = 2_000
const MAX_PARSE_CHARS = 2_000_000

/** The texts a value carries, a JSON string's leaves read too, so an escaped path reads as the path. */
function textLeaves(value: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length >= MAX_LEAVES || depth > 6) return out
  if (typeof value === 'string') {
    out.push(value)
    const head = value.trimStart()[0]
    if ((head === '{' || head === '[' || head === '"') && value.length <= MAX_PARSE_CHARS) {
      try {
        const parsed: unknown = JSON.parse(value)
        if (parsed !== value) textLeaves(parsed, out, depth + 1)
      } catch {
        // Plain text that starts with a bracket.
      }
    }
  } else if (value && typeof value === 'object') {
    for (const item of Array.isArray(value) ? value : Object.values(value)) textLeaves(item, out, depth + 1)
  }
  return out
}

const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i

/** One spelling for a path: `file://` unwrapped, and a Windows path with `/` and in lower case. */
function canonical(text: string, windows: boolean): string {
  const unwrapped = text.replace(/file:\/\/(?:\/(?=[a-z]:))?/gi, '')
  return windows ? unwrapped.replace(/\\/g, '/').toLowerCase() : unwrapped
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// A path goes on through these; anything else (a space, a quote, `:`, a bracket, a sentence's last `.`) ends it.
const PATH_CHAR = String.raw`[\p{L}\p{N}_\-~%+@/\\]`

/** Whether `text` names `needle` as a whole path: not inside `/out/a.glb.bak` or `/x/out/a.glb`. */
export function namesWholePath(text: string, needle: string): boolean {
  if (!needle || !text.includes(needle)) return false
  return new RegExp(`(?<!${PATH_CHAR}|\\.)${escapeRegExp(needle)}(?!${PATH_CHAR}|\\.${PATH_CHAR})`, 'u').test(text)
}

const parsed = (value: string | undefined): unknown => {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length <= MAX_PARSE_CHARS) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return value
    }
  }
  return value
}

/** A call that failed produced nothing: its result says `success: false` or carries an `error`. */
function failed(result: unknown): boolean {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false
  const { error, success } = result as { error?: unknown; success?: unknown }
  return success === false || (error !== undefined && error !== null && error !== false && error !== '')
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** The tool a call really ran: the deferred-tool bridge (`tool_call`) runs one named tool per call. */
export function effectiveCall(call: ProducingCall): ProducingCall {
  if (call.toolName !== 'tool_call') return call
  let calls: unknown = call.args.calls ?? (typeof call.args.name === 'string' && call.args.name.trim() ? [{ name: call.args.name, arguments: call.args.arguments }] : null)
  if (typeof calls === 'string') calls = parsed(calls)
  if (calls && typeof calls === 'object' && !Array.isArray(calls)) calls = [calls]
  if (!Array.isArray(calls) || calls.length !== 1) return call
  const entry = record(calls[0])
  const name = typeof entry.name === 'string' ? entry.name.trim() : ''
  if (!name || name === 'tool_call') return call
  const args = typeof entry.arguments === 'string' ? parsed(entry.arguments.trim() || '{}') : entry.arguments
  return { ...call, toolName: name, args: record(args) }
}

/**
 * The items `producingCall` reads for the reply `upTo`: the user and tool items up to it. `before` comes back while
 * they're the same items, so a memo keyed on the list scans again for a new message or a finished tool, not for each
 * streaming frame, which renews only the reply (issue 1818). Null when `upTo` isn't in the chat.
 */
export function scannedItems(items: readonly TranscriptItem[], upTo: string, before?: readonly TranscriptItem[] | null): readonly TranscriptItem[] | null {
  const end = items.findIndex(item => item.key === upTo)
  if (end < 0) return null
  const next = items.slice(0, end + 1).filter(item => item.kind === 'user' || item.kind === 'tool')
  return before && before.length === next.length && before.every((item, i) => item === next[i]) ? before : next
}

/**
 * The call whose result produced `path`, read from the chat up to the item `upTo`. The earliest mention wins, since a
 * file is made once and later calls only name it; a path the user named first has no producer, and a failed call
 * produced nothing.
 */
export function producingCall(items: readonly TranscriptItem[], upTo: string | null, path: string): ProducingCall | null {
  // Null reads them all: a list `scannedItems` already cut at the reply.
  const end = upTo === null ? items.length - 1 : items.findIndex(item => item.key === upTo)
  if (end < 0) return null
  const bare = canonical(path, false)
  const windows = WINDOWS_PATH.test(bare)
  const needles = [...new Set([bare, decoded(bare)].map(p => canonical(p, windows)))].filter(Boolean)
  const names = (value: unknown) => textLeaves(value).some(text => needles.some(needle => namesWholePath(canonical(text, windows), needle)))
  for (let at = 0; at <= end; at++) {
    const item = items[at]!
    if (item.kind === 'user') {
      if (names(item.text) || names((item.attachments ?? []).map(a => a.value))) return null
    } else if (item.kind === 'tool' && item.status === 'done' && item.result !== undefined) {
      const result = parsed(item.result)
      if (!failed(result) && names(item.result)) return { toolName: item.name, toolCallId: item.toolId, args: record(parsed(item.args)), result }
    }
  }
  return null
}

// --- who owns a tool -----------------------------------------------------------------------

/** One package's row: the names it goes by, and the tools its own code registered. */
export interface ToolOwner {
  names: ReadonlySet<string>
  tools: ReadonlySet<string>
}

/** `plugins.manage list`'s rows, as owners: a row is known by its key, its name and its folder. */
export function ownersFrom(answer: unknown): ToolOwner[] {
  const rows = Array.isArray(record(answer).plugins) ? (record(answer).plugins as unknown[]) : []
  return rows.flatMap(raw => {
    const row = record(raw)
    const tools = Array.isArray(row.tools) ? row.tools.filter((tool): tool is string => typeof tool === 'string' && !!tool) : []
    if (!tools.length) return []
    const folder = typeof row.install_dir === 'string' ? (row.install_dir.split(/[\\/]/).filter(Boolean).pop() ?? '') : ''
    const names = [row.key, row.name, folder].filter((name): name is string => typeof name === 'string' && !!name)
    return [{ names: new Set(names), tools: new Set(tools) }]
  })
}

export const claimMatches = (pattern: string, tool: string): boolean => (pattern.endsWith('*') ? pattern.length > 1 && tool.startsWith(pattern.slice(0, -1)) : tool === pattern)

const warned = new Set<string>()

/**
 * The first claim on `tool` whose plugin is the desktop half of the package that owns it. A matching claim from any
 * other plugin (a core tool, another package's, a standalone desktop plugin) is refused, with one warning once the
 * owners are known (`known`: read at least once).
 */
export function claimFor(claims: readonly ToolMediaClaim[], tool: string, owners: readonly ToolOwner[], packageOf: (pluginId: string) => string | null, known = true): ToolMediaClaim | null {
  const owner = owners.find(each => each.tools.has(tool)) ?? null
  for (const claim of claims) {
    if (!claim.tools.some(pattern => claimMatches(pattern, tool))) continue
    const pkg = packageOf(claim.pluginId)
    if (owner && pkg && owner.names.has(pkg)) return claim
    const note = `${claim.key}\n${tool}`
    if ((owner || known) && !warned.has(note)) {
      warned.add(note)
      console.warn(`[plugin ${claim.pluginId}] its media renderer claims ${tool}, a tool ${owner ? 'its package didn’t register' : 'no package registered'}: refused`)
    }
  }
  return null
}

/** The package a running plugin is the desktop half of, or null for a standalone one. */
export function packageOf(pluginId: string): string | null {
  return $plugins.get().find(each => each.id === pluginId && each.state === 'on')?.packageName ?? null
}

type Reader = (profile: string) => Promise<unknown>
let read: Reader = profile => gateway.rpc('plugins.manage', { action: 'list', profile })

/** Tests read owners from elsewhere. */
export function setToolOwnerReader(reader: Reader): void {
  read = reader
  forgetToolOwners()
}

// Owners by profile, read once a renderer needs them; a read that fails, or a claimed tool nobody owns yet (an MCP
// server still connecting), asks again on a growing wait, a few times.
const BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000]
const owners = new Map<string, { list: ToolOwner[] | null; reading: boolean; tries: number; timer?: ReturnType<typeof setTimeout> }>()
/** Moves on each answer, for the transcript to draw again. */
export const $toolOwnersRead = atom(0)

function load(profile: string): void {
  const entry = owners.get(profile)!
  entry.reading = true
  void read(profile)
    .then(ownersFrom, () => null)
    .then(list => {
      if (owners.get(profile) !== entry) return
      entry.reading = false
      if (list) entry.list = list
      else retry(profile)
      $toolOwnersRead.set($toolOwnersRead.get() + 1)
    })
}

function retry(profile: string): void {
  const entry = owners.get(profile)
  if (!entry || entry.timer || entry.reading || entry.tries >= BACKOFF_MS.length) return
  entry.timer = setTimeout(() => {
    entry.timer = undefined
    if (owners.get(profile) === entry) load(profile)
  }, BACKOFF_MS[entry.tries++])
}

/** What the profile's packages own, as last read; the first ask starts the read and answers an empty list until then. */
export function toolOwners(profile = 'default'): ToolOwner[] {
  let entry = owners.get(profile)
  if (!entry) {
    entry = { list: null, reading: false, tries: 0 }
    owners.set(profile, entry)
    load(profile)
  }
  return entry.list ?? []
}

/** The profile's owners have been read at least once. */
export function toolOwnersKnown(profile = 'default'): boolean {
  return !!owners.get(profile)?.list
}

/** A claimed tool has no owner yet: read again later. */
export function noteUnownedTool(profile = 'default'): void {
  retry(profile)
}

/** Everything read is dropped: the plugins changed, or another dashboard is on screen. */
export function forgetToolOwners(): void {
  for (const entry of owners.values()) clearTimeout(entry.timer)
  owners.clear()
  $toolOwnersRead.set($toolOwnersRead.get() + 1)
}

// The plugins that are on, by id and package: when that changes, the owners are read again.
let shape = ''
$plugins.listen(list => {
  const next = list
    .filter(each => each.state === 'on')
    .map(each => `${each.host}\n${each.id}\n${each.packageName ?? ''}`)
    .sort()
    .join('\n\n')
  if (next === shape) return
  shape = next
  forgetToolOwners()
})

// --- the file -----------------------------------------------------------------------------

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', heic: 'image/heic',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska',
  pdf: 'application/pdf', json: 'application/json', html: 'text/html', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', glb: 'model/gltf-binary', gltf: 'model/gltf+json'
}

export const mimeOf = (path: string): string => MIME[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'
