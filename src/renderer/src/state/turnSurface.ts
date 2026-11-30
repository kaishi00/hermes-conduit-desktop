/**
 * Where a message was sent from, after the phone's TurnSurface (#888): just
 * before a send, the plugin hears the surface (`mac` on a Mac, `windows` on
 * a Windows PC), how the message was entered and the SHA-256 of the exact
 * text `prompt.submit` carries, and that turn gets one line saying so. A
 * send waits for the report at most 600 ms. A send Hermes refused drops its
 * report, tried again after 1, 3 and 9 seconds, so the same words sent from
 * another app in that chat don't take its line; a send whose answer was only
 * lost keeps it. The routes are the dashboard's own, never a profile's.
 *
 * A message sent with the shared browser open beside the chat carries the
 * page on screen too (its address, its title and what's selected on it), so
 * the bot knows what "this page" is without being told (Eric, 2026-11-29).
 * A message no page goes with still says its chat has that browser: a bot
 * asked to use it with nothing open said it had no browser tools until a
 * page went with a message (Hermes defers them, so they aren't in its list).
 */
import type { BrowserViewing } from '../../../shared/sharedBrowser'
import { gateway, GatewayError } from '../gateway'
import { STATUS_PATH, pluginStatus } from './plugin'

export const TURN_SURFACE_PATH = '/api/plugins/conduit_push/turn-surface'
export const DISCARD_PATH = '/api/plugins/conduit_push/turn-surface/discard'
export const REPORT_WAIT_MS = 600
export const DISCARD_RETRY_MS = [1000, 3000, 9000]
/** How long a capabilities answer stands before it's read again. */
const CAPABILITIES_MS = 10 * 60_000

export type Surface = 'mac' | 'windows' | 'linux'
export type Input = 'typed' | 'spoken'

/** The surface this computer reports, or null when the plugin wouldn't take it. */
export function surfaceFor(platform: string, capabilities: string[]): Surface | null {
  if (!capabilities.includes('turn-surface')) return null
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32' && capabilities.includes('turn-surface-windows')) return 'windows'
  if (platform === 'linux' && capabilities.includes('turn-surface-linux')) return 'linux'
  return null
}

export async function sha256Hex(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
}

export function reportBody(sessionId: string, digest: string, surface: Surface, input: Input, heard: boolean, browser?: BrowserViewing | null, sharedBrowser = false): Record<string, unknown> {
  const body: Record<string, unknown> = { session_id: sessionId, text_sha256: digest, surface, input }
  if (heard && input !== 'spoken') body.heard = true
  // The chat's bot has the shared browser, page or no page (a plugin before 0.211.3 ignores the key).
  if (sharedBrowser) body.shared_browser = true
  if (browser?.url) {
    body.browser = {
      url: browser.url,
      ...(browser.title ? { title: browser.title } : {}),
      ...(browser.selection ? { selection: browser.selection } : {}),
      // What the user marked on the page, by number (the plugin's turn-surface-browser-marks).
      ...(browser.marks?.length ? { marks: browser.marks } : {})
    }
  }
  return body
}

/** The plugin takes the user's marks on a page with a message. */
export const MARKS_CAPABILITY = 'turn-surface-browser-marks'

/** How long a send waits to hear what the shared browser shows. */
export const VIEWING_WAIT_MS = 300

/**
 * A chat this window shows whose bot has a shared browser: the chat's live
 * session as it stands, its bot's browser, and whether the page on screen in
 * it goes with the chat's messages (the composer's Viewing chip; without,
 * they go alone, as when the page is left out or no browser shows). The
 * session is asked for at each send: a new chat's is made by its first send,
 * which reports before the page has drawn again.
 */
export interface TurnBrowser {
  session: () => string | null
  key: string
  page: boolean
}

const browsers = new Set<TurnBrowser>()

/** The chat's messages say its bot has this browser, until the returned call. */
export function addTurnBrowser(browser: TurnBrowser): () => void {
  browsers.add(browser)
  return () => {
    browsers.delete(browser)
  }
}

/** The shared browser of the chat whose live session this is, if a chat here has one. */
export function turnBrowserOf(sessionId: string): TurnBrowser | null {
  for (const browser of browsers) if (browser.session() === sessionId) return browser
  return null
}

/** The page a message from this chat goes with, read as it's sent: its address, its title and what's selected on it. */
/**
 * The page as this plugin takes it. One from before the marks would drop them, or refuse a report they made
 * larger than it takes: they stay on the page (which has no Mark button there, sharedBrowser.ts canMark).
 */
export function viewingForPlugin(viewing: BrowserViewing | null, capabilities: string[]): BrowserViewing | null {
  if (!viewing?.marks || capabilities.includes(MARKS_CAPABILITY)) return viewing
  const { marks: _left, ...page } = viewing
  return page
}

async function viewingFor(browser: TurnBrowser | null, capabilities: string[]): Promise<BrowserViewing | null> {
  if (!browser?.page || !capabilities.includes('turn-surface-browser')) return null
  const key = browser.key
  const read = window.conduit.browser
    .viewing(key)
    .then(viewing => viewingForPlugin(viewing, capabilities))
    .catch(() => null)
  return Promise.race([read, new Promise<null>(resolve => setTimeout(() => resolve(null), VIEWING_WAIT_MS))])
}

/** Whether the dashboard signed in to takes the user's marks with a message: a browser beside its chats has Mark. */
export async function marksServed(): Promise<boolean> {
  return host ? (await pluginCapabilities(host)).includes(MARKS_CAPABILITY) : false
}

/** A send Hermes refused (it answered with an error), so no turn of it is coming; a timeout or a dropped socket may have delivered it. */
export function refusedSend(error: unknown): boolean {
  return error instanceof GatewayError && typeof error.code === 'number'
}

let capabilities: { host: string; at: number; list: Promise<string[]> } | null = null

/** The plugin's capabilities on this host, read once in a while. */
function pluginCapabilities(host: string): Promise<string[]> {
  if (capabilities && capabilities.host === host && Date.now() - capabilities.at < CAPABILITIES_MS) return capabilities.list
  const list = gateway
    .http('GET', STATUS_PATH, undefined, 8_000)
    .then(body => {
      const status = pluginStatus(body)
      return status.state === 'reported' ? status.capabilities : []
    })
    .catch(() => {
      capabilities = null
      return [] as string[]
    })
  capabilities = { host, at: Date.now(), list }
  return list
}

let host = ''

/** The dashboard signed in to; another one's capabilities are read again. */
export function setTurnSurfaceHost(next: string): void {
  if (next === host) return
  host = next
  capabilities = null
}

/** Reports where `text` was sent from, ending once the plugin answered or 600 ms passed. */
export async function reportTurnSurface(sessionId: string, text: string, input: Input, heard: boolean): Promise<void> {
  // Read now, as the send starts: the chat may show another by the time the plugin's capabilities are in.
  const browser = turnBrowserOf(sessionId)
  const report = (async () => {
    const capabilities = await pluginCapabilities(host)
    const surface = surfaceFor(window.conduit.platform, capabilities)
    if (!surface) return
    const viewing = await viewingFor(browser, capabilities)
    const body = reportBody(sessionId, await sha256Hex(text), surface, input, heard, viewing, !!browser)
    await gateway.http('POST', TURN_SURFACE_PATH, body, 5_000)
    // The page went with this message, the user's marks on it too: they come down and Mark ends, so the
    // page is the bot's to act on. A report that went without the page keeps them for the next message.
    if (browser && viewing) window.conduit.browser.command(browser.key, { kind: 'marks-sent' })
  })().catch(() => undefined)
  await Promise.race([report, new Promise(resolve => setTimeout(resolve, REPORT_WAIT_MS))])
}

/** Drops the report of a send Hermes refused, on the dashboard it was made on. */
export function discardTurnSurface(sessionId: string, text: string, error: unknown): void {
  if (!refusedSend(error)) return
  const madeOn = host
  void (async () => {
    if (!(await pluginCapabilities(madeOn)).includes('turn-surface-discard')) return
    const body = { session_id: sessionId, text_sha256: await sha256Hex(text) }
    for (let attempt = 0; ; attempt++) {
      if (host !== madeOn) return
      try {
        await gateway.http('POST', DISCARD_PATH, body, 5_000)
        return
      } catch (e) {
        if (!mayGoLater(e) || attempt >= DISCARD_RETRY_MS.length) return
        await new Promise(resolve => setTimeout(resolve, DISCARD_RETRY_MS[attempt]))
      }
    }
  })()
}

/** A discard that didn't go: no answer, a 408 or 429, or a 5xx; a plugin's other refusal stands. */
export function mayGoLater(error: unknown): boolean {
  if (!(error instanceof GatewayError) || typeof error.code !== 'number') return true
  return error.code === 0 || error.code === 408 || error.code === 429 || error.code >= 500
}
