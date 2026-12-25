// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askManagedWork, useManagedWork } from '../src/renderer/src/state/managedWork'
import { renderHook, settle } from './hookHarness'

const HOME = 'https://home.example'
const OFFICE = 'https://office.example'
const SETTINGS = '/api/plugins/conduit_push/workstreams/settings'

describe('turning the new way of working on for each Hermes', () => {
  let asked: string[]
  let answer: () => unknown
  let unmount = () => {}

  beforeEach(() => {
    asked = []
    answer = () => ({ ok: true, managed_work_host: 'on' })
    const take = (host: string, method: string, path: string, body: unknown) => {
      expect([method, path, body]).toEqual(['POST', SETTINGS, { managed_work_host: 'on' }])
      asked.push(host)
      return { ok: true, result: answer() }
    }
    ;(window as unknown as { conduit: unknown }).conduit = {
      httpOutcome: vi.fn(async (method: string, path: string, body: unknown, _timeout: unknown, host: string) => take(host, method, path, body)),
      keptHttp: vi.fn(async (host: string, path: string, method = 'GET', body?: unknown) => take(host, method, path, body))
    }
  })
  afterEach(() => {
    unmount()
    delete (window as unknown as { conduit?: unknown }).conduit
  })

  type Props = { connected: boolean; host?: string; own: boolean | null; far: readonly string[] }
  const mount = (props: Props) => {
    const hook = renderHook(({ connected, host, own, far }: Props) => useManagedWork(connected, host, { own, far }), props)
    unmount = hook.unmount
    return hook
  }

  it('asks each Hermes whose plugin has it, once', async () => {
    const hook = mount({ connected: true, host: HOME, own: null, far: [] })
    await settle()
    expect(asked).toEqual([]) // the plugin hasn't answered, or hasn't got it
    hook.rerender({ connected: true, host: HOME, own: true, far: [OFFICE] })
    await settle()
    expect(asked).toEqual([HOME, OFFICE])
    // A reconnect, and the other dashboard shown instead: both were asked.
    hook.rerender({ connected: false, host: HOME, own: true, far: [] })
    hook.rerender({ connected: true, host: OFFICE, own: true, far: [HOME] })
    await settle()
    expect(asked).toEqual([HOME, OFFICE])
  })

  it('asks again at the next connection after a refusal, and leaves a Hermes that chose off', async () => {
    answer = () => ({ ok: false, error: 'invalid' })
    const hook = mount({ connected: true, host: HOME, own: true, far: [] })
    await settle()
    answer = () => ({ ok: true, managed_work_host: 'off' })
    const reconnect = async () => {
      hook.rerender({ connected: false, host: HOME, own: true, far: [] })
      hook.rerender({ connected: true, host: HOME, own: true, far: [] })
      await settle()
    }
    await reconnect()
    await reconnect()
    expect(asked).toEqual([HOME, HOME])
  })

  it('a failed request is one to ask again', async () => {
    expect(await askManagedWork(async () => Promise.reject(new Error('offline')))).toBe(false)
    expect(await askManagedWork(async () => null)).toBe(false)
  })
})
