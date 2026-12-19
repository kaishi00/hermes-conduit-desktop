/**
 * Where an interactive card's code runs (hermes-conduit: Cards Hermes shows, stage 1b): a frame served from a
 * scheme of its own, sandboxed (an opaque origin that keeps nothing), that starts one Web Worker per card from
 * the notifier's cards/runtime.js, copied here byte for byte (scripts/check-card-runtime.mjs). The frame's policy
 * lets a worker eval the card's code and reach nothing: no network, no other frame, no storage; the worker
 * inherits it, and the runtime takes away what's left (fetch, sockets, other workers) before any card loads.
 * The chat that draws the card stops a worker that takes too long (state/cardRuntime.ts).
 */
import { protocol } from 'electron'
import { createHash } from 'node:crypto'
import runtime from '../shared/cards/runtime.js?raw'

export const CARD_SCHEME = 'conduit-card'
export const CARD_FRAME_URL = `${CARD_SCHEME}://runtime/frame.html`

/** The card runtime's own frame, the one frame of the scheme a window lets load (navigation.ts). */
export const isCardFrameUrl = (url: string): boolean => url === CARD_FRAME_URL

export const CARD_SCHEME_PRIVILEGES: Electron.CustomScheme = { scheme: CARD_SCHEME, privileges: { standard: true, secure: true } }

/**
 * The frame's one script: a worker per card from the runtime's source, and the messages between the chat and it.
 * A message names its card; `stop` ends that card's worker. A worker that fails says so, and is gone.
 */
export const FRAME_SCRIPT =
  `(()=>{const SOURCE=${JSON.stringify(runtime).replace(/</g, '\\u003c')};` +
  'const url=URL.createObjectURL(new Blob([SOURCE],{type:"text/javascript"}));const workers=new Map();' +
  'const tell=(card,data)=>parent.postMessage({conduitCardAnswer:Object.assign({card},data)},"*");' +
  'const stop=card=>{const w=workers.get(card);if(w){w.terminate();workers.delete(card)}};' +
  'addEventListener("message",e=>{if(e.source!==parent)return;const m=e.data&&e.data.conduitCard;' +
  'if(!m||typeof m.card!=="string")return;if(m.op==="stop")return stop(m.card);let w=workers.get(m.card);' +
  'if(!w){w=new Worker(url);w.onmessage=ev=>tell(m.card,{answer:ev.data});' +
  'w.onerror=ev=>{ev.preventDefault();stop(m.card);tell(m.card,{failed:true})};workers.set(m.card,w)}' +
  'w.postMessage(m.message)});parent.postMessage({conduitCardReady:true},"*")})()'

const SCRIPT_HASH = createHash('sha256').update(FRAME_SCRIPT).digest('base64')

/**
 * Only the frame's own script runs, and the card code it evals in a worker started from a blob. Nothing is
 * fetched, framed, shown or kept: default-src 'none' covers connect-src, so a worker can't reach the network.
 */
export const FRAME_POLICY = [
  "default-src 'none'",
  `script-src 'sha256-${SCRIPT_HASH}' 'unsafe-eval'`,
  'worker-src blob:',
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

export const FRAME_HTML = `<!doctype html><meta charset="utf-8"><title>Card runtime</title><script>${FRAME_SCRIPT}</script>`

/** Once the app is ready: the frame is the scheme's only page. */
export function serveCardRuntime(): void {
  protocol.handle(CARD_SCHEME, request => {
    const url = new URL(request.url)
    if (url.host !== 'runtime' || url.pathname !== '/frame.html') return new Response(null, { status: 404 })
    return new Response(FRAME_HTML, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': FRAME_POLICY, 'cache-control': 'no-store' }
    })
  })
}
