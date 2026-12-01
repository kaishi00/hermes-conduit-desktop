import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const native = new EventEmitter()
const updater = Object.assign(new EventEmitter(), {
  autoDownload: true,
  autoInstallOnAppQuit: false,
  logger: null as unknown,
  checkForUpdates: vi.fn(async () => undefined),
  downloadUpdate: vi.fn(async () => undefined),
  quitAndInstall: vi.fn()
})

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.1.4', getPath: () => '/nonexistent' },
  autoUpdater: native
}))
vi.mock('electron-updater', () => ({ autoUpdater: updater }))

const platform = process.platform

describe('Restart to Update on the Mac (desktop#930)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    native.removeAllListeners()
    updater.removeAllListeners()
    Object.defineProperty(process, 'platform', { value: 'darwin' })
  })
  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(process, 'platform', { value: platform })
  })

  it("is offered once the Mac's own updater has the download, not before", async () => {
    const updates = await import('../src/main/updates')
    updates.startUpdates(() => undefined)
    updater.emit('update-available', { version: '1.1.5' })
    updater.emit('update-downloaded', { version: '1.1.5' })
    expect(updates.updateState().phase).not.toBe('ready')
    native.emit('update-downloaded')
    expect(updates.updateState().phase).toBe('ready')
  })

  it("is offered at once when the Mac's updater got there first, and waits again for a newer release", async () => {
    const updates = await import('../src/main/updates')
    updates.startUpdates(() => undefined)
    updater.emit('update-available', { version: '1.1.5' })
    native.emit('update-downloaded')
    updater.emit('update-downloaded', { version: '1.1.5' })
    expect(updates.updateState().phase).toBe('ready')
    updater.emit('update-available', { version: '1.1.6' })
    updater.emit('update-downloaded', { version: '1.1.6' })
    expect(updates.updateState().phase).not.toBe('ready')
    native.emit('update-downloaded')
    expect(updates.updateState()).toMatchObject({ phase: 'ready' })
  })

  it("is offered anyway when the Mac's updater never says it has the download", async () => {
    const updates = await import('../src/main/updates')
    updates.startUpdates(() => undefined)
    updater.emit('update-available', { version: '1.1.5' })
    updater.emit('update-downloaded', { version: '1.1.5' })
    vi.advanceTimersByTime(2 * 60_000)
    expect(updates.updateState().phase).not.toBe('ready')
    vi.advanceTimersByTime(60_000)
    expect(updates.updateState().phase).toBe('ready')
  })

  it('does not offer the restart after a failure while it waited for the Mac', async () => {
    const updates = await import('../src/main/updates')
    updates.startUpdates(() => undefined)
    updater.emit('update-available', { version: '1.1.5' })
    updater.emit('update-downloaded', { version: '1.1.5' })
    updater.emit('error', new Error('staging failed'))
    vi.advanceTimersByTime(4 * 60_000)
    expect(updates.updateState().phase).not.toBe('ready')
  })
})
