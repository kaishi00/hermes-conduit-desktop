import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const home = mkdtempSync(join(tmpdir(), 'conduit-workbench-'))
vi.mock('electron', () => ({
  app: { getPath: () => home, getLocale: () => 'en-US', getPreferredSystemLanguages: () => ['en-US'] },
  nativeTheme: { themeSource: 'system' }
}))

describe('the Workbench switch (Eric 2026-12-15: like Studio, it can be turned off)', () => {
  it('is on unless turned off, and keeps the other settings when it changes', async () => {
    const settings = await import('../src/main/settings')
    expect(settings.workbenchOn()).toBe(true)
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ studio: false }))
    expect(settings.chooseWorkbench(false)).toBe(true)
    expect(settings.workbenchOn()).toBe(false)
    expect(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8'))).toEqual({ studio: false, workbench: false })
    expect(settings.studioOn()).toBe(false)
    settings.chooseWorkbench(true)
    expect(settings.workbenchOn()).toBe(true)
  })
})

describe('the Workbench switch’s wiring (#1873)', () => {
  it('tells every other window when the value flips, skipping destroyed ones and the sender, and the Shell follows', () => {
    const main = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')
    const app = readFileSync(join(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
    const preload = readFileSync(join(__dirname, '../src/preload/index.ts'), 'utf8')
    // Only a value that changed is sent: a failed chooseWorkbench write (false) sends nothing.
    expect(main).toContain(
      "  ipcMain.handle(IPC.setWorkbenchOn, (event, on: unknown) => {\n    const was = workbenchOn()\n    const now = typeof on === 'boolean' && chooseWorkbench(on) ? on : was\n    // Every window's rail and Workbench follow, not only the one whose Settings changed it.\n    if (now !== was) {\n      for (const window of BrowserWindow.getAllWindows()) {\n        if (!window.isDestroyed() && window.webContents !== event.sender) window.webContents.send(IPC.workbenchChanged, now)\n      }\n    }\n    return now\n  })"
    )
    expect(main).toContain('ipcMain.handle(IPC.workbenchOn, () => workbenchOn())')
    expect(preload).toContain('onWorkbenchChanged: listener => listen<boolean>(IPC.workbenchChanged, listener)')
    // Every window starts from the stored value and follows another window's change.
    expect(app).toContain('void window.conduit.workbenchOn?.().then(setWorkbenchOn, () => undefined)')
    expect(app).toContain('return window.conduit.onWorkbenchChanged?.(setWorkbenchOn)')
  })
})
