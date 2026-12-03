/**
 * A passkey a site asks for in the shared browser on a Mac or on Linux (desktop#1143). Electron has no
 * window there for picking a passkey: not the Mac's own (iCloud Keychain, Touch ID, a password manager
 * set as its passkey provider), not a phone's by QR code. So the request never reaches the system, and
 * the page waits on it for good, a spinner with no prompt. On Windows, Windows Hello's own window opens.
 *
 * Here a page's passkey request ends as a dismissed prompt does (NotAllowedError) once a security key
 * has had time to be touched, so the site offers its other ways in, and the browser says why as the
 * request starts. Runs in the page's own world before its scripts (src/preload/googleSignIn.ts), so it
 * takes nothing from outside but its arguments: executeInMainWorld sends the function's source alone.
 */
export function passkeysEnd(waitingEvent: string, waitMs: number): void {
  // The autofill offer waits for good too, unseen: sites that see it isn't there show their passkey button instead.
  const credential = (globalThis as { PublicKeyCredential?: { isConditionalMediationAvailable?: () => Promise<boolean> } }).PublicKeyCredential
  if (credential && typeof credential.isConditionalMediationAvailable === 'function') {
    Object.defineProperty(credential, 'isConditionalMediationAvailable', { value: () => Promise.resolve(false), configurable: true, writable: true })
  }
  const credentials = (globalThis as { navigator?: { credentials?: Record<'get' | 'create', (options?: unknown) => Promise<unknown>> } }).navigator?.credentials
  if (!credentials) return
  for (const name of ['get', 'create'] as const) {
    const asked = credentials[name]
    if (typeof asked !== 'function') continue
    const original = asked.bind(credentials)
    Object.defineProperty(credentials, name, {
      configurable: true,
      writable: true,
      value: (options?: { publicKey?: unknown; mediation?: string; signal?: AbortSignal }) => {
        // A password, a federated sign-in, or an autofill offer the page asked for anyway: as it is.
        if (!options || !options.publicKey || options.mediation === 'conditional' || options.signal?.aborted) return original(options)
        const ends = new AbortController()
        const page = options.signal
        page?.addEventListener('abort', () => ends.abort(page.reason), { once: true })
        const timer = setTimeout(() => ends.abort(new DOMException('No passkey prompt can open in this browser.', 'NotAllowedError')), waitMs)
        globalThis.dispatchEvent(new Event(waitingEvent))
        return original({ ...options, signal: ends.signal }).finally(() => clearTimeout(timer))
      }
    })
  }
}

/** The event a page's passkey request raises, for the preload's own world to tell the browser. */
export const PASSKEY_WAITING_EVENT = 'conduit-passkey-waiting'
/** The message the preload sends the page's own contents (WebContents.ipc) or its <webview> when it does. */
export { PASSKEY_WAITING_MESSAGE } from '../shared/sharedBrowser'
/** How long a passkey request may wait: long enough to touch a security key, short of a spinner for good. */
export const PASSKEY_WAIT_MS = 10_000

/** Where no passkey window opens: everywhere but Windows, whose own Windows Hello window does. */
export function passkeysCantOpen(platform: string): boolean {
  return platform !== 'win32'
}
