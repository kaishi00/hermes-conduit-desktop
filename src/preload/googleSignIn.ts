/**
 * The shared browser's tabs and the sign-in window load sites, not Conduit: this preload gives
 * them nothing. On Google's sign-in page alone it makes what the page reads Firefox's
 * (googleSignInPage.ts); everywhere else it does nothing.
 */
import { contextBridge } from 'electron'
import { asFirefox, isGoogleSignInPage } from './googleSignInPage'

if (isGoogleSignInPage(location)) contextBridge.executeInMainWorld({ func: asFirefox })
