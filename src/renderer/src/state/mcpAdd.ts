import { t } from '../../../shared/i18n'

/**
 * Add MCP Server on Settings > Skills & tools > Connectors, after the
 * phone's (ConnectorServerEdit in hermes-conduit): a server typed in rather
 * than taken from Hermes' catalog. The form and the JSON are two views of
 * the same entry in the profile's `mcp_servers`; the form writes only the
 * address, or the command and its arguments, and every other key the JSON
 * holds (headers, env, timeouts) is kept as written. Hermes writes it
 * (`mcp.servers.add`), keeping a bearer token in the profile's .env.
 */
export type McpReach = 'address' | 'command'
export type McpSignIn = 'none' | 'token'

type Entry = Record<string, unknown>

export interface McpDraft {
  name: string
  reach: McpReach
  url: string
  command: string
  /** One argument per line. */
  args: string
  signIn: McpSignIn
  token: string
  /** The JSON view's text, and whether it's the view shown. */
  json: string
  asJSON: boolean
  /** The entry the form writes into: every key the JSON added is kept. */
  entry: Entry
  /** The arguments as the form last showed them: untouched, the entry's own stay. */
  shownArgs: string
}

export const newMcpDraft = (): McpDraft => ({
  name: '',
  reach: 'address',
  url: '',
  command: '',
  args: '',
  signIn: 'none',
  token: '',
  json: '{}',
  asJSON: false,
  entry: {},
  shownArgs: ''
})

/** What Hermes is asked to write: `mcp.servers.add`'s params, less the profile. */
export interface McpAdded {
  name: string
  config: Entry
  bearer_token?: string
}

const pretty = (entry: Entry) => JSON.stringify(entry, null, 2)
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const argLines = (entry: Entry) => (Array.isArray(entry.args) ? entry.args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join('\n') : '')
const reachOf = (entry: Entry): McpReach => (entry.url !== undefined || entry.command === undefined ? 'address' : 'command')

/** The entry with the form's fields written in; a half-filled form may move to the JSON. */
function formEntry(draft: McpDraft, requireTarget: boolean): Entry {
  const next: Entry = { ...draft.entry }
  if (draft.reach === 'address') {
    delete next.command
    delete next.args
    const url = draft.url.trim()
    if (!url && requireTarget) throw new Error(t('Give the server an address or a command.'))
    next.url = url
  } else {
    delete next.url
    if (next.auth === 'oauth') delete next.auth
    const command = draft.command.trim()
    if (!command && requireTarget) throw new Error(t('Give the server an address or a command.'))
    next.command = command
    if (draft.args !== draft.shownArgs) {
      const args = draft.args
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
      if (args.length || draft.entry.args !== undefined) next.args = args
      else delete next.args
    }
  }
  return next
}

/** The JSON as an entry: one object with an address or a command. */
function jsonEntry(draft: McpDraft, requireTarget: boolean): Entry {
  let parsed: unknown
  try {
    parsed = JSON.parse(draft.json)
  } catch {
    throw new Error(t('That isn’t valid JSON.'))
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(t('Write the server as one JSON object, such as {"url": "https://…"}.'))
  const entry = parsed as Entry
  if (requireTarget && !text(entry.url) && !text(entry.command)) throw new Error(t('Give the server an address or a command.'))
  return entry
}

/** Switches views; a JSON that doesn't parse keeps the JSON open, and throws what's wrong. */
export function showingJSON(draft: McpDraft, asJSON: boolean): McpDraft {
  if (asJSON === draft.asJSON) return draft
  if (asJSON) {
    const entry = formEntry(draft, false)
    return { ...draft, entry, json: pretty(entry), asJSON: true }
  }
  const entry = jsonEntry(draft, false)
  const args = argLines(entry)
  return {
    ...draft,
    entry,
    reach: reachOf(entry),
    url: typeof entry.url === 'string' ? entry.url : '',
    command: typeof entry.command === 'string' ? entry.command : '',
    args,
    shownArgs: args,
    json: pretty(entry),
    asJSON: false
  }
}

/** Re-indents the JSON, when it parses. */
export const formattedJSON = (draft: McpDraft): McpDraft => ({ ...draft, json: pretty(jsonEntry(draft, false)) })

/**
 * The server to add, from the view shown. The token goes only from the
 * form, for a server reached by address; the JSON's headers are saved as
 * written.
 */
export function mcpAdded(draft: McpDraft): McpAdded {
  const name = draft.name.trim()
  if (!name) throw new Error(t('Give the server a name.'))
  const config = draft.asJSON ? jsonEntry(draft, true) : formEntry(draft, true)
  if (draft.asJSON || draft.reach !== 'address' || draft.signIn !== 'token') return { name, config }
  const token = draft.token.trim()
  if (!token) throw new Error(t('Paste the server’s token, or choose another way to sign in.'))
  return { name, config, bearer_token: token }
}
