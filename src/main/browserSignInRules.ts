/**
 * What Conduit's sign-in window (browserSignIn.ts) decides without a window:
 * where it keeps a dashboard's sign-in, which cookies go to the dashboard,
 * and when a page is worth asking about.
 */
import { createHash } from 'node:crypto'
import { isSignIn, type CookieJar } from './auth'
import { GOOGLE_SIGN_IN_HOST, isGoogleSignInPage } from '../preload/googleSignInPage'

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
  if (!url.includes(GOOGLE_SIGN_IN_HOST)) return false
  try {
    // The page's own preload goes by the same rule, so what it reads and what it sends stay in step.
    return isGoogleSignInPage(new URL(url))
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
    else {
      this.on.delete(id)
      // A page that comes back later gets its one reload for the name again.
      this.reloads.delete(id)
    }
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

  /**
   * Whether page `id` may load again to take Firefox's name: once, and not again for a while, so a page
   * that somehow still reads another name never loads over and over.
   */
  mayReload(id: number, now: number): boolean {
    const last = this.reloads.get(id)
    if (last !== undefined && now - last < RELOAD_AGAIN_AFTER_MS) return false
    this.reloads.set(id, now)
    return true
  }

  gone(id: number): void {
    this.on.delete(id)
    this.reloads.delete(id)
  }

  private readonly reloads = new Map<number, number>()
}

/** How long after loading a sign-in page again to take Firefox's name it may load again for it. */
export const RELOAD_AGAIN_AFTER_MS = 10_000

/** A page whose name follows where it is: a WebContents, as nameAfterLoad uses it. */
export interface NamedPage {
  readonly id: number
  isDestroyed(): boolean
  getUserAgent(): string
  setUserAgent(userAgent: string): void
  executeJavaScript(code: string): Promise<unknown>
  reload(): void
}

/**
 * Once a page has loaded, its name follows where it is: Firefox's on Google's sign-in, the plain one
 * elsewhere. A name set as a load starts reaches a page that was loaded straight, but not one a redirect
 * brought there (the name never changes during a redirect: that takes Electron's main process down), so a
 * sign-in page whose own script still reads another name loads again. A reload repeats the request as it
 * was, a form's post included. Leaving the sign-in only puts the plain name back, for what loads next.
 */
export async function nameAfterLoad(page: NamedPage, pages: GoogleSignInPages, firefox: string, plain: string, now: () => number = Date.now): Promise<void> {
  if (page.isDestroyed()) return
  const onSignIn = pages.onSignIn(page.id)
  const named = onSignIn ? firefox : plain
  if (page.getUserAgent() !== named) page.setUserAgent(named)
  if (!onSignIn) return
  const read = await page.executeJavaScript('navigator.userAgent').catch(() => named)
  if (read === named || page.isDestroyed() || !pages.onSignIn(page.id)) return
  if (pages.mayReload(page.id, now())) page.reload()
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
