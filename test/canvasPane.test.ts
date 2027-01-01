// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway } from '../src/renderer/src/gateway'
import { $activeCanvasDoc, $activeCanvasId, $canvasOpen, resetCanvasState, type CanvasDoc } from '../src/renderer/src/state/conduitCanvas'

type PaneProps = { profile?: string; onClose?: () => void }
let CanvasPane: ComponentType<PaneProps>

beforeAll(async () => {
  // Loaded by a variable path like the other renderer tests, so the node tsconfig never resolves the .tsx.
  const path = '../src/renderer/src/components/CanvasPane.tsx'
  ;({ CanvasPane } = (await import(/* @vite-ignore */ path)) as { CanvasPane: ComponentType<PaneProps> })
})

const doc: CanvasDoc = {
  id: 'c1',
  title: 'Net',
  rev: 3,
  layout: 'LR',
  theme: 'technical',
  world: { width: 1600, height: 1000 },
  session_id: 's1',
  auto_enrich: false,
  nodes: [{ id: 'gw', label: 'Edge' }],
  edges: [],
  groups: [],
  snapshots: [],
  can_undo: true,
  can_redo: false,
  created_at: 1,
  updated_at: 2
}

let host: HTMLDivElement
let root: Root | null = null

beforeEach(() => {
  vi.restoreAllMocks()
  resetCanvasState()
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
  resetCanvasState()
  vi.useRealTimers()
})

const draw = async () => {
  root = createRoot(host)
  await act(async () => root!.render(createElement(CanvasPane)))
}

describe('CanvasPane failures', () => {
  it('catches a failed canvas poll, alerts once, and aborts the request when the pane closes', async () => {
    $activeCanvasId.set('c1')
    $activeCanvasDoc.set(doc)
    $canvasOpen.set(true)
    const spy = vi.spyOn(gateway, 'http').mockRejectedValue(new Error('gateway down'))
    vi.useFakeTimers()
    await draw()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Canvas sync failed: gateway down')
    // The next failing tick keeps the one alert instead of stacking another.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(spy).toHaveBeenCalledTimes(2)
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1)
    const signal = spy.mock.calls[0]?.[4] as AbortSignal
    expect(signal.aborted).toBe(false)
    act(() => root?.unmount())
    root = null
    expect(signal.aborted).toBe(true)
  })

  it('keeps one poll in flight and shows an alert when a user action is refused', async () => {
    $activeCanvasId.set('c1')
    $activeCanvasDoc.set(doc)
    $canvasOpen.set(true)
    let release: (() => void) | null = null
    const spy = vi.spyOn(gateway, 'http').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          release = () => reject(new Error('HTTP 409'))
        })
    )
    vi.useFakeTimers()
    await draw()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3600)
    })
    // The unresolved first poll is still running, so no second one starts.
    expect(spy).toHaveBeenCalledTimes(1)
    await act(async () => {
      release?.()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Canvas sync failed: HTTP 409')
  })

  it('shows an alert when a snapshot request fails instead of rejecting unhandled', async () => {
    $activeCanvasId.set('c1')
    $activeCanvasDoc.set(doc)
    $canvasOpen.set(true)
    vi.spyOn(gateway, 'http').mockRejectedValue(new Error('HTTP 409'))
    await draw()
    const snapshot = [...host.querySelectorAll('button')].find(button => button.textContent === 'Snapshot')!
    await act(async () => {
      snapshot.click()
      await new Promise(done => setTimeout(done, 0))
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Snapshot failed: HTTP 409')
  })
})
