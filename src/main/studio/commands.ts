/**
 * Render commands: a scene whose plan names a command that renders it
 * (Remotion, HyperFrames, Blender, an FFmpeg script, a ComfyUI workflow).
 * Studio fills in a few placeholders, runs the command in the production's
 * folder, shows its progress and keeps its log, and takes the file it writes
 * as the scene's next version. A tool only has to understand its own command
 * line (Eric, 2026-12-11: "contracts, not integrations").
 *
 * A command runs code on the person's computer, so none runs until the
 * person allows that exact command line for that production, in Studio's
 * window (production.ts keeps the answers). Kept free of Electron.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { RenderSpec } from '../../shared/studio'

/** The placeholders a command line may use: the whole vocabulary. */
export const PLACEHOLDERS = ['out', 'fps', 'w', 'h', 'from', 'to', 'scene'] as const
export type Vars = Record<(typeof PLACEHOLDERS)[number], string>

export const RENDER_EXTS = ['mp4', 'mov', 'webm', 'mkv'] as const
const MAX_ARGS = 200
const MAX_ARG = 2000
const MAX_INPUTS = 200
/** Inputs bigger than this are known by their size and time, not read whole at every scan. */
const READ_UP_TO = 32 << 20
/** The log kept per render: once it passes four times this, it is cut back to this much, its newest part. */
const LOG_KEEP = 256 << 10
const LOG_ROLL = LOG_KEEP * 4

/** Checks an agent's render block; throws with what's wrong. Paths in inputs stay inside the production's folder. */
export function cleanRender(raw: unknown, folder: string): RenderSpec {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('render is { cmd, args, inputs }: the command that renders the scene')
  const r = raw as Record<string, unknown>
  const cmd = typeof r.cmd === 'string' ? r.cmd.trim() : ''
  if (!cmd || cmd.length > 300) throw new Error('render.cmd is the program to run, e.g. "npx" or "blender"')
  const args = r.args === undefined ? [] : r.args
  if (!Array.isArray(args) || args.length > MAX_ARGS || !args.every(a => typeof a === 'string' && a.length <= MAX_ARG))
    throw new Error(`render.args is a list of at most ${MAX_ARGS} words, each a string`)
  if (!args.some(a => a.includes('{out}'))) throw new Error('render.args must say where the file goes, with {out}')
  const unknown = [...new Set(args.flatMap(a => [...a.matchAll(/\{(\w+)\}/g)].map(m => m[1])))].filter(k => !(PLACEHOLDERS as readonly string[]).includes(k))
  if (unknown.length) throw new Error(`render.args uses ${unknown.map(k => `{${k}}`).join(', ')}; the placeholders are ${PLACEHOLDERS.map(k => `{${k}}`).join(' ')}`)
  const inputs = r.inputs === undefined ? [] : r.inputs
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS || !inputs.every(i => typeof i === 'string' && i.trim()))
    throw new Error(`render.inputs is a list of at most ${MAX_INPUTS} files the render reads`)
  const kept = inputs.map(i => {
    const rel = relative(folder, resolve(folder, i as string))
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`render.inputs: ${i} is outside the production's folder`)
    return rel.split(sep).join('/')
  })
  const ext = r.ext === undefined ? 'mp4' : r.ext
  if (!(RENDER_EXTS as readonly unknown[]).includes(ext)) throw new Error(`render.ext is one of ${RENDER_EXTS.join(', ')}`)
  return { cmd, args: args as string[], ...(kept.length ? { inputs: kept } : {}), ...(ext !== 'mp4' ? { ext: ext as RenderSpec['ext'] } : {}) }
}

/** The command line as the person approves it: the program and its words, placeholders unfilled. */
export function commandLine(r: Pick<RenderSpec, 'cmd' | 'args'>): string {
  return [r.cmd, ...(r.args ?? [])].map(a => (/^[\w@%+=:,./{}-]+$/.test(a) ? a : JSON.stringify(a))).join(' ')
}

/** Which approval a render needs: one per command line in a production. */
export function commandKey(r: Pick<RenderSpec, 'cmd' | 'args'>): string {
  return createHash('sha1').update(JSON.stringify([r.cmd, r.args ?? []])).digest('hex').slice(0, 16)
}

/** Whether the command renders only the scene's used stretch ({from} or {to}), so its file starts at the scene's in. */
export const rendersRange = (r: Pick<RenderSpec, 'args'>): boolean => (r.args ?? []).some(a => /\{(from|to)\}/.test(a))

/** Every file an input names: itself, or for a folder what is in it. */
function filesOf(abs: string, out: string[] = [], depth = 0): string[] {
  try {
    const st = statSync(abs)
    if (st.isFile()) out.push(abs)
    else if (st.isDirectory() && depth < 6)
      for (const f of readdirSync(abs).sort()) if (!/^(node_modules|\.git|\.conduit-studio)$/.test(f)) filesOf(join(abs, f), out, depth + 1)
  } catch {
    /* gone */
  }
  return out
}

/**
 * What a render is made from: its command, the placeholders' values (but not {out}), and its inputs' contents,
 * so the same command over the same files is the same render, made once. Null when an input is missing.
 */
export function renderHash(r: RenderSpec, folder: string, vars: Omit<Vars, 'out'>, sum: (abs: string) => string | null): { hash: string } | { missing: string } {
  const h = createHash('sha1').update(JSON.stringify([r.cmd, r.args, r.ext ?? 'mp4', vars]))
  for (const i of r.inputs ?? []) {
    const abs = resolve(folder, i)
    if (!existsSync(abs)) return { missing: i }
    for (const f of filesOf(abs)) {
      const st = statSync(f)
      h.update(relative(folder, f) + '\0' + (st.size > READ_UP_TO ? `${st.size}:${st.mtimeMs}` : (sum(f) ?? `${st.size}:${st.mtimeMs}`)))
    }
  }
  return { hash: h.digest('hex').slice(0, 12) }
}

export function fill(args: string[], vars: Vars): string[] {
  return args.map(a => a.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k as keyof Vars] : m)))
}

/** How far along a tool says it is, from a line of its output: "42%", or "frame 12/96" and the like. */
export function progressOf(line: string): number | null {
  const pct = [...line.matchAll(/(\d{1,3}(?:\.\d+)?)\s?%/g)].at(-1)
  if (pct) {
    const p = Number(pct[1]) / 100
    if (p >= 0 && p <= 1) return p
  }
  const of = [...line.matchAll(/\b(\d+)\s*(?:\/|of)\s*(\d+)\b/g)].at(-1)
  if (of && Number(of[2]) > 0 && Number(of[1]) <= Number(of[2])) return Number(of[1]) / Number(of[2])
  return null
}

/** Quotes a word for cmd.exe, which Windows needs to start npx, pnpm and other .cmd programs. */
function winQuote(a: string): string {
  return /^[\w@+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`
}

export interface Run {
  done: Promise<{ ok: true } | { ok: false; why: string }>
  stop(): void
}

/** Runs a filled-in command in `cwd`, its output going to `log`, its progress to `onProgress`. */
/** A render that writes nothing for this long is taken as hung and stopped, so the scenes behind it still render. */
export const QUIET_LIMIT_MS = 10 * 60_000

export function runCommand(cmd: string, args: string[], o: { cwd: string; log: string; onProgress: (p: number) => void; quietMs?: number }): Run {
  const head = `$ ${commandLine({ cmd, args })}\n`
  writeFileSync(o.log, head)
  const win = process.platform === 'win32'
  const p = win
    ? spawn([cmd, ...args].map(winQuote).join(' '), { cwd: o.cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(cmd, args, { cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let written = Buffer.byteLength(head)
  let tail = ''
  let hung = false
  /**
   * Adds output to the log, and once the log passes LOG_ROLL rewrites it with its newest LOG_KEEP instead, so the
   * file always ends with the latest output: a render that fails after megabytes of progress lines shows its
   * failure, not the middle of its run. Counted in bytes, and cut at a line's start, so a log of any script reads
   * as whole lines.
   */
  const write = (s: string) => {
    const add = Buffer.from(s)
    if (written + add.length > LOG_ROLL) {
      try {
        const kept = readFileSync(o.log)
        const from = Math.max(0, kept.length - LOG_KEEP)
        // the kept part starts at a line of its own, \r progress lines included; where the window holds no break
        // at all it starts where the window does, so the log is still cut back rather than growing forever
        const next = firstBreak(kept, from)
        // a \r\n pair is one break: the kept part starts after both, not between them
        const at = next >= 0 && next < kept.length - 1 ? (kept[next] === 13 && kept[next + 1] === 10 ? next + 2 : next + 1) : from
        const note = Buffer.from('[... earlier output dropped]\n')
        writeFileSync(o.log, Buffer.concat([note, kept.subarray(at)]))
        written = note.length + kept.length - at
      } catch {
        written = 0
      }
    }
    appendFileSync(o.log, add)
    written += add.length
  }
  const quietMs = o.quietMs ?? QUIET_LIMIT_MS
  let quiet: NodeJS.Timeout | null = null
  const watch = () => {
    if (quiet) clearTimeout(quiet)
    quiet = setTimeout(() => {
      hung = true
      stop()
    }, quietMs)
  }
  const take = (d: Buffer) => {
    watch()
    const s = String(d)
    tail = (tail + s).slice(-4000)
    write(s)
    for (const line of s.split(/[\r\n]+/)) {
      const at = progressOf(line)
      if (at !== null) o.onProgress(at)
    }
  }
  p.stdout?.on('data', take)
  p.stderr?.on('data', take)
  const done = new Promise<{ ok: true } | { ok: false; why: string }>(ok => {
    p.on('error', e => {
      if (quiet) clearTimeout(quiet)
      ok({ ok: false, why: `${cmd} didn't start: ${e.message}` })
    })
    p.on('close', (code, signal) => {
      if (quiet) clearTimeout(quiet)
      if (hung) return ok({ ok: false, why: `${cmd} wrote nothing for ${Math.round(quietMs / 60_000) || 1} min, so Conduit stopped it` })
      if (code === 0) return ok({ ok: true })
      const last = tail.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(-8).join('\n')
      ok({ ok: false, why: `${cmd} stopped (${signal ?? code})${last ? `:\n${last}` : ''}` })
    })
  })
  function stop() {
    if (p.exitCode !== null || !p.pid) return
    try {
      // the whole tree: npx and a shell start the real renderer as their child
      if (win) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true })
      else process.kill(-p.pid, 'SIGTERM')
    } catch {
      p.kill()
    }
  }
  watch()
  return { done, stop }
}

/** The first line break in `buf` at or after `from`: a \n, or a \r, which tools' progress bars end their lines with. */
const firstBreak = (buf: Buffer, from: number): number => {
  const nl = buf.indexOf(10, from)
  const cr = buf.indexOf(13, from)
  return nl < 0 ? cr : cr < 0 ? nl : Math.min(nl, cr)
}

/** The last lines of a render's log, for the person and the agent. */
export function logTail(log: string, lines = 20): string {
  try {
    return readFileSync(log, 'utf8').split(/\r?\n/).slice(-lines).join('\n').trim()
  } catch {
    return ''
  }
}
