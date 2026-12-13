import { describe, expect, it } from 'vitest'
import { isFallbackStatus, readFallbackRoute } from '../src/renderer/src/state/fallbackRoute'

const rpcAnswering = (answers: Record<string, unknown>) => {
  const calls: string[] = []
  const rpc = async <T,>(method: string): Promise<T> => {
    calls.push(method)
    if (!(method in answers)) throw new Error(`unknown method ${method}`)
    return answers[method] as T
  }
  return { rpc, calls }
}

describe('fallback route (hermes-conduit 4432)', () => {
  it('reads only a fallback status, never other kinds', () => {
    expect(isFallbackStatus({ kind: 'fallback', text: 'Switching to glm-5' })).toBe(true)
    expect(isFallbackStatus({ kind: 'lifecycle', text: 'fallback' })).toBe(false)
    expect(isFallbackStatus({ kind: 'compacting' })).toBe(false)
    expect(isFallbackStatus(undefined)).toBe(false)
  })

  it('takes the model and provider from the session info', async () => {
    const { rpc, calls } = rpcAnswering({ 'session.info': { model: 'glm-5', provider: 'zai' } })
    expect(await readFallbackRoute(rpc, 's1')).toEqual({ model: 'glm-5', provider: 'zai' })
    expect(calls).toEqual(['session.info'])
  })

  it("falls back to the usage's model on a gateway without session.info", async () => {
    const { rpc, calls } = rpcAnswering({ 'session.usage': { usage: { model: 'glm-5' } } })
    expect(await readFallbackRoute(rpc, 's1')).toEqual({ model: 'glm-5' })
    expect(calls).toEqual(['session.info', 'session.usage'])
  })

  it('says nothing when Hermes names no route', async () => {
    const { rpc } = rpcAnswering({ 'session.info': {}, 'session.usage': {} })
    expect(await readFallbackRoute(rpc, 's1')).toBeNull()
    expect(await readFallbackRoute(rpc, '')).toBeNull()
  })
})
