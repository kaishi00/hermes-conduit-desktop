/**
 * The workbench's Browser tabs (main/hostPages.ts) take nothing of Conduit's: this preload gives the page no
 * API, and runs only where no passkey window can open (passkeyPage.ts, desktop#1143; Eric, 2026-12-03). There a
 * page's passkey request ends instead of waiting for good, and the tab hears that one started, to say why.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { PASSKEY_WAIT_MS, PASSKEY_WAITING_EVENT, PASSKEY_WAITING_MESSAGE, passkeysEnd } from './passkeyPage'

contextBridge.executeInMainWorld({ func: passkeysEnd, args: [PASSKEY_WAITING_EVENT, PASSKEY_WAIT_MS] })
// A frame's too (a sign-in in a frame of its own): the preload runs in every frame of the page.
addEventListener(PASSKEY_WAITING_EVENT, () => ipcRenderer.sendToHost(PASSKEY_WAITING_MESSAGE))
