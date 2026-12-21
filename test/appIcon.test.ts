import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))

const { appIconFile, macDockIcon } = await import('../src/main/appIcon')
const { trayFile } = await import('../src/main/tray')

describe('the app icon choice', () => {
  it('picks the packaged icon for each choice, with the Mac its inset version', () => {
    expect(appIconFile('dark', 'win32')).toBe('app-icon-dark.png')
    expect(appIconFile('light', 'win32')).toBe('app-icon-light.png')
    expect(appIconFile('mark', 'win32')).toBe('app-icon-mark.png')
    expect(appIconFile('light', 'darwin')).toBe('app-icon-light-mac.png')
    expect(appIconFile('mark', 'darwin')).toBe('app-icon-mark-mac.png')
  })

  it('leaves the Mac Dock the bundle’s own icon for dark, so macOS 26 can tint it (issue 855)', () => {
    expect(macDockIcon('dark')).toBeNull()
    expect(macDockIcon('light')).toBe('app-icon-light-mac.png')
    expect(macDockIcon('mark')).toBe('app-icon-mark-mac.png')
  })

  it('gives the Windows tray the same icon', () => {
    expect(trayFile('dark')).toBe('tray.png')
    expect(trayFile('light')).toBe('tray-light.png')
    expect(trayFile('mark')).toBe('tray-mark.png')
  })

  it('ships every icon the picker offers, including the black and gold Conduit Mark', () => {
    const resources = join(__dirname, '../resources')
    const assets = join(__dirname, '../src/renderer/src/assets')
    for (const file of [
      appIconFile('dark', 'win32'),
      appIconFile('light', 'win32'),
      appIconFile('mark', 'win32'),
      appIconFile('light', 'darwin'),
      appIconFile('mark', 'darwin'),
      trayFile('dark'),
      trayFile('light'),
      trayFile('mark'),
      'tray@2x.png',
      'tray-light@2x.png',
      'tray-mark@2x.png'
    ]) {
      expect(existsSync(join(resources, file)), file).toBe(true)
    }
    for (const file of ['app-icon.png', 'app-icon-light.png', 'app-icon-mark.png']) {
      expect(existsSync(join(assets, file)), file).toBe(true)
    }
  })
})
