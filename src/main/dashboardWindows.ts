/**
 * A dashboard window: the whole app on another saved Hermes, so each Hermes
 * someone runs can have a window of its own (Eric, 2026-12-06, from
 * Lyuseefur's eight). It loads the app's page with its Hermes in the hash
 * and draws the main window's own title bar; the main process reads its
 * calls, events and status through that Hermes' kept connection.
 */
import { app, BrowserWindow, nativeTheme } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dashboardWindowHash, readDashboardReopen, type DashboardReopen } from '../shared/dashboardWindows'
import { addressName } from '../shared/hostNames'
import type { WindowPlace } from '../shared/windowPlaces'
import { writeFileAtomic } from './atomicWrite'
import { confineNavigation } from './navigation'
import { keepWindowPlace, openingPlace, reopeningPlace } from './windowPlaces'

const isMac = process.platform === 'darwin'

/**
 * A new dashboard window on `url`: at `reopen`, its place at the last quit, when it opens again at launch; else
 * where a dashboard window was last, beside any already open.
 */
export function createDashboardWindow(url: string, label: string | undefined, reopen?: WindowPlace): BrowserWindow {
  const min = { width: 760, height: 520 }
  const place = reopen ? reopeningPlace(reopen, min) : openingPlace('dashboard', { width: 1180, height: 780 }, min)
  const window = new BrowserWindow({
    ...place.bounds,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: `${label || addressName(url)} – Conduit`,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#f5f5f7',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: isMac ? { x: 20, y: 24 } : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // For the workbench's Browser tabs, as in the main window (watchDockedChats lets no other frame in).
      webviewTag: true
    }
  })
  keepWindowPlace(window, 'dashboard', place)
  window.on('ready-to-show', () => {
    if (place.maximized) window.maximize()
    else window.show()
    window.focus()
  })
  confineNavigation(window.webContents)
  const hash = dashboardWindowHash(url).slice(1)
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
  else void window.loadFile(join(__dirname, '../renderer/index.html'), { hash })
  return window
}

const listPath = () => join(app.getPath('userData'), 'open-dashboard-windows.json')

/** The dashboard windows open at the last quit (stage 2b, under Reopen Chat Windows); none when the file is missing or unreadable. */
export function readOpenDashboardWindows(cap: number): DashboardReopen[] {
  try {
    return readDashboardReopen(JSON.parse(readFileSync(listPath(), 'utf8')), cap)
  } catch {
    return []
  }
}

/** Keeps the list; an unwritable file only means the next launch reopens what it last held. */
export function writeOpenDashboardWindows(entries: readonly DashboardReopen[]): void {
  try {
    writeFileAtomic(listPath(), JSON.stringify(entries, null, 2))
  } catch {
    // Not saved.
  }
}
