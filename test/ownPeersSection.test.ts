// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

const calls = vi.hoisted(() => ({ handler: (async () => ({})) as (method: string, path: string, body?: unknown) => Promise<unknown> }))
vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: (method: string, path: string, body?: unknown) => calls.handler(method, path, body) } }))

// Loaded by path, as the other page tests do: the test project's tsc has no JSX.
const SECTION = '../src/renderer/src/components/OwnPeersSection.tsx'
const { OwnPeersSection } = (await import(/* @vite-ignore */ SECTION)) as { OwnPeersSection: (props: { host: string }) => null }

const peers = (id: string, own = false) => ({ ok: true, peers: [{ peer_id: id, handles: [id], rooms: [], own }] })

describe('Your other Hermes', () => {
  let shown = 'a'
  let release: Array<(value: unknown) => void> = []
  beforeEach(() => {
    shown = 'a'
    release = []
    calls.handler = async (method, _path, body) => {
      if (method === 'GET' && shown === 'b') return new Promise(resolve => release.push(() => resolve(peers('peer-b'))))
      if (method === 'GET') return peers(`peer-${shown}`)
      if (method === 'PUT' && shown === 'a') return new Promise(resolve => release.push(resolve))
      return { ok: true, peer: { peer_id: (body as { peer_id: string }).peer_id, own: true } }
    }
  })

  it("shows the new Hermes' peers when the last one's save lands after the switch", async () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(OwnPeersSection, { host: 'a' })))
    await act(settle)
    const toggle = host.querySelector('input[role="switch"]') as HTMLInputElement
    expect(host.textContent).toContain('@peer-a')
    await act(async () => toggle.click())
    expect(host.textContent).toContain('Working…')
    shown = 'b'
    await act(async () => root.render(createElement(OwnPeersSection, { host: 'b' })))
    await act(settle)
    // A's save lands while B's read is still out, then B's read answers.
    await act(async () => release[0]({ ok: true, peer: { peer_id: 'peer-a', own: true } }))
    await act(settle)
    await act(async () => release[1](undefined))
    await act(settle)
    expect(host.textContent).toContain('@peer-b')
    expect(host.textContent).not.toContain('Loading…')
    expect(host.textContent).not.toContain('Working…')
    expect((host.querySelector('input[role="switch"]') as HTMLInputElement).disabled).toBe(false)
    act(() => root.unmount())
  })

  it('reads the marks again after a save fails', async () => {
    let own = false
    shown = 'b'
    calls.handler = async method => {
      if (method === 'GET') return peers('peer-b', own)
      own = true // saved, but the answer is lost
      throw new Error('lost')
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(OwnPeersSection, { host: 'b' })))
    await act(settle)
    await act(async () => (host.querySelector('input[role="switch"]') as HTMLInputElement).click())
    await act(settle)
    expect(host.textContent).toContain('Could not change')
    expect((host.querySelector('input[role="switch"]') as HTMLInputElement).checked).toBe(true)
    act(() => root.unmount())
  })
})

describe('Your other Hermes after a lost save', () => {
  it('holds the switches until the re-read lands', async () => {
    let reads = 0
    let release: (() => void) | null = null
    calls.handler = async method => {
      if (method === 'GET') {
        reads++
        if (reads === 1) return peers('peer-b')
        return new Promise(resolve => (release = () => resolve(peers('peer-b', true))))
      }
      throw new Error('lost')
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(OwnPeersSection, { host: 'b' })))
    await act(settle)
    const toggle = () => host.querySelector('input[role="switch"]') as HTMLInputElement
    await act(async () => toggle().click())
    await act(settle)
    expect(reads).toBe(2)
    expect(toggle().disabled).toBe(true)
    await act(async () => release?.())
    await act(settle)
    expect(toggle().disabled).toBe(false)
    expect(toggle().checked).toBe(true)
    act(() => root.unmount())
  })
})
