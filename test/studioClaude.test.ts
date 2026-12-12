/**
 * Claude Code started by Studio (src/main/studio/claude.ts), against a stand-in `claude -p` that reads its prompt
 * from stdin and answers in stream-json: a turn of its own each time, the session resumed after a restart, text that
 * comes in during a turn sent as the next one, and an outer Claude Code's variables left out.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ClaudeHost, claudeArgs, claudeCommandFor, claudeEnv, findClaude, savedClaude } from '../src/main/studio/claude'
import { STUDIO_CLAUDE, type Agent } from '../src/shared/studio'

const FAKE = `
const fs = require('fs')
const argv = process.argv.slice(2)
let text = ''
process.stdin.on('data', d => (text += d))
process.stdin.on('end', () => {
  const at = argv.indexOf('--resume')
  const session = at >= 0 ? argv[at + 1] : 'sess-1'
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, text, outer: process.env.CLAUDECODE || null, key: process.env.ANTHROPIC_API_KEY || null, config: process.env.CLAUDE_CONFIG_DIR || null }) + '\\n')
  const out = m => process.stdout.write(JSON.stringify(m) + '\\n')
  out({ type: 'system', subtype: 'init', session_id: session })
  const fail = process.env.FAKE_FAIL === 'auth' || (process.env.FAKE_FAIL === 'auth-resume' && at >= 0) ? 'Invalid API key · Please run /login' : process.env.FAKE_FAIL === 'resume' && at >= 0 ? 'No conversation found with session ID: ' + session : ''
  if (fail) {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: fail, session_id: session })
    process.exit(1)
  }
  if (process.env.FAKE_FAIL === 'hang-resume' && at >= 0) {
    // a resumed turn that prints its failure result and then hangs: it never closes by itself
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'it broke', session_id: session })
    setInterval(() => {}, 1000)
    return
  }
  setTimeout(() => {
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] }, session_id: session })
    out({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: session })
    process.exit(0)
  }, Number(process.env.FAKE_TURN_MS || 40))
})
`

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'studio-claude-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(turnMs = 40, fail = '', extra: { gate?: Promise<void>; spawnFn?: ConstructorParameters<typeof ClaudeHost>[0]['spawnFn']; turnLimitMs?: number } = {}) {
  const dir = tmp()
  const script = join(dir, 'claude.js')
  writeFileSync(script, FAKE)
  const log = join(dir, 'log.jsonl')
  writeFileSync(log, '')
  const folder = tmp()
  const data = join(folder, '.conduit-studio')
  const lines: string[] = []
  let changes = 0
  const ended: string[] = []
  const p = { id: 'p1', title: 'Opening', folder, data, log: (l: string) => lines.push(l), changed: () => changes++, turnEnded: (key: string) => ended.push(key) }
  const host = new ClaudeHost({
    mcp: (_id, key) => ({ command: 'conduit', args: ['studio-mcp.js'], env: { STUDIO_SESSION_ID: key } }),
    find: async () => {
      await extra.gate
      return { found: { command: process.execPath, prefix: [script], env: { FAKE_LOG: log, FAKE_TURN_MS: String(turnMs), FAKE_FAIL: fail }, version: '2.1.0' }, why: '' }
    },
    spawnFn: extra.spawnFn,
    turnLimitMs: extra.turnLimitMs
  })
  const calls = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l) as { argv: string[]; text: string; outer: string | null; key: string | null; config: string | null })
  const settle = async (n: number) => {
    for (let i = 0; i < 100 && calls().length < n; i++) await new Promise(r => setTimeout(r, 20))
    await new Promise(r => setTimeout(r, 120))
  }
  return { host, p, calls, settle, lines, ended, changes: () => changes }
}

describe('Claude Code started by Studio', () => {
  it('starts on the brief from stdin with Studio as its only MCP server, then resumes the same session', async () => {
    const was = { ...process.env }
    process.env.CLAUDECODE = '1'
    process.env.ANTHROPIC_API_KEY = 'outer'
    process.env.CLAUDE_CONFIG_DIR = '/home/me/.claude'
    try {
      const { host, p, calls, settle } = setup()
      expect(await host.start(p, 'Make the opening warmer')).toEqual({ ok: true })
      await settle(1)
      const [first] = calls()
      expect(first.text).toContain('Call studio_join first')
      expect(first.text).toContain('The person asks: Make the opening warmer')
      expect(first.argv).toEqual(claudeArgs(join(p.data, 'claude-mcp.json'), null))
      // an outer Claude Code's session and key stay out; the person's own config folder stays
      expect(first).toMatchObject({ outer: null, key: null, config: '/home/me/.claude' })
      const saved = savedClaude(p.data)!
      expect(saved.key.startsWith(STUDIO_CLAUDE)).toBe(true)
      expect(saved.sessionId).toBe('sess-1')
      const mcp = JSON.parse(readFileSync(join(p.data, 'claude-mcp.json'), 'utf8'))
      expect(mcp.mcpServers['conduit-studio'].env.STUDIO_SESSION_ID).toBe(saved.key)
      // its agent is reachable at once, and a poke is a turn on the same session
      const agent = { id: 'a1', kind: 'claude-code', name: 'Claude', sessionId: saved.key } as Agent
      expect(host.capabilities(agent, p).live).toBe(true)
      expect(await host.poke(agent, p, 'Studio changes are waiting: call studio_notes')).toEqual({ ok: true })
      await settle(2)
      expect(calls()[1].argv.slice(-2)).toEqual(['--resume', 'sess-1'])
      // after a restart, a new host picks the session up from the production's folder
      host.stop()
      const again = setup().host
      expect(again.capabilities(agent, p).live).toBe(true)
    } finally {
      process.env = was
    }
  })

  it('sends what comes in during a turn as the next turn, together', async () => {
    const { host, p, calls, settle, ended } = setup(300)
    await host.start(p, '')
    const agent = { id: 'a1', kind: 'claude-code', name: 'Claude', sessionId: savedClaude(p.data)!.key } as Agent
    expect(host.capabilities(agent, p).busy).toBe(true)
    await host.poke(agent, p, 'B-1 is waiting')
    await host.poke(agent, p, 'B-2 is waiting')
    await settle(2)
    await new Promise(r => setTimeout(r, 400))
    expect(calls()).toHaveLength(2)
    expect(calls()[1].text).toBe('B-1 is waiting\n\nB-2 is waiting')
    // idle only once the last turn ends: what it said it was doing is over then, not between turns
    expect(ended).toEqual([agent.sessionId])
    host.stop()
  })

  it('finds Claude Code by its command and says why when it can’t', async () => {
    expect(await findClaude(() => null)).toMatchObject({ found: null, why: expect.stringContaining('isn’t installed') })
    expect(await findClaude(() => ({ command: 'claude', prefix: [], env: {} }), async () => 'oops')).toMatchObject({ found: null })
    expect((await findClaude(() => ({ command: 'claude', prefix: [], env: {} }), async () => '2.1.4 (Claude Code)')).found?.version).toBe('2.1.4')
    const dir = tmp()
    writeFileSync(join(dir, 'cli.js'), '')
    expect(claudeCommandFor(join(dir, 'cli.js'), '/node')).toEqual({ command: '/node', prefix: [join(dir, 'cli.js')], env: { ELECTRON_RUN_AS_NODE: '1' } })
    expect(claudeCommandFor(join(dir, 'missing'))).toBeNull()
    expect(await findClaude(() => ({ command: 'claude', prefix: [], env: {} }), async () => '0.2.9 (Claude Code)')).toMatchObject({ found: null, why: expect.stringContaining('too old for Studio, which needs 1.0.0') })
    // inside an outer Claude Code session, its variables stay out but a cloud backend's stay in
    expect(claudeEnv({ CLAUDECODE: '1', PATH: '/bin', CLAUDE_CODE_SSE_PORT: '1', ANTHROPIC_BASE_URL: 'x', CLAUDE_CONFIG_DIR: 'c', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1', ANTHROPIC_BEDROCK_BASE_URL: 'b' }, { A: '1' })).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: 'c', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1', ANTHROPIC_BEDROCK_BASE_URL: 'b', A: '1' })
    // started normally, the person's own settings all stay
    expect(claudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'mine', ANTHROPIC_BASE_URL: 'x' }, {})).toEqual({ PATH: '/bin', ANTHROPIC_API_KEY: 'mine', ANTHROPIC_BASE_URL: 'x' })
  })

  it('says why when a turn fails before the model answers, and starts a new conversation when the saved one is gone', async () => {
    const signedOut = setup(40, 'auth')
    expect(await signedOut.host.start(signedOut.p, '')).toEqual({ ok: false, why: 'Invalid API key · Please run /login' })
    signedOut.host.stop()
    const { host, p, calls, settle, lines } = setup(40, 'resume')
    expect(await host.start(p, '')).toEqual({ ok: true })
    await settle(1)
    const agent = { id: 'a1', kind: 'claude-code', name: 'Claude', sessionId: savedClaude(p.data)!.key } as Agent
    // the saved session is refused, so the poke runs again as a new conversation
    expect(await host.poke(agent, p, 'B-1 is waiting')).toEqual({ ok: true })
    await settle(3)
    expect(calls().map(c => c.argv.includes('--resume'))).toEqual([false, true, false])
    expect(calls()[2].text).toBe('B-1 is waiting')
    expect(lines.some(l => l.includes('couldn’t pick up its conversation'))).toBe(true)
    expect(savedClaude(p.data)!.sessionId).toBe('sess-1')
    host.stop()
    // signed out later: the conversation is kept for when they sign back in, not swapped for a new one
    const later = setup(40, 'auth-resume')
    expect(await later.host.start(later.p, '')).toEqual({ ok: true })
    await later.settle(1)
    const same = { id: 'a1', kind: 'claude-code', name: 'Claude', sessionId: savedClaude(later.p.data)!.key } as Agent
    expect(await later.host.poke(same, later.p, 'B-2 is waiting')).toEqual({ ok: false, why: 'Invalid API key · Please run /login' })
    await later.settle(2)
    expect(later.calls().map(c => c.argv.includes('--resume'))).toEqual([false, true])
    expect(savedClaude(later.p.data)!.sessionId).toBe('sess-1')
    expect(later.lines.some(l => l.includes('couldn’t pick up its conversation'))).toBe(false)
    later.host.stop()
  })

  it('stops a turn that prints its failure and then hangs, so what comes next is not stuck behind it', async () => {
    const { host, p, calls, settle, lines } = setup(40, 'hang-resume', { turnLimitMs: 400 })
    expect(await host.start(p, '')).toEqual({ ok: true })
    await settle(1)
    const agent = { id: 'a1', kind: 'claude-code', name: 'Claude', sessionId: savedClaude(p.data)!.key } as Agent
    // the resumed turn prints its error result and then hangs: a turn limit answers it instead of waiting for a close
    const turn = await Promise.race([host.poke(agent, p, 'B-1 is waiting'), new Promise(r => setTimeout(() => r('hung' as const), 5000))])
    expect(turn).not.toBe('hung')
    expect(turn).toMatchObject({ ok: false })
    expect((turn as { why?: string }).why).toContain('didn’t finish its turn')
    // the limit is Studio's own, so it says how long it ran rather than rounding a short test limit to a minute
    expect((turn as { why?: string }).why).toContain('it ran for 1 s')
    expect(lines.some(l => l.includes('didn’t finish its turn'))).toBe(true)
    // the session is free again: what the person sends next runs, rather than queueing behind the hung process
    const next = await Promise.race([host.start(p, 'Try again'), new Promise(r => setTimeout(() => r('hung' as const), 5000))])
    expect(next).not.toBe('hung')
    await settle(3)
    expect(calls()).toHaveLength(3)
    expect(calls()[2].text).toBe('Try again')
    host.stop()
  }, 20_000)
  it('makes one session for a Start and a poke that come in while Claude Code is being found, and none once Studio stopped', async () => {
    let open!: () => void
    const gate = new Promise<void>(r => (open = r))
    const { host, p, calls, settle } = setup(40, '', { gate })
    const first = host.start(p, '')
    const second = host.start(p, 'And the ending?')
    open()
    expect(await Promise.all([first, second])).toEqual([{ ok: true }, { ok: true }])
    await settle(2)
    // one session: the second waits for the first turn and resumes its conversation, never a turn of its own beside it
    expect(calls().map(c => c.argv.includes('--resume'))).toEqual([false, true])
    host.stop()
    let open2!: () => void
    const gate2 = new Promise<void>(r => (open2 = r))
    const later = setup(40, '', { gate: gate2 })
    const started = later.host.start(later.p, '')
    later.host.stop(later.p.id)
    open2()
    expect(await started).toEqual({ ok: false, why: expect.stringContaining('stopped') })
    await new Promise(r => setTimeout(r, 120))
    expect(later.calls()).toEqual([])
  })

  it('says a turn failed when Claude Code exits before reading its prompt', async () => {
    const { host, p } = setup(40, '', { spawnFn: (_cmd, _args, opts) => spawn(process.execPath, ['-e', 'process.exit(3)'], { ...opts, stdio: 'pipe' }) })
    expect(await host.start(p, 'x'.repeat(4_000_000))).toEqual({ ok: false, why: 'it stopped (3)' })
    host.stop()
  })
})
