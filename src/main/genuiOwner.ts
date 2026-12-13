import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { GenuiFocus, GenuiOpenRequest } from '../shared/ipc'
import { validGenuiProfile } from '../shared/genuiFocus'

export const validBoard = (x: unknown): x is string => typeof x === 'string' && x.length === 8 && /^[0-9a-f]{8}$/.test(x)
export const validProfile = validGenuiProfile
export const validConversation = (x: unknown): x is string => typeof x === 'string' && x.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(x) && !/[^A-Za-z0-9_-]/.test(x)
export const validToken = (x: unknown): x is string => typeof x === 'string' && x.length === 36 && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x)

/** A focus notification is from the trusted app, not a board capability. */
export function genuiFocus(input: unknown, shownHost: string | null): GenuiFocus | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const r = input as Record<string, unknown>
  if (Object.keys(r).length !== 3 || !shownHost || r.host !== shownHost || !validProfile(r.profile) || !validConversation(r.conversation)) return null
  return { host: shownHost, profile: r.profile, conversation: r.conversation }
}

export function sameGenuiFocus(a: GenuiFocus, b: GenuiFocus): boolean {
  return a.host === b.host && a.profile === b.profile && a.conversation === b.conversation
}

/** Renderer input is only a candidate owner. No URL/path comes from the board. */
export function genuiRequest(input: unknown, shownHost: string | null): GenuiOpenRequest | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const r = input as Record<string, unknown>
  if (Object.keys(r).length !== 5 || !shownHost || r.host !== shownHost || !validProfile(r.profile) || !validConversation(r.conversation) || !validBoard(r.board) || !validToken(r.token)) return null
  return { host: shownHost, profile: r.profile, conversation: r.conversation, board: r.board, token: r.token }
}

const parser = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).use(remarkMath, { singleDollarTextMath: false })
type Node = { type: string; value?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } }

/** Deliberately narrower than transcript recognition: a real top-level paragraph
 * containing an exact unescaped standalone directive. Code, quotes, tables,
 * raw HTML and embedded link examples are not conversation evidence. */
export function assistantReferencesBoard(text: string, board: string): boolean {
  if (!validBoard(board) || text.length > 1_000_000 || !text.includes(`id="${board}"`)) return false
  const ast = parser.parse(text) as unknown as Node
  const line = new RegExp(`^::blocks\\{[ \\t]*id="${board}"[ \\t]*\\}$`)
  for (const p of ast.children ?? []) {
    if (p.type !== 'paragraph') continue
    for (const n of p.children ?? []) {
      if (n.type !== 'text' || !n.position || typeof n.value !== 'string') continue
      const start = n.position.start.offset, end = n.position.end.offset
      if (start === undefined || end === undefined) continue
      const raw = text.slice(start, end)
      // Verify against the original Markdown, not its decoded escape sequences.
      if (raw !== n.value) continue
      let at = start
      for (const part of raw.split('\n')) {
        const after = at + part.length
        if ((at === 0 || text[at - 1] === '\n') && (after === text.length || text[after] === '\n') && line.test(part)) return true
        at = after + 1
      }
    }
  }
  return false
}

/** Evidence from the authenticated, explicitly selected stored transcript. Not
 * proof of a general authorization model or permission to send/save. */
export function historyReferencesBoard(value: unknown, board: string): boolean {
  const messages = (value as { messages?: unknown } | null)?.messages
  if (!Array.isArray(messages) || messages.length > 100) return false
  return messages.some(row => {
    if (!row || row.role !== 'assistant') return false
    const text = typeof row.text === 'string' ? row.text : typeof row.content === 'string' ? row.content : ''
    return assistantReferencesBoard(text, board)
  })
}

export async function readGenuiHistory(response: Response): Promise<unknown> {
  const body = response.body
  const limit = 4_000_000
  const length = response.headers.get('content-length')
  if (response.status !== 200 || response.redirected || !body || !/^application\/json(?:\s*;.*)?$/i.test(response.headers.get('content-type') ?? '') ||
      (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) {
    if (body && !body.locked) void body.cancel().catch(() => undefined)
    throw new Error('GenUI page unavailable')
  }
  const reader = body.getReader()
  const bytes = Buffer.allocUnsafe(limit)
  let size = 0, done = false
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) { done = true; break }
      if (part.value.byteLength > limit - size) throw new Error('GenUI page unavailable')
      bytes.set(part.value, size); size += part.value.byteLength
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))) as unknown
  } catch { throw new Error('GenUI page unavailable') }
  finally { if (!done) void reader.cancel().catch(() => undefined); reader.releaseLock() }
}
