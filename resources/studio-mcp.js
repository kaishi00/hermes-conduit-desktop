// Conduit Studio's MCP server for agents on this computer: a stdio bridge to
// Studio's local server in the running Conduit app. No dependencies; start it
// with any Node 18+, with Conduit's own executable and ELECTRON_RUN_AS_NODE=1,
// or on Windows with studio-mcp.cmd beside it, which sets that itself
// (Conduit's Studio page copies the whole config).
//
// It tells Studio who the agent is: the Claude Code session that started it
// (whose inbox lets Studio say "changes are waiting" at once), or a plain MCP
// client, and the folder it works in, which picks the production.
'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')

const ENDPOINT = process.env.STUDIO_ENDPOINT
const NAME = process.env.STUDIO_AGENT_NAME || ''
const PRODUCTION = process.env.STUDIO_PRODUCTION || undefined

// Conduit writes its address twice: in its data folder (STUDIO_ENDPOINT) and in the home folder. A
// packaged app (Claude desktop on Windows) gives what it starts a private copy of AppData, where an old
// address from a Conduit started inside it can outlive that Conduit; the home folder has no such copy.
const HOME_ENDPOINT = path.join(os.homedir(), '.conduit', 'studio-endpoint.json')

function read(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function running(pid) {
  if (!pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/** Every address whose Conduit still runs, the data folder's first. */
function endpoints() {
  const out = []
  for (const file of [ENDPOINT, HOME_ENDPOINT]) {
    const e = file && read(file)
    if (e && e.url && e.key && running(e.pid) && !out.some(x => x.url === e.url && x.key === e.key)) out.push(e)
  }
  return out
}

function claudeSession() {
  const dir = path.join(os.homedir(), '.claude', 'sessions')
  const sock = process.env.CLAUDE_CODE_MESSAGING_SOCKET
  try {
    return { pid: process.ppid, ...JSON.parse(fs.readFileSync(path.join(dir, `${process.ppid}.json`), 'utf8')) }
  } catch {}
  if (sock)
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.json')) continue
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
        if (j.messagingSocketPath === sock) return { pid: Number(f.split('.')[0]), ...j }
      }
    } catch {}
  return null
}

// the session file can appear after its MCP servers start: look again until it is found
let found = null
function who() {
  const s = found || (found = claudeSession())
  return JSON.stringify({
    kind: process.env.STUDIO_AGENT_KIND || (s || process.env.CLAUDE_CODE_MESSAGING_SOCKET ? 'claude-code' : 'mcp'),
    name: NAME || undefined,
    // an agent Studio started (Codex, Claude Code) is known by the key Studio gave it, whatever session it reports
    sessionId: process.env.STUDIO_SESSION_ID || (s && (s.sessionId || s.id)) || undefined,
    pid: (s && s.pid) || process.ppid,
    version: (s && s.version) || undefined,
    socket: process.env.CLAUDE_CODE_MESSAGING_SOCKET || undefined,
    token: process.env.CLAUDE_CODE_MESSAGING_TOKEN || undefined,
    cwd: process.cwd(),
    machine: os.hostname(),
    production: PRODUCTION
  })
}

const send = m => process.stdout.write(JSON.stringify(m) + '\n')
const down = 'Conduit Studio is not running: ask the person to open Conduit (with Studio on in Settings) and a production in it. Your changes wait until then.'
// A Studio that takes the call and never answers is not away: its fallback says so, so the agent asks again
// instead of waiting for Conduit to be opened.
const SLOW = 'Conduit Studio took too long to answer; try again in a moment.'
const away = { instructions: down, join: 'Join the Conduit Studio production (Conduit is not running right now).' }
const busy = { instructions: SLOW, join: `Join the Conduit Studio production (${SLOW.replace('Conduit Studio ', '')})` }

/** Node's fetch rejects with the signal's TimeoutError; look down the cause chain too, in case a runtime wraps it. */
function timedOut(err) {
  for (let e = err, i = 0; e && i < 5; e = e.cause, i++) if (e.name === 'TimeoutError') return true
  return false
}

async function forward(m) {
  const all = endpoints()
  let failed = null
  let slow = null
  for (const e of all) {
    try {
      const r = await fetch(e.url + '/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${e.key}`, 'x-studio-agent': who() },
        body: JSON.stringify(m),
        // a port that takes the call and never answers isn't Studio: pass it over. Generous, as a render behind a call can take minutes
        signal: AbortSignal.timeout(Number(process.env.STUDIO_TIMEOUT_MS) || 10 * 60_000)
      })
      if (r.status === 202) return null
      // a key from another run of Conduit, or something else on that port now: try the other copy
      if (!r.ok) throw new Error(r.status === 401 ? down : `Studio answered ${r.status}`)
      return await r.json()
    } catch (err) {
      // nothing there any more, or not Studio answering: try the other copy
      if (timedOut(err)) slow = Object.assign(new Error(SLOW), { slow: true })
      else if (/^Studio answered/.test(String(err && err.message))) failed = err
    }
  }
  // a Studio that was slow is never reported away; its own error when it was the only place to ask
  throw slow || (failed && all.length === 1 ? failed : new Error(down))
}

readline.createInterface({ input: process.stdin }).on('line', async line => {
  let m
  try {
    m = JSON.parse(line)
  } catch {
    return
  }
  try {
    const reply = await forward(m)
    if (reply) send(reply)
  } catch (err) {
    if (m.id === undefined) return
    // Conduit closed: still start, so the agent can carry on and call again later; a Studio that was slow keeps its
    // own words, as its tools/call refusal already does
    const said = err.slow === true ? busy : away
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'conduit-studio', version: '1' }, instructions: said.instructions } })
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'studio_join', description: said.join, inputSchema: { type: 'object', properties: { production: { type: 'string', description: 'the name of the production to join, as Studio shows it' } } } }] } })
    else if (m.method === 'tools/call') send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: String(err.message || err) }] } })
    else send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(err.message || err) } })
  }
})
