// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { shown } = vi.hoisted(() => ({ shown: vi.fn() }))

vi.mock('../src/renderer/src/gateway', () => ({
  GatewayError: class GatewayError extends Error {
    code?: number
    constructor(message: string, code?: number) {
      super(message)
      this.code = code
    }
  },
  shownHostHttp: shown
}))

/**
 * The manager's chain reaches `sdk.tsx`, which the node tsconfig cannot type (TS6142, as the imports test does
 * elsewhere here), so the module is loaded through a variable: the runtime still runs the real manager.
 */
interface Manager {
  $plugins: { set(value: unknown[]): void; get(): unknown[] }
  $pluginsServed: { set(value: boolean | null): void; get(): boolean | null }
  refreshPlugins(host: string): Promise<void>
  unloadAllPlugins(): void
  keptUnlessFailed<T>(load: () => Promise<T>): () => Promise<T>
}
let manager: Manager

beforeAll(async () => {
  const path = '../src/renderer/src/plugins/manager'
  manager = (await import(/* @vite-ignore */ path)) as Manager
})

const hostHttp = (answer: (path: string) => Promise<unknown>) => shown.mockImplementation(() => answer)

beforeEach(() => {
  manager.unloadAllPlugins()
  manager.$plugins.set([])
  manager.$pluginsServed.set(null)
  shown.mockReset()
})

describe('reading a dashboard’s plugin list', () => {
  it('starts from “not read yet” when the dashboard changes, even when the old one had no records', async () => {
    // Another dashboard answered “none”: no records, but an answer all the same.
    hostHttp(async () => ({ plugins: [] }))
    await manager.refreshPlugins('https://one.test')
    expect(manager.$pluginsServed.get()).toBe(true)
    expect(manager.$plugins.get()).toEqual([])

    // The next dashboard’s read fails before anything is known about it: its answer must not read as the last one’s.
    hostHttp(async () => {
      throw new Error('The request timed out')
    })
    await manager.refreshPlugins('https://two.test')
    expect(manager.$pluginsServed.get()).toBeNull()
  })

  it('keeps the last answer for the same dashboard across a refresh', async () => {
    hostHttp(async () => ({ plugins: [] }))
    await manager.refreshPlugins('https://one.test')
    expect(manager.$pluginsServed.get()).toBe(true)
    await manager.refreshPlugins('https://one.test')
    expect(manager.$pluginsServed.get()).toBe(true)
  })

  it('starts a fresh read after an unload while the previous read was still out', async () => {
    // A docked chat pane re-keyed to another chat runs unload then refresh on the same dashboard.
    let answerFirst: (value: unknown) => void = () => {}
    hostHttp(async () => new Promise(resolve => { answerFirst = resolve }))
    const first = manager.refreshPlugins('https://one.test')

    manager.unloadAllPlugins()
    hostHttp(async () => ({ plugins: [{ name: 'genui' }] }))
    const second = manager.refreshPlugins('https://one.test')

    // The superseded read landing late must not clear or answer the new one.
    answerFirst({ plugins: [] })
    await Promise.all([first, second])
    expect(manager.$pluginsServed.get()).toBe(true)
    expect((manager.$plugins.get() as { folder: string }[]).map(each => each.folder)).toEqual(['genui'])
  })
})

describe('loading Hermes Desktop’s controls', () => {
  it('keeps a load that worked, and tries again after one that failed', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('controls')
    const get = manager.keptUnlessFailed(load)
    await expect(get()).rejects.toThrow('offline')
    await expect(get()).resolves.toBe('controls')
    await expect(get()).resolves.toBe('controls')
    expect(load).toHaveBeenCalledTimes(2)
  })
})
