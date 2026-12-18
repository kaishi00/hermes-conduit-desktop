import { BrowserWindow, powerMonitor, screen } from 'electron'
import { t } from '../shared/i18n'
import { driver, driverPath } from './pcDriver'
import { GUIDANCE_MS, GUIDANCE_TITLE, localGuidance } from './localGuidance'

const marker = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<!doctype html><meta charset="utf-8"><title>Conduit guidance</title><style>' +
  'html,body{margin:0;height:100%;overflow:hidden;background:transparent}' +
  'i{position:absolute;inset:1px;border:2px solid #fff;outline:2px solid #8558e4;outline-offset:-2px;border-radius:8px;' +
  'box-shadow:inset 0 0 0 4px #8558e4,inset 0 0 0 5px #fff}</style><i></i>'
)
let stop: (() => void) | undefined
export function stopLocalGuidance() { stop?.() }

/** Short, local-only overlay. Never accepts coordinates from a renderer or remote Hermes. */
export function startLocalGuidance(owner: BrowserWindow, app: unknown, label: unknown, allowed: () => boolean,
  report: (value: { text: string; active: boolean }) => void): boolean {
  if (process.platform !== 'darwin' || stop || !allowed() || !driverPath()
    || typeof app !== 'string' || typeof label !== 'string' || !app.trim() || !label.trim()
    || app.length > 120 || label.length > 120) return false
  const source = owner.webContents
  let live = true
  let tick: ReturnType<typeof setTimeout> | undefined
  let stale: ReturnType<typeof setTimeout> | undefined
  let overlay: BrowserWindow | undefined
  let oldStatus = ''
  const status = (value: string) => {
    if (oldStatus !== value && !owner.isDestroyed()) { oldStatus = value; report({ text: value, active: live }) }
  }
  const current = () => live && allowed() && !owner.isDestroyed()
  const hide = () => { if (overlay && !overlay.isDestroyed()) overlay.hide() }
  const done = () => {
    if (!live) return
    live = false
    stop = undefined
    clearTimeout(tick)
    clearTimeout(stale)
    clearTimeout(limit)
    owner.removeListener('closed', done)
    source.removeListener('did-start-navigation', navigation)
    powerMonitor.removeListener('lock-screen', done)
    powerMonitor.removeListener('suspend', done)
    if (overlay && !overlay.isDestroyed()) overlay.destroy()
    status(t('Screen guidance stopped.'))
  }
  const navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame && !event.isSameDocument) done()
  }
  const limit = setTimeout(done, GUIDANCE_MS)
  stop = done
  owner.once('closed', done)
  source.on('did-start-navigation', navigation)
  powerMonitor.once('lock-screen', done)
  powerMonitor.once('suspend', done)
  status(t('Bring the named app to the front. Conduit will only point, never click.'))
  void (async () => {
    try {
      overlay = new BrowserWindow({
        width: 100, height: 40, show: false, frame: false, title: GUIDANCE_TITLE, transparent: true,
        focusable: false, skipTaskbar: true, resizable: false, hasShadow: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
      })
      overlay.setIgnoreMouseEvents(true)
      overlay.setContentProtection(true)
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
      overlay.setAlwaysOnTop(true, 'floating')
      await overlay.loadURL(marker)
      if (!current()) { done(); return }
      const read = localGuidance(await driver(), app, label, process.pid)
      const refresh = async () => {
        if (!current()) { done(); return }
        const result = await read(current)
        if (!current()) { done(); return }
        if (result.box) {
          const { x, y, width, height } = result.box
          const bounds = { x: Math.floor(x) - 3, y: Math.floor(y) - 3, width: Math.ceil(width) + 6, height: Math.ceil(height) + 6 }
          const area = screen.getDisplayMatching(bounds).bounds
          if (bounds.x < area.x || bounds.y < area.y || bounds.x + bounds.width > area.x + area.width || bounds.y + bounds.height > area.y + area.height) {
            hide()
            status(t('The control isn’t fully visible on one screen.'))
          } else {
            if (!current() || !overlay || overlay.isDestroyed()) { done(); return }
            overlay.setBounds(bounds)
            overlay.showInactive()
            clearTimeout(stale)
            stale = setTimeout(hide, 850)
            status(t('Pointing to the named control. You decide what to click.'))
          }
        } else {
          hide()
          if (result.status === 'lost') { done(); return }
          status(result.status === 'waiting'
            ? t('Bring the named app to the front. Conduit will only point, never click.')
            : t('No unique, visible control with that exact label was found.'))
        }
        tick = setTimeout(() => { void refresh().catch(done) }, 400)
      }
      await refresh()
    } catch { done() }
  })()
  return true
}
