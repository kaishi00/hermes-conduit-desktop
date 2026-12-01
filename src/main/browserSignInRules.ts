/**
 * What Conduit's sign-in window (browserSignIn.ts) decides without a window:
 * where it keeps a dashboard's sign-in, which cookies go to the dashboard,
 * and when a page is worth asking about.
 */
import { createHash } from 'node:crypto'
import { isSignIn, type CookieJar } from './auth'

/**
 * The browser session a dashboard's sign-in window keeps, one per address
 * (scheme, host and port) and apart from the app's own and every other
 * dashboard's: the proxy and its identity provider remember the account
 * there, so signing in again after the proxy's session runs out is one step.
 */
export function signInPartition(url: string): string {
  return `persist:signin-${createHash('sha256').update(new URL(url).origin).digest('hex').slice(0, 24)}`
}

/**
 * The browser's own name without Electron's and the app's: an identity
 * provider that turns away browsers inside apps (Google does) reads this.
 */
export function plainUserAgent(userAgent: string, appName: string): string {
  const escaped = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return userAgent
    .replace(/\sElectron\/\S+/g, '')
    .replace(new RegExp(`\\s${escaped}\\/\\S+`, 'gi'), '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/**
 * Google's own sign-in page, where Google turns away a browser it takes for one inside an app: "This
 * browser or app may not be secure" (Eric, 2026-12-01, signing in with a passkey in the shared browser).
 * Taking Electron's name out of the user agent (plainUserAgent) gets past the email step and no further.
 */
export function isGoogleSignIn(url: string): boolean {
  // Every request of the shared browser asks: most are answered without parsing the address.
  if (!url.includes('accounts.google.com')) return false
  try {
    const page = new URL(url)
    return page.protocol === 'https:' && page.hostname === 'accounts.google.com'
  } catch {
    return false
  }
}

/**
 * The user agent Google's sign-in page is sent: desktop Firefox's, on this computer's system, a release
 * as new as this Chromium. Google lets Firefox sign in, and Chromium's engine does what that page asks of
 * Firefox, passkeys included, as Electron browsers that sign in to Google do. Firefox sends no client
 * hints, so googleSignInHeaders takes Chromium's out.
 */
export function googleSignInUserAgent(userAgent: string, platform: NodeJS.Platform): string {
  const chrome = Number(/Chrome\/(\d+)/.exec(userAgent)?.[1])
  // Firefox's release numbers run about two ahead of Chrome's.
  const version = Number.isFinite(chrome) && chrome > 0 ? chrome + 2 : 150
  const system = platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : 'X11; Linux x86_64'
  return `Mozilla/5.0 (${system}; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`
}

/**
 * A request's headers sent as Firefox's: Firefox's name and no Chromium client hints. For every request a
 * page on Google's sign-in makes, its scripts and fonts from Google's other hosts too: Google turned the
 * page away while those still said Chromium, and let it through once every request said Firefox (tried on
 * Windows, 2026-12-01).
 */
export function firefoxHeaders(headers: Record<string, string>, firefox: string): Record<string, string> {
  const sent: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (/^sec-ch-ua/i.test(name) || /^user-agent$/i.test(name)) continue
    sent[name] = value
  }
  sent['User-Agent'] = firefox
  return sent
}

/**
 * The pages whose requests go as Firefox's: a page (by its contents' id) is on the list from the moment a
 * navigation, or a redirect, takes it to Google's sign-in, until one takes it elsewhere. A request to the
 * sign-in itself goes as Firefox's whichever page makes it.
 */
export class GoogleSignInPages {
  private readonly on = new Set<number>()

  /** A main-frame navigation or redirect to `url` in page `id`: whether that page now goes as Firefox. */
  went(id: number, url: string): boolean {
    if (isGoogleSignIn(url)) this.on.add(id)
    else this.on.delete(id)
    return this.on.has(id)
  }

  /** Whether a request to `url` from page `id` goes as Firefox's. */
  sendsAsFirefox(id: number | undefined, url: string): boolean {
    return isGoogleSignIn(url) || (id !== undefined && this.on.has(id))
  }

  /** Whether page `id` is on Google's sign-in now, going by its last navigation or redirect. */
  onSignIn(id: number): boolean {
    return this.on.has(id)
  }

  gone(id: number): void {
    this.on.delete(id)
  }
}

/** The cookies the window holds for the dashboard, as requests send them. A name set twice keeps the one with the longer path, as a browser sends it first. */
export function cookieJarOf(cookies: readonly { name: string; value: string; path?: string }[]): CookieJar {
  const jar: CookieJar = {}
  const depth: Record<string, number> = {}
  for (const cookie of cookies) {
    if (!cookie.name) continue
    const length = cookie.path?.length ?? 0
    if (cookie.name in jar && (depth[cookie.name] ?? 0) >= length) continue
    jar[cookie.name] = cookie.value
    depth[cookie.name] = length
  }
  return jar
}

/** Whether the window's page is the dashboard itself, past every sign-in page: only then are its cookies tried. */
export function pastSignIn(pageUrl: string, dashboardUrl: string): boolean {
  let page: URL
  try {
    page = new URL(pageUrl)
  } catch {
    return false
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return false
  return !isSignIn(pageUrl, dashboardUrl)
}

/** A page the window may show: web pages only. */
export function isWebPage(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** How many failed checks in a row the sign-in window makes at its usual pace before it slows down. */
export const CHECK_FAILURES_AT_PACE = 3
/** The longest it waits between checks of a dashboard that keeps failing them. */
export const CHECK_WAIT_MAX_MS = 30_000

/**
 * A page load that arrives while a check is in flight must not be lost: the next
 * `look` runs it even when no new navigation event follows (issue 520). The
 * load the check started on (its `did-finish-load` after the `did-navigate`
 * that began it) is that check's own, so it isn't kept to be checked twice
 * (`sameLoad`, desktop#520).
 */
export function lookRequest(checking: boolean, navigated: boolean, pending: boolean, sameLoad = false): { run: boolean; pending: boolean } {
  if (checking) return { run: false, pending: pending || (navigated && !sameLoad) }
  return { run: navigated || pending, pending: false }
}

/**
 * How long the sign-in window waits before it asks a dashboard again after
 * `failures` checks in a row couldn't be made (a 502 behind the proxy, a
 * ticket route that answers without a ticket): nothing for the first few,
 * then twice as long each time, up to half a minute (desktop#511). A page
 * that loads is asked about at once whatever this says.
 */
export function checkWait(failures: number, paceMs: number): number {
  if (failures < CHECK_FAILURES_AT_PACE) return 0
  return Math.min(CHECK_WAIT_MAX_MS, paceMs * 2 ** (failures - CHECK_FAILURES_AT_PACE + 1))
}
