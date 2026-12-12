/**
 * Hermes bots in Conduit Studio. A bot calls the plugin's conduit_studio tool
 * on its own Hermes; the plugin queues the call (hermes-conduit-notifier's
 * studio_store.py) and this relay, one long poll per dashboard Conduit is
 * connected to, takes it, runs it as the matching Studio tool for that bot
 * and answers. A publish's file is downloaded before the call runs and a
 * fetch's uploaded before it's answered, so the bot never moves files and the
 * production never leaves this computer.
 *
 * It also reaches the bots: "changes are waiting" goes into the chat the bot
 * last called from, as a hidden turn (or a steer when a turn is running), over
 * the same connection.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { STUDIO_CLAUDE, type Agent } from '../../shared/studio'
import { streamToFile } from '../hostFiles'
import type { AgentReach, Image } from './production'
import type { AgentInfo } from './server'

const BASE = '/api/plugins/conduit_push'
export const STUDIO_CAPABILITY = 'studio'
/** A poll is held open this long by the plugin; the request waits a little longer. */
const WAIT_S = 25
/** A plugin without Studio is asked again after this (it may be updated). */
const RECHECK_MS = 10 * 60_000
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024
const TOOLS: Record<string, string> = {
  join: 'studio_join',
  notes: 'studio_notes',
  ack: 'studio_ack',
  reply: 'studio_reply',
  need: 'studio_need',
  suggest: 'studio_suggest',
  status: 'studio_status',
  publish: 'studio_publish',
  find: 'studio_find',
  fetch: 'studio_fetch',
  plan: 'studio_plan',
  board: 'studio_board',
  sources: 'studio_sources',
  transcript: 'studio_transcript',
  frames: 'studio_frames',
  rhythm: 'studio_rhythm'
}

/** What the relay needs of a dashboard connection (main's Connection). */
export interface HermesLink {
  isOpen(): boolean
  http<T>(method: string, path: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<T>
  rpc<T>(method: string, params?: Record<string, unknown>): Promise<T>
  studioFile(path: string, signal?: AbortSignal): Promise<Response>
  upload(path: string, bytes: Uint8Array<ArrayBuffer>, timeoutMs?: number): Promise<unknown>
}

export interface StudioCall {
  id: string
  profile: string
  bot?: string
  session?: string
  chat?: string
  tool: string
  args?: Record<string, unknown>
  blob?: { name?: string; bytes?: number }
}

export interface RelayDeps {
  /** The dashboards Conduit is connected to now, by address. */
  hosts(): string[]
  link(host: string): HermesLink | null
  computer(): { id: string; name: string; platform: string }
  /** Runs a Studio tool for an agent: the production it went to, and the tool's answer. */
  call(name: string, args: Record<string, unknown>, info: AgentInfo): Promise<{ production: { title: string; folder?: string }; out: Record<string, unknown> & { images?: Image[] } }>
  /** A folder for files on their way in. */
  incoming(): string
}

interface Answer {
  ok: boolean
  production?: string
  data?: Record<string, unknown>
  images?: { caption: string; b64: string; mime: string }[]
  code?: string
  message?: string
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>(done => {
    const stop = () => (clearTimeout(timer), done())
    const timer = setTimeout(() => (signal.removeEventListener('abort', stop), done()), ms)
    signal.addEventListener('abort', stop, { once: true })
  })

const sizeWords = (bytes: number) => (bytes >= 1024 ** 3 ? `${+(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${+(bytes / 1024 ** 2).toFixed(1)} MB` : `${bytes} bytes`)

/** A bounded copy of a download: past `max` bytes the stream fails, so a runaway file can't fill the disk. */
export function capped(body: import('node:stream/web').ReadableStream<Uint8Array>, max: number): import('node:stream/web').ReadableStream<Uint8Array> {
  let seen = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        seen += chunk.byteLength
        if (seen > max) out.error(new Error(`that file is larger than ${sizeWords(max)}`))
        else out.enqueue(chunk)
      }
    }) as unknown as import('node:stream/web').TransformStream<Uint8Array, Uint8Array>
  )
}

/** Strings that name this computer's files or loopback pages: a bot on another host gets the file's name only. */
const LOCAL_URL = /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)|file:\/\/)/i
const ABSOLUTE = /^(\/|[A-Za-z]:[\\/]|\\\\)/
export function forRemote(value: unknown, roots: string[]): unknown {
  if (typeof value === 'string') {
    if (LOCAL_URL.test(value)) return undefined
    if (ABSOLUTE.test(value)) return basename(value.replace(/\\/g, '/'))
    let text = value
    for (const root of roots) if (root.length > 3) text = text.split(root).join('…')
    return text
  }
  if (Array.isArray(value)) return value.map(v => forRemote(v, roots)).filter(v => v !== undefined)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const kept = forRemote(v, roots)
      if (kept !== undefined) out[k] = kept
    }
    return out
  }
  return value
}

/** The start of a path of this computer: /…, C:\… or C:/…, \\server\… (not //host, a web address without its scheme). */
const PATH_START = String.raw`(?:\/(?!\/)|[A-Za-z]:[\\/]|\\\\)`
/** Quoted (Node's file errors): up to the quote that ends it, so a quote inside a folder's name doesn't cut it short. */
const QUOTED_PATH = new RegExp(String.raw`(['"\x60])(${PATH_START}[^\n]*?)\1(?=$|[\s,.;:)\]])`, 'g')
/** At the start of a line up to ": " (FFmpeg's "path: message"), spaces and all. */
const LEAD_PATH = new RegExp(String.raw`^(${PATH_START}[^\n'"\x60]*?)(?=:\s)`, 'gm')
/** Bare after a colon, to the end of the line ("no such file: <path>"), spaces and all. */
const TAIL_PATH = new RegExp(String.raw`(:\s+)(${PATH_START}[^\n'"\x60]*?)\s*$`, 'gm')
/** Bare (FFmpeg's and others' "path: message"): a run with no spaces. */
const BARE_PATH = new RegExp(String.raw`(^|[\s(=\[])(${PATH_START}[^\s'"\x60,;)\]]+?)(?=:?(?:$|[\s,;)\]]))`, 'g')
const fileName = (path: string) => basename(path.replace(/\\/g, '/'))

/** An error a bot reads: a path of this computer in it, quoted or not, becomes its file name. */
export function remoteMessage(message: string, roots: string[] = [homedir(), tmpdir()]): string {
  const named = message
    .replace(QUOTED_PATH, (_m, q: string, path: string) => `${q}${fileName(path)}${q}`)
    .replace(LEAD_PATH, (_m, path: string) => fileName(path)).replace(TAIL_PATH, (_m, lead: string, path: string) => `${lead}${fileName(path)}`)
    .replace(BARE_PATH, (_m, lead: string, path: string) => `${lead}${fileName(path)}`)
  return String(forRemote(named, roots) ?? '')
}

export class HermesRelay {
  private loops = new Map<string, AbortController>()
  private timer: ReturnType<typeof setInterval> | null = null
  /** Dashboards whose plugin has no Studio, and when to ask again. */
  private without = new Map<string, number>()

  constructor(private deps: RelayDeps) {}

  start(): void {
    if (this.timer) return
    this.sync()
    this.timer = setInterval(() => this.sync(), 5_000)
    this.timer.unref?.()
  }

  /** Stops polling and tells each plugin Studio is off here, so what waits is answered at once. */
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const id = this.deps.computer().id
    for (const [host, loop] of this.loops) {
      loop.abort()
      const link = this.deps.link(host)
      if (link?.isOpen()) void link.http('DELETE', `${BASE}/studio/computer?computer=${encodeURIComponent(id)}`).catch(() => {})
    }
    this.loops.clear()
  }

  /** A poll for every connected dashboard, none for one that's gone. */
  sync(): void {
    const want = new Set(this.deps.hosts())
    for (const [host, loop] of this.loops)
      if (!want.has(host)) {
        loop.abort()
        this.loops.delete(host)
        // its plugin answers what waits for this computer at once, as when Studio goes off
        const link = this.deps.link(host)
        if (link?.isOpen()) void link.http('DELETE', `${BASE}/studio/computer?computer=${encodeURIComponent(this.deps.computer().id)}`).catch(() => {})
      }
    for (const host of want)
      if (!this.loops.has(host)) {
        const loop = new AbortController()
        this.loops.set(host, loop)
        void this.poll(host, loop.signal)
      }
  }

  private async serves(host: string, link: HermesLink): Promise<boolean> {
    const until = this.without.get(host)
    if (until && Date.now() < until) return false
    try {
      const status = await link.http<{ capabilities?: unknown }>('GET', `${BASE}/capabilities`, undefined, 15_000)
      const caps = Array.isArray(status?.capabilities) ? status.capabilities : []
      if (caps.includes(STUDIO_CAPABILITY)) {
        this.without.delete(host)
        return true
      }
    } catch {
      /* no plugin, or it didn't answer: asked again later */
    }
    this.without.set(host, Date.now() + RECHECK_MS)
    return false
  }

  private async poll(host: string, signal: AbortSignal): Promise<void> {
    let backoff = 2_000
    let checked = false
    while (!signal.aborted) {
      const link = this.deps.link(host)
      if (!link?.isOpen()) {
        checked = false
        await wait(5_000, signal)
        continue
      }
      if (!checked) {
        if (!(await this.serves(host, link))) {
          await wait(RECHECK_MS, signal)
          continue
        }
        checked = true
      }
      const me = this.deps.computer()
      const q = new URLSearchParams({ computer: me.id, name: me.name, platform: me.platform, wait: String(WAIT_S) })
      try {
        const got = await link.http<{ requests?: StudioCall[] }>('GET', `${BASE}/studio/next?${q}`, undefined, (WAIT_S + 15) * 1000, signal)
        backoff = 2_000
        for (const call of got?.requests ?? []) void this.handle(host, link, call)
      } catch (e) {
        if (signal.aborted) return
        // the route went away (an older plugin after a downgrade): ask about Studio again
        if ((e as { code?: number }).code === 404) checked = false
        await wait(backoff, signal)
        backoff = Math.min(60_000, backoff * 2)
      }
    }
  }

  /** One call: runs it, and answers it whatever happens. */
  async handle(host: string, link: HermesLink, call: StudioCall): Promise<void> {
    const me = this.deps.computer()
    const answer = await this.run(host, link, call).catch((e: Error): Answer => ({ ok: false, code: 'refused', message: remoteMessage(String(e?.message ?? e)) }))
    try {
      await link.http('POST', `${BASE}/studio/result`, { computer: me.id, id: call.id, result: answer }, 60_000)
    } catch (e) {
      console.warn('Conduit Studio: an answer to a bot did not arrive:', (e as Error).message)
    }
  }

  private async run(host: string, link: HermesLink, call: StudioCall): Promise<Answer> {
    const tool = TOOLS[call.tool]
    if (!tool) return { ok: false, code: 'bad_action', message: `Studio has no ${call.tool}` }
    const info: AgentInfo = {
      kind: 'hermes',
      name: (call.bot || call.profile || 'Hermes').slice(0, 64),
      sessionId: call.session || undefined,
      host,
      profile: call.profile || 'default'
    }
    const args: Record<string, unknown> = { ...(call.args ?? {}) }
    const me = this.deps.computer()
    const q = `computer=${encodeURIComponent(me.id)}&id=${encodeURIComponent(call.id)}`
    let incoming: string | null = null
    try {
      if (call.tool === 'publish') {
        const dir = this.deps.incoming()
        mkdirSync(dir, { recursive: true })
        const ext = extname(call.blob?.name ?? '').toLowerCase().replace(/[^.\w]/g, '').slice(0, 10)
        incoming = join(dir, `${randomBytes(8).toString('hex')}${ext}`)
        const response = await link.studioFile(`${BASE}/studio/blob?${q}`)
        if (!response.body) throw new Error('the file did not arrive')
        const declared = Number(response.headers.get('content-length') ?? 0)
        if (declared > MAX_UPLOAD_BYTES) throw new Error(`that file is larger than ${sizeWords(MAX_UPLOAD_BYTES)}`)
        await streamToFile(capped(response.body as import('node:stream/web').ReadableStream<Uint8Array>, MAX_UPLOAD_BYTES), incoming)
        args.path = incoming
      }
      const { production, out } = await this.deps.call(tool, args, info)
      const { images, ...rest } = out
      if (call.tool === 'fetch' && typeof rest.upload === 'string') {
        const file = rest.upload
        delete rest.upload
        if (statSync(file).size > MAX_UPLOAD_BYTES) throw new Error(`that file is larger than ${sizeWords(MAX_UPLOAD_BYTES)}`)
        const bytes = await readFile(file)
        await link.upload(`${BASE}/studio/blob?${q}`, new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) as Uint8Array<ArrayBuffer>)
      }
      // the bot is on another computer: no path or loopback address of this one goes back to it
      const roots = [production.folder, homedir()].filter((r): r is string => !!r)
      return {
        ok: true,
        production: production.title,
        data: forRemote(rest, roots) as Record<string, unknown>,
        images: (images ?? []).map(i => ({ caption: forRemote(i.caption, roots) as string, b64: i.b64, mime: i.mime }))
      }
    } finally {
      if (incoming) rmSync(incoming, { force: true })
    }
  }

  /** Whether a poke reaches a bot now: its dashboard is connected and it called from a chat. */
  capabilities(a: Agent): { live: boolean; why: string; gone?: boolean } {
    if (!a.host || !a.sessionId) return { live: false, why: 'it gets changes when it next checks' }
    if (!this.deps.link(a.host)?.isOpen()) return { live: false, why: 'Conduit isn’t connected to its Hermes now; it gets changes when it next checks' }
    return { live: true, why: '' }
  }

  /** "Changes are waiting" in the bot's chat: a steer of a running turn, else a hidden turn of its own. */
  async poke(a: Agent, text: string): Promise<{ ok: boolean; why?: string }> {
    const link = a.host ? this.deps.link(a.host) : null
    if (!link?.isOpen() || !a.sessionId) return { ok: false, why: 'its Hermes is not connected' }
    const profile = a.profile && a.profile !== 'default' ? { profile: a.profile } : {}
    try {
      const snapshot = await link.rpc<{ running?: unknown; execution_generation?: unknown } | null>('session.resume', {
        session_id: a.sessionId,
        cols: 96,
        source: 'desktop',
        omit_messages: true,
        ...profile
      })
      if (snapshot?.running === true) {
        const generation = typeof snapshot.execution_generation === 'number' ? { execution_generation: snapshot.execution_generation } : {}
        await link.rpc('session.steer', { session_id: a.sessionId, text, ...profile, ...generation })
        return { ok: true }
      }
      try {
        await link.rpc('prompt.submit', { session_id: a.sessionId, text, display_kind: 'hidden', ...profile })
      } catch (e) {
        // a Hermes that has no hidden turns: the poke shows as a message in the chat
        if (!/display_kind/.test((e as Error).message ?? '')) throw e
        await link.rpc('prompt.submit', { session_id: a.sessionId, text, ...profile })
      }
      return { ok: true }
    } catch (e) {
      return { ok: false, why: (e as Error).message || 'Hermes refused it' }
    }
  }
}

/** Studio's reach: Hermes bots through the relay, everyone else as `local` reaches them. */
/** Codex agents Studio started itself (codex.ts), when there are any. */
export interface CodexReach {
  capabilities(a: Agent): { live: boolean; why: string; busy?: boolean }
  poke(a: Agent, text: string): Promise<{ ok: boolean; why?: string }>
}

export function reachWith(local: AgentReach, relay: () => HermesRelay | null, codex: () => CodexReach | null = () => null, claude: () => CodexReach | null = () => null): AgentReach {
  // Codex, or a Claude Code Studio started (known by the key it gave it): reached through the host that runs it
  const started = (a: Agent) => (a.kind === 'codex' ? codex() : a.kind === 'claude-code' && a.sessionId?.startsWith(STUDIO_CLAUDE) ? claude() : null)
  return {
    capabilities(a) {
      if (a.kind === 'hermes') return relay()?.capabilities(a) ?? { live: false, why: 'it gets changes when it next checks' }
      const c = started(a)
      if (c) return c.capabilities(a)
      return local.capabilities(a)
    },
    poke(a, text) {
      if (a.kind === 'hermes') return relay()?.poke(a, text) ?? Promise.resolve({ ok: false, why: 'Studio is off' })
      const c = started(a)
      if (c) return c.poke(a, text)
      return local.poke(a, text)
    }
  }
}
