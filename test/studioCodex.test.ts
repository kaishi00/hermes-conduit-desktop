/**
 * Codex started by Studio (src/main/studio/codex.ts), against a stand-in
 * app server that speaks the documented protocol: initialize, thread/start
 * and thread/resume, turn/start, turn/steer, an approval it must decline.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CodexHost, appServerArgs, atLeast, commandFor, findCodex, firstPrompt, parseVersion } from '../src/main/studio/codex'
import type { Agent } from '../src/shared/studio'

const FAKE = `
const fs = require('fs')
const log = process.env.FAKE_LOG
const out = m => process.stdout.write(JSON.stringify(m) + '\\n')
const note = m => fs.appendFileSync(log, JSON.stringify(m) + '\\n')
note({ argv: process.argv.slice(2) })
let turn = 0, active = null
let buf = ''
process.stdin.on('data', d => {
  buf += d
  let i
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1)
    note(m)
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'fake' } })
    else if (m.method === 'thread/start') out({ id: m.id, result: { thread: { id: 'thr-new' } } })
    else if (m.method === 'thread/resume') {
      if (m.params.threadId === 'thr-lost') out({ id: m.id, error: { message: 'no such thread' } })
      else out({ id: m.id, result: { thread: { id: m.params.threadId } } })
    }
    else if (m.method === 'turn/start') {
      active = 'turn-' + (++turn)
      out({ id: m.id, result: { turn: { id: active, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { turn: { id: active } } })
      out({ id: 'ask-1', method: 'item/commandExecution/requestApproval', params: { command: 'rm -rf /' } })
      const id = active
      setTimeout(() => {
        out({ method: 'item/completed', params: { item: { type: 'agentMessage', text: 'Warmer light done.' } } })
        out({ method: 'turn/completed', params: { turn: { id, status: 'completed' } } })
        if (active === id) active = null
      }, Number(process.env.FAKE_TURN_MS || 30))
    }
    else if (m.method === 'turn/steer') {
      if (m.params.expectedTurnId === active) out({ id: m.id, result: { turnId: active } })
      else out({ id: m.id, error: { message: 'no active turn' } })
    }
  }
})
`

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'studio-codex-'))
  dirs.push(d)
  return d
}

function setup(turnMs = 30) {
  const dir = tmp()
  const script = join(dir, 'fake-app-server.cjs')
  writeFileSync(script, FAKE)
  const log = join(dir, 'log.jsonl')
  writeFileSync(log, '')
  const lines: string[] = []
  let changes = 0
  const ended: string[] = []
  const p = { id: 'prod1', title: 'Pottery promo', folder: dir, data: join(dir, '.conduit-studio'), log: (l: string) => lines.push(l), changed: () => changes++, turnEnded: (key: string) => ended.push(key) }
  const host = new CodexHost({
    mcp: (pid, key) => ({ command: '/bin/conduit', args: ['bridge.js'], env: { STUDIO_PRODUCTION: pid, STUDIO_SESSION_ID: key } }),
    find: async () => ({ found: { command: process.execPath, prefix: [script], env: {}, version: '0.177.0' }, why: '' }),
    spawnFn: (cmd, args, opts) => spawn(cmd, args, { ...opts, env: { ...opts.env, FAKE_LOG: log, FAKE_TURN_MS: String(turnMs) }, stdio: 'pipe' })
  })
  const sent = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l) as { method?: string; params?: Record<string, unknown>; argv?: string[]; result?: unknown; id?: unknown })
  return { p, host, sent, lines, ended, changes: () => changes, hosts: [host] }
}

const until = async (ok: () => boolean, ms = 4000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 15))
  }
}

let stops: (() => void)[] = []
afterEach(() => {
  for (const s of stops) s()
  stops = []
})

describe('finding Codex', () => {
  it('reads the version and refuses one too old', async () => {
    expect(parseVersion('codex-cli 0.177.0')).toEqual([0, 177, 0])
    expect(atLeast([0, 177, 0], [0, 160, 0])).toBe(true)
    expect(atLeast([0, 159, 9], [0, 160, 0])).toBe(false)
    expect(atLeast([1, 0, 0], [0, 160, 0])).toBe(true)
    const c = { command: 'codex', prefix: [], env: {} }
    expect((await findCodex(() => null)).why).toContain('npm install -g @openai/codex')
    expect((await findCodex(() => c, async () => 'codex-cli 0.120.3')).why).toContain('too old')
    expect((await findCodex(() => c, async () => 'codex-cli 0.177.0')).found?.version).toBe('0.177.0')
  })

  it('runs npm’s script under Conduit’s own Node, a binary directly', () => {
    const dir = tmp()
    writeFileSync(join(dir, 'codex.js'), '')
    expect(commandFor(join(dir, 'codex.js'), '/app/conduit')).toEqual({ command: '/app/conduit', prefix: [join(dir, 'codex.js')], env: { ELECTRON_RUN_AS_NODE: '1' } })
    writeFileSync(join(dir, 'codex'), '')
    expect(commandFor(join(dir, 'codex'))).toEqual({ command: join(dir, 'codex'), prefix: [], env: {} })
    expect(commandFor(join(dir, 'missing'))).toBeNull()
  })

  it('gives Codex Studio’s MCP server in its config, as TOML', () => {
    const args = appServerArgs({ command: 'C:\\Program Files\\Conduit\\Conduit.exe', args: ['C:\\x\\studio-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1', STUDIO_SESSION_ID: 'codex-1' } })
    expect(args).toEqual([
      'app-server',
      '-c',
      'mcp_servers.conduit_studio.command="C:\\\\Program Files\\\\Conduit\\\\Conduit.exe"',
      '-c',
      'mcp_servers.conduit_studio.args=["C:\\\\x\\\\studio-mcp.js"]',
      '-c',
      'mcp_servers.conduit_studio.env={ELECTRON_RUN_AS_NODE="1", STUDIO_SESSION_ID="codex-1"}',
      '-c',
      'mcp_servers.conduit_studio.default_tools_approval_mode="approve"'
    ])
  })
})

describe('Codex started by Studio', () => {
  it('starts a sandboxed thread in the production, and steers the turn it is in', async () => {
    const s = setup(400)
    stops.push(() => s.host.stop())
    expect(await s.host.availability()).toEqual({ ok: true, version: '0.177.0' })
    expect(await s.host.start(s.p, 'Make the opening warmer')).toEqual({ ok: true })
    const sent = s.sent()
    expect(sent[0].argv?.slice(0, 1)).toEqual(['app-server'])
    expect(sent.find(m => m.method === 'thread/start')?.params).toEqual({ cwd: s.p.folder, approvalPolicy: 'never', sandbox: 'workspace-write' })
    const first = sent.find(m => m.method === 'turn/start')?.params as { input: { text: string }[] }
    expect(first.input[0].text).toBe(firstPrompt(s.p, 'Make the opening warmer'))
    // the approval it asked for while running unattended is declined
    await until(() => s.sent().some(m => m.id === 'ask-1'))
    expect(s.sent().find(m => m.id === 'ask-1')?.result).toEqual({ decision: 'decline' })
    const key = JSON.parse(readFileSync(join(s.p.data, 'codex.json'), 'utf8')).key as string
    const agent = { id: key, kind: 'codex', name: 'Codex', sessionId: key } as Agent
    expect(s.host.capabilities(agent, s.p)).toEqual({ live: true, why: '', busy: true })
    expect(await s.host.poke(agent, s.p, 'Changes are waiting: N-1')).toEqual({ ok: true })
    expect(s.sent().filter(m => m.method === 'turn/steer')).toHaveLength(1)
    await until(() => s.lines.includes('Codex: Warmer light done.'))
    expect(s.host.capabilities(agent, s.p).busy).toBe(false)
    // its turn ended with nothing after it: what it said it was doing is over
    expect(s.ended).toEqual([key])
    // idle: the next change starts a turn of its own
    await s.host.poke(agent, s.p, 'Changes are waiting: N-2')
    expect(s.sent().filter(m => m.method === 'turn/start')).toHaveLength(2)
    // another Codex, one the person runs themselves, gets its notes when it checks
    expect(s.host.capabilities({ ...agent, sessionId: 'theirs' }, s.p)).toEqual({ live: false, why: 'it gets changes when it next checks' })
  })

  it('resumes its thread after Conduit restarts, and starts over when the thread is gone', async () => {
    const s = setup()
    stops.push(() => s.host.stop())
    await s.host.start(s.p, '')
    const key = JSON.parse(readFileSync(join(s.p.data, 'codex.json'), 'utf8')).key as string
    s.host.stop()
    // a new Conduit: nothing running, the thread is in the production's folder
    const again = setup()
    stops.push(() => again.host.stop())
    const p = { ...again.p, folder: s.p.folder, data: s.p.data }
    const agent = { id: key, kind: 'codex', name: 'Codex', sessionId: key } as Agent
    expect(again.host.capabilities(agent, p).live).toBe(true)
    expect(await again.host.poke(agent, p, 'Changes are waiting')).toEqual({ ok: true })
    expect(again.sent().find(m => m.method === 'thread/resume')?.params).toMatchObject({ threadId: 'thr-new' })
    expect(again.sent().some(m => m.method === 'thread/start')).toBe(false)
    again.host.stop()
    writeFileSync(join(s.p.data, 'codex.json'), JSON.stringify({ key, threadId: 'thr-lost' }))
    const third = setup()
    stops.push(() => third.host.stop())
    const p3 = { ...third.p, folder: s.p.folder, data: s.p.data }
    expect(await third.host.poke(agent, p3, 'Changes are waiting')).toEqual({ ok: true })
    expect(third.sent().some(m => m.method === 'thread/start')).toBe(true)
    expect(third.lines.join(' ')).toContain('starts a new one')
  })

  it('says why when Codex isn’t here', async () => {
    const host = new CodexHost({ mcp: () => ({ command: 'x', args: [], env: {} }), find: async () => ({ found: null, why: 'Codex isn’t installed' }) })
    expect(await host.availability()).toEqual({ ok: false, why: 'Codex isn’t installed' })
    const p = { id: 'p', title: 'T', folder: tmp(), data: tmp(), log: () => {}, changed: () => {} }
    expect(await host.start(p, '')).toEqual({ ok: false, why: 'Codex isn’t installed' })
  })
})
