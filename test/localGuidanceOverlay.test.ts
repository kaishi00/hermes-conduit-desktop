import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { startLocalGuidance, stopLocalGuidance } from '../src/main/localGuidanceOverlay'

const fixture = vi.hoisted(() => ({
  spaces: vi.fn(), ignore: vi.fn(), show: vi.fn(), destroy: vi.fn(), bounds: vi.fn()
}))
vi.mock('electron', async () => ({
  powerMonitor: new (await import('node:events')).EventEmitter(),
  screen: { getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 800, height: 600 } }) },
  BrowserWindow: class {
    setIgnoreMouseEvents = fixture.ignore
    setContentProtection() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces = fixture.spaces
    async loadURL() {}
    setBounds = fixture.bounds
    showInactive = fixture.show
    isDestroyed() { return false }
    destroy = fixture.destroy
  }
}))
vi.mock('../src/main/pcDriver', () => ({ driverPath: () => 'fixture', driver: async () => ({
  callTool: async (name: string) => ({ structuredContent: name === 'list_windows'
    ? { windows: [{ pid: 42, window_id: 7, app_name: 'Sample', z_index: 2, bounds: { x: 0, y: 0, width: 600, height: 400 } }] }
    : { elements: [{ role: 'button', label: 'Sample button', frame: { x: 20, y: 30, width: 100, height: 40 } }] } })
}) }))

it('shows a click-through full-screen marker and destroys it immediately on Stop', async () => {
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  const owner = Object.assign(new EventEmitter(), { webContents: new EventEmitter(), isDestroyed: () => false })
  const report = vi.fn()
  const start = () => startLocalGuidance(owner as never, 'Sample', 'Sample button', () => true, report)
  try {
    expect(start()).toBe(true)
    expect(start()).toBe(false)
    await vi.waitFor(() => expect(fixture.show).toHaveBeenCalledOnce())
    expect(fixture.spaces).toHaveBeenCalledWith(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    expect(fixture.ignore).toHaveBeenCalledWith(true)
    expect(fixture.bounds).toHaveBeenCalledWith({ x: 17, y: 27, width: 106, height: 46 })
    stopLocalGuidance()
    expect(fixture.destroy).toHaveBeenCalledOnce()
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ active: false }))
  } finally {
    stopLocalGuidance()
    Object.defineProperty(process, 'platform', { value: platform })
  }
})
