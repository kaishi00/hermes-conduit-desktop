/**
 * A dashboard window: the whole app on another saved Hermes, so each Hermes
 * someone runs can have a window of its own (Eric, 2026-12-06, from
 * Lyuseefur's eight). It loads the app's page with its Hermes in the hash
 * and draws the main window's own title bar; the main process reads its
 * calls, events and status through that Hermes' kept connection.
 */
import { BrowserWindow, nativeTheme } from 'electron'
import { join } from 'node:path'
import { dashboardWindowHash } from '../shared/dashboardWindows'
import { addressName } from '../shared/hostNames'
import { confineNavigation } from './navigation'
import { keepWindowPlace, openingPlace } from './windowPlaces'

const isMac = process.platform === 'darwin'

export function createDashboardWindow(url: string, label: string | undefined, onClosed: () => void): BrowserWindow {
  // Where a dashboard window was last, beside any already open.
  const place = openingPlace('dashboard', { width: 1180, height: 780 }, { width: 760, height: 520 })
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
  window.on('closed', onClosed)
  confineNavigation(window.webContents)
  const hash = dashboardWindowHash(url).slice(1)
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
  else void window.loadFile(join(__dirname, '../renderer/index.html'), { hash })
  return window
}
