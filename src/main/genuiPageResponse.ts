import { createHash } from 'node:crypto'

/** The current GenUI producer's decimal UTF-8 limit, not JS string length. */
export const MAX_GENUI_PAGE_BYTES = 4_000_000
export interface GenuiPageResponse {
  html: string
  csp: string
  boardVersion: number
  /** Present only after the caller explicitly requests the photo-enabled format. */
  remoteImages?: true
  /** Exact validated producer board JSON; never saved state or renderer data. */
  imageBoardJson?: string
}

const BOARD = '<script id="hb-standalone-data" type="application/json">'
const STATE = '</script>\n<script id="hb-standalone-state" type="application/json">'
const SCRIPT = '</script>\n<script>'
const END = '</script>\n</body>\n</html>\n'

function invalid(): never {
  // Do not include response bodies, URLs, headers or board data in errors.
  throw new Error('Unsupported GenUI page response')
}

function policy(renderer: string, remoteImages: boolean): string {
  const digest = createHash('sha256').update(renderer, 'utf8').digest('base64')
  return ["default-src 'none'", `script-src 'sha256-${digest}'`, "style-src 'unsafe-inline'",
    "connect-src 'none'", remoteImages ? "img-src https:" : "img-src 'none'", "object-src 'none'", "frame-src 'none'",
    "worker-src 'none'", "base-uri 'none'", "form-action 'none'"].join('; ')
}

function head(csp: string, remoteImages: boolean): string {
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    `<meta http-equiv="Content-Security-Policy" content="${csp.replaceAll("'", '&#x27;')}">\n` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="referrer" content="no-referrer">\n<title>GenUI board</title>\n</head>\n<body>\n' +
    `<div id="hb-standalone-root"${remoteImages ? ' data-remote-images="1"' : ''}></div>\n`
}

/** Recognize the exact v1 producer envelope without rewriting its script.
 * This is a format/integrity check, NOT proof of origin or permission to run code.
 */
function envelope(html: string, csp: string, remoteImages: boolean): { version: number; board: string } {
  const prefix = head(csp, remoteImages) + BOARD
  if (!html.startsWith(prefix) || !html.endsWith(END)) invalid()
  const boardEnd = html.indexOf(STATE, prefix.length)
  if (boardEnd < 0) invalid()
  const stateStart = boardEnd + STATE.length
  const stateEnd = html.indexOf(SCRIPT, stateStart)
  if (stateEnd < 0) invalid()
  const board = html.slice(prefix.length, boardEnd)
  const state = html.slice(stateStart, stateEnd)
  const renderer = html.slice(stateEnd + SCRIPT.length, -END.length)
  if (board.includes('<') || state.includes('<') || !renderer.trim() ||
      renderer.startsWith('\ufeff') || /[\r\0]|<\/script|<!--/i.test(renderer) || policy(renderer, remoteImages) !== csp) invalid()
  try {
    const spec: unknown = JSON.parse(board)
    const saved: unknown = JSON.parse(state)
    if (!spec || typeof spec !== 'object' || !saved || typeof saved !== 'object' || Array.isArray(saved)) invalid()
    const snapshot = saved as Record<string, unknown>
    const record = Array.isArray(spec) ? null : spec as Record<string, unknown>
    const blocks = record ? record.blocks : spec
    if (!Array.isArray(blocks) || !blocks.length || blocks.some(block =>
      !block || typeof block !== 'object' || Array.isArray(block) ||
      typeof block.type !== 'string' || !block.type.trim())) invalid()
    const version = record && Object.hasOwn(record, 'version') ? record.version : 1
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) invalid()
    if (record && Object.hasOwn(record, 'updated_at') &&
      (version === 1 || typeof record.updated_at !== 'string' || !record.updated_at.trim())) invalid()
    if (snapshot.boardVersion !== version || snapshot.current !== true || !snapshot.state ||
        typeof snapshot.state !== 'object' || Array.isArray(snapshot.state)) invalid()
    // Edited pages are view-and-try only. Never accept a saved-state payload.
    if (version > 1 && Object.keys(snapshot.state).length !== 0) invalid()
    return { version, board }
  } catch { invalid() }
}

/** Consume only the decoded body stream of a response from the owning transport.
 * The caller must prevent redirects BEFORE dispatch, provide a fetch deadline that
 * covers the body, and revalidate connection/document ownership after this read.
 * No HTTP request, page serving, cache, or bridge is provided here.
 */
export async function readGenuiPageResponse(response: Response, remoteImages = false): Promise<GenuiPageResponse> {
  const headers = response.headers
  const length = headers.get('content-length')
  const csp = headers.get('content-security-policy')
  const body = response.body
  if (typeof remoteImages !== 'boolean' || response.status !== 200 || response.redirected || !body ||
      headers.get('x-hermes-genui-page') !== '1' ||
      !/^text\/html\s*;\s*charset=utf-8$/i.test(headers.get('content-type') ?? '') ||
      headers.get('cache-control') !== 'no-store' || headers.get('x-content-type-options') !== 'nosniff' ||
      headers.get('referrer-policy') !== 'no-referrer' || !csp || csp.length > 512 ||
      (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_GENUI_PAGE_BYTES))) {
    if (body && !body.locked) void body.cancel().catch(() => undefined)
    invalid()
  }
  const reader = body.getReader()
  const bytes = Buffer.allocUnsafe(MAX_GENUI_PAGE_BYTES)
  let size = 0
  let finished = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) { finished = true; break }
      if (value.byteLength > MAX_GENUI_PAGE_BYTES - size) invalid()
      bytes.set(value, size)
      size += value.byteLength
    }
    const html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size))
    const { version: boardVersion, board } = envelope(html, csp, remoteImages)
    return { html, csp, boardVersion, ...(remoteImages ? { remoteImages: true as const, imageBoardJson: board } : {}) }
  } catch { return invalid() }
  finally {
    if (!finished) void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
