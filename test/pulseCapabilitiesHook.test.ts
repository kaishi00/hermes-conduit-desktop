// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { usePulseCapabilities, type PluginStatus } from '../src/renderer/src/state/plugin'
import { renderHook, settle } from './hookHarness'

const reported = (capabilities: string[]): PluginStatus => ({
  state: 'reported', version: null, loadedVersion: null, restartNeeded: false, capabilities, managedBy: null, degraded: []
})

describe('the Pulse page capabilities across a reconnect (desktop#1805 review)', () => {
  let unmount = () => {}
  afterEach(() => unmount())

  it('drops the old plugin capabilities on disconnect and asks again on reconnect', async () => {
    const answers = [reported(['pulse_rest', 'pulse_half_hour']), reported([])]
    let asked = 0
    const ask = async () => { asked++; return answers.shift() ?? null }
    const hook = renderHook(({ connected }: { connected: boolean }) => usePulseCapabilities(connected, ask), { connected: true })
    unmount = hook.unmount
    await settle()
    expect(hook.result()).toEqual(['pulse_rest', 'pulse_half_hour'])

    hook.rerender({ connected: false })
    expect(hook.result()).toBeNull()

    // An older plugin on the reconnect: nothing of the newer one's is kept.
    hook.rerender({ connected: true })
    expect(hook.result()).toBeNull()
    await settle()
    expect(hook.result()).toEqual([])
    expect(asked).toBe(2)
  })
})
