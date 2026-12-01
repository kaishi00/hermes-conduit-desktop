/**
 * What Google's sign-in page reads of the browser, made Firefox's: the page's requests and
 * navigator.userAgent already say Firefox (src/main/browserSignInRules.ts), but Chromium also
 * answers navigator.userAgentData, which Firefox doesn't have, and Google turns away a page
 * that says both. Runs in the page's own world before its scripts (src/preload/googleSignIn.ts),
 * so it takes nothing from outside: executeInMainWorld sends the function's source alone.
 */
export function asFirefox(): void {
  // Firefox has no client hints API at all: the getter goes, so `'userAgentData' in navigator` is false.
  const navigatorType = Object.getPrototypeOf(navigator) as object
  if ('userAgentData' in navigatorType) delete (navigatorType as { userAgentData?: unknown }).userAgentData
  // The passkey autofill offer opens Windows' full passkey window as soon as the page loads, before
  // the user has asked for anything: the page offers its own passkey button instead.
  const credential = (globalThis as { PublicKeyCredential?: { isConditionalMediationAvailable?: () => Promise<boolean> } }).PublicKeyCredential
  if (credential && typeof credential.isConditionalMediationAvailable === 'function') {
    Object.defineProperty(credential, 'isConditionalMediationAvailable', { value: () => Promise.resolve(false), configurable: true, writable: true })
  }
}

/** Google's sign-in page's host: the main process sends its requests as Firefox's by the same rule (isGoogleSignIn). */
export const GOOGLE_SIGN_IN_HOST = 'accounts.google.com'

/** Only Google's sign-in page: every other page in the shared browser reads the browser as it is. */
export function isGoogleSignInPage(location: { protocol: string; hostname: string }): boolean {
  return location.protocol === 'https:' && location.hostname === GOOGLE_SIGN_IN_HOST
}
