// @vitest-environment happy-dom
import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { RINGS_CAPABILITY, RINGS_PATH, useRings } from '../src/renderer/src/state/rings'

let held: ((value: unknown) => void)[] = []

beforeEach(() => {
  held = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: (_method: string, path: string) =>
      path.startsWith(RINGS_PATH)
        ? new Promise(resolve => held.push(resolve))
        : Promise.resolve({ ok: true, result: { version: '1', capabilities: [RINGS_CAPABILITY] } })
  }
})

describe('rings across a dropped connection (desktop#216)', () => {
  it("drops a poll's answer that lands after the reset", async () => {
    const hook = renderHook(({ connected }: { connected: boolean }) => useRings(connected, []), { connected: true })
    await settle()
    expect(held).toHaveLength(1)
    hook.rerender({ connected: false })
    held[0]!({ ok: true, result: { now: 100, rings: [{ id: 'r1', at: 95, state: 'ringing', name: 'Nahida' }] } })
    await settle()
    expect(hook.result().ringing).toEqual([])

    // Back on: the ring is still ringing on the host, so it rings now, read afresh.
    hook.rerender({ connected: true })
    await settle()
    held[1]!({ ok: true, result: { now: 101, rings: [{ id: 'r1', at: 95, state: 'ringing', name: 'Nahida' }] } })
    await settle()
    expect(hook.result().ringing.map(r => r.id)).toEqual(['r1'])
    hook.unmount()
  })
})

describe('a test ring handled here across a dropped connection (desktop issue 2057)', () => {
  it('is not delivered again, while an ordinary ring still rings again', async () => {
    const hook = renderHook(({ connected }: { connected: boolean }) => useRings(connected, []), { connected: true })
    await settle()
    const rings = [
      // A Settings Try a test call ring: the host never hears of its settlement and goes on ringing it for its TTL.
      { id: 't1', at: 98, state: 'ringing', name: 'Hermes', session_ids: ['conduit-test-call'] },
      { id: 'r1', at: 98, state: 'ringing', name: 'Nahida' }
    ]
    held[0]!({ ok: true, result: { now: 100, rings } })
    await settle()
    expect(hook.result().ringing.map(r => r.id)).toEqual(['t1', 'r1'])
    act(() => hook.result().dismiss('t1'))
    expect(hook.result().ringing.map(r => r.id)).toEqual(['r1'])

    hook.rerender({ connected: false })
    hook.rerender({ connected: true })
    await settle()
    held[1]!({ ok: true, result: { now: 101, rings } })
    await settle()
    // The dismissed test ring stays gone (no second confirmation); the ordinary ring still rings, as on a fresh launch.
    expect(hook.result().ringing.map(r => r.id)).toEqual(['r1'])
    hook.unmount()
  })
})
