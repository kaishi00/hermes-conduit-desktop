/**
 * The shared browser's tabs and the sign-in window load sites, not Conduit: this preload gives
 * them nothing. On Google's sign-in page alone it makes what the page reads Firefox's
 * (googleSignInPage.ts). Where no passkey window can open (passkeyPage.ts), a page's passkey
 * request ends instead of waiting for good, and the page's own contents hear that one started.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { asFirefox, isGoogleSignInPage } from './googleSignInPage'
import { PASSKEY_WAIT_MS, PASSKEY_WAITING_EVENT, PASSKEY_WAITING_MESSAGE, passkeysCantOpen, passkeysEnd } from './passkeyPage'

if (isGoogleSignInPage(location)) contextBridge.executeInMainWorld({ func: asFirefox })
if (passkeysCantOpen(process.platform)) {
  contextBridge.executeInMainWorld({ func: passkeysEnd, args: [PASSKEY_WAITING_EVENT, PASSKEY_WAIT_MS] })
  // A frame's too (a sign-in in a frame of its own, as Apple's is): the preload runs in every frame of the page.
  addEventListener(PASSKEY_WAITING_EVENT, () => ipcRenderer.send(PASSKEY_WAITING_MESSAGE))
}
