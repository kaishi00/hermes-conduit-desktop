import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { answerWindowCallState, tellWindowsRunningTheShell, type ShellWindow } from '../src/main/windowCallStatus'

// The Live call window's running state went to the main window alone, so every dashboard window's `windowCalling`
// mirror stayed false and its Call pill, Resume, answered ring and wake phrases started a second live call on the
// same Hermes (issue 1385). Every window that runs the Shell has to hear it, and no other page.

/** A window as the fan-out sees it, with what it was sent. */
function fakeWindow(id: number, options: { destroyed?: boolean; pageDestroyed?: boolean } = {}) {
  const sent: { channel: string; payload: unknown }[] = []
  const window: ShellWindow = {
    isDestroyed: () => options.destroyed === true,
    webContents: {
      id,
      isDestroyed: () => options.pageDestroyed === true,
      send: (channel, payload) => sent.push({ channel, payload })
    }
  }
  return { window, sent }
}

const CHANNEL = 'conduit:window-call'

describe('the Live call window’s status', () => {
  it('reaches the main window and every dashboard window, and no other page', () => {
    const main = fakeWindow(1)
    const dashboard = fakeWindow(2)
    const otherDashboard = fakeWindow(3)
    const chatWindow = fakeWindow(4)
    const quickAsk = fakeWindow(5)
    const windows = [main.window, dashboard.window, otherDashboard.window, chatWindow.window, quickAsk.window]

    const told = tellWindowsRunningTheShell(windows, new Set([2, 3]), main.window, CHANNEL, true)

    expect(told).toEqual([main.window, dashboard.window, otherDashboard.window])
    expect(main.sent).toEqual([{ channel: CHANNEL, payload: true }])
    expect(dashboard.sent).toEqual([{ channel: CHANNEL, payload: true }])
    expect(otherDashboard.sent).toEqual([{ channel: CHANNEL, payload: true }])
    expect(chatWindow.sent).toEqual([])
    expect(quickAsk.sent).toEqual([])
  })

  it('takes the call ending to the same windows', () => {
    const main = fakeWindow(1)
    const dashboard = fakeWindow(2)

    tellWindowsRunningTheShell([main.window, dashboard.window], new Set([2]), main.window, CHANNEL, false)

    expect(main.sent).toEqual([{ channel: CHANNEL, payload: false }])
    expect(dashboard.sent).toEqual([{ channel: CHANNEL, payload: false }])
  })

  it('skips a dashboard window that is gone, or whose page is', () => {
    const main = fakeWindow(1)
    const closed = fakeWindow(2, { destroyed: true })
    const reloading = fakeWindow(3, { pageDestroyed: true })

    const told = tellWindowsRunningTheShell([main.window, closed.window, reloading.window], new Set([2, 3]), main.window, CHANNEL, true)

    expect(told).toEqual([main.window])
    expect(closed.sent).toEqual([])
    expect(reloading.sent).toEqual([])
  })

  it('still reaches the dashboards when the main window is closed', () => {
    const closedMain = fakeWindow(1, { destroyed: true })
    const dashboard = fakeWindow(2)

    const told = tellWindowsRunningTheShell([closedMain.window, dashboard.window], new Set([2]), closedMain.window, CHANNEL, true)

    expect(told).toEqual([dashboard.window])
    expect(closedMain.sent).toEqual([])
    expect(dashboard.sent).toEqual([{ channel: CHANNEL, payload: true }])
  })

  it('tells the main window once, as the window list holds it too', () => {
    const main = fakeWindow(1)
    const dashboard = fakeWindow(2)

    const told = tellWindowsRunningTheShell([main.window, dashboard.window], new Set([1, 2]), main.window, CHANNEL, true)

    expect(told).toEqual([main.window, dashboard.window])
    expect(main.sent).toEqual([{ channel: CHANNEL, payload: true }])
  })

  it('reaches nothing when no Shell window is left', () => {
    expect(tellWindowsRunningTheShell([fakeWindow(4).window], new Set(), null, CHANNEL, true)).toEqual([])
  })
})

describe('a window that opened while the call runs', () => {
  it('is told the state it missed', () => {
    const page = fakeWindow(2)

    expect(answerWindowCallState(page.window.webContents, CHANNEL, true)).toBe(true)
    expect(page.sent).toEqual([{ channel: CHANNEL, payload: true }])
  })

  it('is told the call ended too, so a reload after an end settles at false', () => {
    const page = fakeWindow(2)

    answerWindowCallState(page.window.webContents, CHANNEL, false)

    expect(page.sent).toEqual([{ channel: CHANNEL, payload: false }])
  })

  it('is skipped when its page is gone', () => {
    const page = fakeWindow(2, { pageDestroyed: true })

    expect(answerWindowCallState(page.window.webContents, CHANNEL, true)).toBe(false)
    expect(page.sent).toEqual([])
  })
})

describe('the fan-out’s wiring', () => {
  it('goes from the Live call window’s report to every Shell window, and answers one that mounts mid-call', () => {
    const main = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')
    const app = readFileSync(join(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
    const preload = readFileSync(join(__dirname, '../src/preload/index.ts'), 'utf8')
    expect(main).toContain('tellWindowsRunningTheShell(BrowserWindow.getAllWindows(), dashboardPages, mainWindow, IPC.windowCall, calling)')
    expect(main).not.toContain('mainWindow.webContents.send(IPC.windowCall')
    expect(main).toContain('ipcMain.on(IPC.windowCallState, event => {\n    answerWindowCallState(event.sender, IPC.windowCall, windowCallRunning)')
    // The mirror every Shell window gates its calls on, and its ask for a status it missed while mounting.
    expect(app).toContain('const off = window.conduit.onWindowCall(setWindowCalling)\n    window.conduit.askWindowCall?.()')
    expect(app).toContain('return off')
    expect(preload).toContain('askWindowCall: () => ipcRenderer.send(IPC.windowCallState)')
  })
})
