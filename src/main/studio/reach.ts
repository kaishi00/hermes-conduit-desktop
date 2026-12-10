/**
 * How Studio reaches an agent that joined a production.
 *
 * Every agent gets its notes when it calls studio_notes (plain MCP, always
 * works). A poke on top of that, "changes are waiting", lands in a session
 * at once only where the agent offers a way in:
 *
 * - Claude Code: its cross-session inbox. The session's MCP servers inherit
 *   CLAUDE_CODE_MESSAGING_SOCKET and CLAUDE_CODE_MESSAGING_TOKEN, and the
 *   session is listed in ~/.claude/sessions/<pid>.json. This is not a
 *   documented interface, so it is detected at every use, checked against
 *   the session file, and a failure only means the note waits.
 * - Everything else (a Claude Desktop chat, another MCP client): queued.
 *
 * The poke only says which notes wait; the notes themselves are handed over
 * once by studio_notes and closed by studio_ack, so a repeated poke never
 * repeats a change.
 */
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '../../shared/studio'
import type { AgentReach } from './production'

const sessionsDir = () => join(homedir(), '.claude', 'sessions')

interface SessionFile {
  sessionId?: string
  id?: string
  messagingSocketPath?: string
}

function sessionFile(pid: number): SessionFile | null {
  try {
    return JSON.parse(readFileSync(join(sessionsDir(), `${pid}.json`), 'utf8')) as SessionFile
  } catch {
    return null
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function claudeCodeCapabilities(a: Agent): { live: boolean; why: string; gone?: boolean } {
  if (a.pid && !alive(a.pid)) return { live: false, why: 'its session ended', gone: true }
  if (!a.socket || !a.token) return { live: false, why: 'this Claude Code has no inbox; it gets changes when it checks' }
  const info = a.pid ? sessionFile(a.pid) : null
  if (info?.messagingSocketPath && info.messagingSocketPath !== a.socket) return { live: false, why: 'another session now owns that process', gone: true }
  const sid = info?.sessionId ?? info?.id
  if (sid && a.sessionId && sid !== a.sessionId) return { live: false, why: 'the session changed', gone: true }
  return { live: true, why: '' }
}

function inboxPoke(a: Agent, text: string): Promise<{ ok: boolean; why?: string }> {
  return new Promise(done => {
    const sock = connect(a.socket!)
    let over = false
    const finish = (ok: boolean, why?: string) => {
      if (over) return
      over = true
      sock.destroy()
      done({ ok, why })
    }
    sock.setTimeout(3000, () => finish(false, 'the inbox did not answer'))
    sock.on('error', e => finish(false, `inbox: ${(e as NodeJS.ErrnoException).code ?? e.message}`))
    sock.on('connect', () => {
      sock.write(JSON.stringify({ type: 'auth', token: a.token }) + '\n')
      sock.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text }, from: 'conduit-studio' }) + '\n', () => setTimeout(() => finish(true), 150))
    })
  })
}

/** Reaches agents on this computer. */
export const localReach: AgentReach = {
  capabilities(a) {
    if (a.kind === 'claude-code') return claudeCodeCapabilities(a)
    if (a.pid && !alive(a.pid)) return { live: false, why: 'its session ended', gone: true }
    return { live: false, why: 'it gets changes when it next checks' }
  },
  async poke(a, text) {
    const c = this.capabilities(a)
    if (!c.live) return { ok: false, why: c.why }
    return inboxPoke(a, text)
  }
}
