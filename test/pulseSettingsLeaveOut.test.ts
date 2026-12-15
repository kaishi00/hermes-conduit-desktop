// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { leaveOutWaits, settingsAskCapabilities, settingsCapabilities } from '../src/renderer/src/state/pulseSettings'
import { usePulseCapabilities, type PluginStatus } from '../src/renderer/src/state/plugin'
import { renderHook, settle } from './hookHarness'

// Pulse settings shown from the Pulse page (desktop issue 1845): one capabilities
// watcher per connection, and a line saying why Leave out waits.

const reported = (capabilities: string[]): PluginStatus => ({
  state: 'reported',
  version: null,
  loadedVersion: null,
  restartNeeded: false,
  capabilities,
  managedBy: null,
  degraded: []
})

describe('the capabilities a settings mount acts on', () => {
  it('asks the host itself only when the page showing it handed none down', () => {
    // A Pulse page showing its settings holds the answer already: no second watcher (desktop issue 1845).
    expect(settingsAskCapabilities(['pulse_rest'], true)).toBe(false)
    expect(settingsAskCapabilities(null, true)).toBe(false)
    // Its own mount (App.tsx's Settings), or one whose connection hasn't come up.
    expect(settingsAskCapabilities(undefined, true)).toBe(true)
    expect(settingsAskCapabilities(undefined, false)).toBe(false)
    expect(settingsAskCapabilities(undefined, undefined)).toBe(false)
    // A page's answer wins over anything the mount asked, an empty list included.
    expect(settingsCapabilities(['pulse_rest'], null)).toEqual(['pulse_rest'])
    expect(settingsCapabilities(null, ['pulse_rest'])).toBeNull()
    expect(settingsCapabilities(undefined, ['pulse_rest'])).toEqual(['pulse_rest'])
    expect(settingsCapabilities(undefined, null)).toBeNull()
  })

  it('leaves one ask per connection for a page and the settings it shows', async () => {
    let asked = 0
    const ask = async () => {
      asked++
      return reported(['pulse_rest'])
    }
    const page = renderHook(({ connected }: { connected: boolean }) => usePulseCapabilities(connected, ask), { connected: true })
    await settle()
    expect(page.result()).toEqual(['pulse_rest'])
    expect(asked).toBe(1)
    // The settings drawn inside that page: handed the page's answer, so their own watcher stays closed.
    const handed = page.result()
    const settings = renderHook(
      ({ handed, connected }: { handed: readonly string[] | null | undefined; connected: boolean }) =>
        usePulseCapabilities(settingsAskCapabilities(handed, connected), ask),
      { handed, connected: true }
    )
    await settle()
    expect(settings.result()).toBeNull()
    expect(settingsCapabilities(handed, settings.result())).toEqual(['pulse_rest'])
    expect(asked).toBe(1)
    // Opened on its own, the same settings ask for themselves.
    settings.rerender({ handed: undefined, connected: true })
    await settle()
    expect(asked).toBe(2)
    expect(settingsCapabilities(undefined, settings.result())).toEqual(['pulse_rest'])
    settings.unmount()
    page.unmount()
  })

  it('waits for the answer only while the connection is up and none has come', () => {
    expect(leaveOutWaits(true, null)).toBe(true)
    expect(leaveOutWaits(true, [])).toBe(false)
    expect(leaveOutWaits(true, ['pulse_rest'])).toBe(false)
    // Nothing is on its way on a connection that is down, so nothing waits.
    expect(leaveOutWaits(false, null)).toBe(false)
    expect(leaveOutWaits(undefined, null)).toBe(false)
  })
})

let host: HTMLElement
let root: Root
let picked: Array<{ name: string; leftOut: boolean; capabilities: readonly string[] }> = []

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  picked = []
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const components = '../src/renderer/src/components/'
const load = async (file: string, name: string) =>
  ((await import(/* @vite-ignore */ `${components}${file}.tsx`)) as Record<string, unknown>)[name]!

const choices = [
  { name: 'default', leftOut: false },
  { name: 'work', leftOut: true }
]

const draw = async (props: Record<string, unknown>) => {
  const PulseLeaveOut = await load('PulseSettings', 'PulseLeaveOut')
  act(() =>
    root.render(
      createElement(PulseLeaveOut as never, {
        choices,
        saving: false,
        nameOf: (name: string) => name,
        onChange: (name: string, leftOut: boolean, capabilities: readonly string[]) => picked.push({ name, leftOut, capabilities }),
        ...props
      } as never)
    )
  )
  await settle()
}

const line = () => host.querySelector('.pset-leave-out [role="status"]')?.textContent ?? null
const boxes = () => [...host.querySelectorAll<HTMLInputElement>('.pset-leave-out input[type="checkbox"]')]

describe('Leave out while the plugin has not answered yet', () => {
  it('says why the boxes are held instead of leaving them dead', async () => {
    await draw({ connected: true, capabilities: null })
    expect(host.querySelector('.pset-leave-out')?.getAttribute('aria-label')).toBe('Leave out')
    expect(boxes()).toHaveLength(2)
    expect(boxes().every(box => box.disabled)).toBe(true)
    expect(line()).toBe('Waiting for the plugin to say which profiles it can leave out…')
  })

  it('holds them without a line when the connection is down, as before', async () => {
    await draw({ connected: false, capabilities: null })
    expect(boxes().every(box => box.disabled)).toBe(true)
    expect(line()).toBeNull()
  })

  it('drops the line and readies the boxes on the answer the page handed down', async () => {
    await draw({ connected: true, capabilities: [] })
    expect(boxes().every(box => !box.disabled)).toBe(true)
    expect(line()).toBeNull()
    expect(boxes()[0]!.checked).toBe(false)
    expect(boxes()[1]!.checked).toBe(true)
  })

  it('sends a pick with the capabilities it was shown', async () => {
    await draw({ connected: true, capabilities: ['pulse_profile_exclusion_toggle'] })
    act(() => boxes()[0]!.click())
    expect(picked).toEqual([{ name: 'default', leftOut: true, capabilities: ['pulse_profile_exclusion_toggle'] }])
  })
})
