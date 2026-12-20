// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseAccounts, parseCatalog, parsePolicy, parseStatuses, parseTools, type Snapshot } from '../src/renderer/src/state/hostedApps'
import type { HostedApps } from '../src/renderer/src/state/useHostedApps'

type PageProps = { apps: HostedApps; slug: string; onBack: () => void }
let HostedAppPage: ComponentType<PageProps>
let host: HTMLDivElement
let root: Root | null = null

beforeAll(async () => {
  Object.assign(window, {
    conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) })
  })
  const path = '../src/renderer/src/components/HostedApps.tsx'
  ;({ HostedAppPage } = (await import(/* @vite-ignore */ path)) as { HostedAppPage: ComponentType<PageProps> })
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.innerHTML = ''
})

const layer = (kind: string, body: Record<string, unknown>, revision = 'r1') => ({ kind, revision, body })

/** 160 live tools (one disabled by the member, one locked by the organization) and one deprecated. */
const syntheticTools = () =>
  parseTools({
    tools: [
      ...Array.from({ length: 160 }, (_, i) => ({
        slug: `SUPABASE_TOOL_${String(i + 1).padStart(3, '0')}`,
        name: `Supabase tool ${i + 1}`,
        description: i % 3 === 0 ? `Reads rows from table ${i + 1}` : '',
        facet: i % 5 === 0 ? 'write' : i % 11 === 0 ? 'destructive' : 'read',
        hints: []
      })),
      { slug: 'SUPABASE_LEGACY', name: 'Legacy tool', description: 'Old', deprecated: true }
    ]
  })

function fakeApps(setTools: HostedApps['setTools']): HostedApps {
  const policy = parsePolicy({
    layers: [
      layer('member', { mode: 'deny', disabled_connectors: [], tools: { supabase: ['SUPABASE_TOOL_003'] } }, 'm1'),
      layer('org', { mode: 'deny', disabled_connectors: [], tools: { supabase: ['SUPABASE_TOOL_007'] } }, 'o1')
    ]
  })
  const snapshot: Snapshot = {
    available: true,
    catalog: parseCatalog({ connectors: [{ slug: 'supabase', name: 'Supabase', description: 'Database', category: 'database' }] }),
    statuses: parseStatuses({ available: true, connectors: [{ connector: 'supabase', connected: true }] }).statuses,
    accounts: parseAccounts({ accounts: [{ connection_id: 'c1', connector: 'supabase', label: 'me@example.com', active: true }] }),
    policy,
    rulesFailed: false
  }
  const tools = syntheticTools()
  return {
    snapshot,
    loading: false,
    error: null,
    signingIn: null,
    signInPage: null,
    notes: {},
    reload: async () => {},
    tools: async () => tools,
    signIn: () => {},
    stopSignIn: () => {},
    wake: () => {},
    setEnabled: async () => {},
    setTools,
    rename: async () => {},
    remove: async () => {}
  }
}

async function mount(apps: HostedApps) {
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(HostedAppPage, { apps, slug: 'supabase', onBack: () => {} }))
  })
  // The tool list arrives from the async read in the page's effect.
  await act(async () => {
    await Promise.resolve()
  })
}

describe("an app's tool list with 150+ tools (content-visibility laziness)", () => {
  it('renders every live row lazily, keeping filters, locks and switch labels as they were', async () => {
    await mount(fakeApps(vi.fn(async () => {})))
    const rows = [...host.querySelectorAll('.app-tool-row')]
    expect(rows).toHaveLength(160)
    expect(rows.every(row => row.classList.contains('cap-row'))).toBe(true)
    // Deprecated tools stay hidden.
    expect(host.textContent).not.toContain('Legacy tool')
    expect(host.textContent).not.toContain('SUPABASE_LEGACY')
    expect(host.textContent).toContain('159 tools on')
    // Member-disabled: off, unchecked, still switchable.
    const off = host.querySelector('input[aria-label="Supabase tool 3"]') as HTMLInputElement
    expect(off.checked).toBe(false)
    expect(off.disabled).toBe(false)
    expect(off.closest('.app-tool-row')!.classList.contains('off')).toBe(true)
    // Organization-locked: off and disabled.
    const locked = host.querySelector('input[aria-label="Supabase tool 7"]') as HTMLInputElement
    expect(locked.checked).toBe(false)
    expect(locked.disabled).toBe(true)
    // An ordinary row: on and switchable.
    const plain = host.querySelector('input[aria-label="Supabase tool 5"]') as HTMLInputElement
    expect(plain.checked).toBe(true)
    expect(plain.disabled).toBe(false)
  })

  it('switches a tool the same way, writing the full sorted disabled list', async () => {
    let finish: () => void = () => {}
    const setTools = vi.fn(() => new Promise<void>(resolve => (finish = resolve)))
    await mount(fakeApps(setTools))
    const input = host.querySelector('input[aria-label="Supabase tool 5"]') as HTMLInputElement
    await act(async () => {
      input.click()
    })
    expect(setTools).toHaveBeenCalledWith('supabase', ['SUPABASE_TOOL_003', 'SUPABASE_TOOL_005'])
    // While the write is on its way: the switch reads off, the rows stay locked while writing, the count follows.
    const pending = host.querySelector('input[aria-label="Supabase tool 5"]') as HTMLInputElement
    expect(pending.checked).toBe(false)
    expect(pending.disabled).toBe(true)
    expect(host.textContent).toContain('158 tools on')
    await act(async () => {
      finish()
      await Promise.resolve()
    })
    // Settled: the page falls back to Hermes' answer (the fake keeps the tool on) and the switches unlock.
    expect((host.querySelector('input[aria-label="Supabase tool 5"]') as HTMLInputElement).checked).toBe(true)
    expect((host.querySelector('input[aria-label="Supabase tool 5"]') as HTMLInputElement).disabled).toBe(false)
  })

  it('gives the tool rows the lazy CSS rule, and described rows their taller intrinsic content height', () => {
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8')
    const rule = /\.app-tool-row\s*\{([^}]*)\}/
    const body = css.match(rule)?.[1] ?? ''
    expect(body).toMatch(/content-visibility:\s*auto/)
    expect(body).toMatch(/contain-intrinsic-size:\s*auto\s+18px/)
    const described = /\.app-tool-row:has\(\.meta\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(described).toMatch(/contain-intrinsic-size:\s*auto\s+34px/)
  })

  it('keeps a tool row description on one line, so the 34px estimate holds for a long one too', () => {
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8')
    // `.pset .meta` (0,2,0) lets a description wrap; this rule must win over it.
    const clamp = /\.app-tool-row \.cap-row-text > \.meta\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(clamp).toMatch(/white-space:\s*nowrap/)
    expect(clamp).toMatch(/overflow:\s*hidden/)
    expect(clamp).toMatch(/text-overflow:\s*ellipsis/)
    expect(css.indexOf('.app-tool-row .cap-row-text > .meta')).toBeGreaterThan(css.indexOf('.pset .meta {'))
  })

  it('puts the description in the .meta element the taller-size rule names, and not on a one-line row', async () => {
    await mount(fakeApps(vi.fn(async () => {})))
    const rows = [...host.querySelectorAll('.app-tool-row')]
    const described = rows.filter(row => row.querySelector('.cap-row-text > .meta'))
    // 160 tools, every third carries a description.
    expect(described).toHaveLength(54)
    const description = described[0].querySelector('.meta')!
    expect(description.textContent).toContain('Reads rows from table')
    // The one line keeps the full description reachable on hover.
    expect(description.getAttribute('title')).toBe(description.textContent)
    expect(rows.filter(row => !row.querySelector('.meta'))).toHaveLength(160 - 54)
  })

  it('leaves window listeners real: a listener added during this file still hears a window event', async () => {
    await mount(fakeApps(vi.fn(async () => {})))
    // The file must not stub window.addEventListener out for its whole run: a listener added now has to fire.
    const heard: string[] = []
    const onFocus = () => heard.push('focus')
    window.addEventListener('focus', onFocus)
    window.dispatchEvent(new Event('focus'))
    window.removeEventListener('focus', onFocus)
    expect(heard).toEqual(['focus'])
  })
})