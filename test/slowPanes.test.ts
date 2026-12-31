// @vitest-environment happy-dom
/**
 * Settings > Usage and Skills & tools > Plugins both wait on a dashboard route that
 * takes ten seconds or more on a host with a large library (desktop#444): the usage
 * route alone measured 14.7 s, the plugins hub 11.9 s. The pane must not wait for
 * them one after another, and it must say it is still working rather than sit on a
 * bare "Loading…": the loading block (PageLoading) says Loading from Hermes…, then that it's
 * taking longer than usual.
 */
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { keptAnswersHost, setKeptAnswersHost } from '../src/renderer/src/state/keptAnswers'
import { memoryLargeStore, setLargeStore, type LargeStore } from '../src/renderer/src/state/keptLarge'
import { settle } from './hookHarness'

type Asked = { method: string; path: string }
const asked: Asked[] = []
const pending = new Map<string, (value: unknown) => void>()
const failing = new Map<string, (error: unknown) => void>()

/** A read that answers only when the test says so, like a route that takes its time. */
function held(key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    pending.set(key, resolve)
    failing.set(key, reject)
  })
}

const http = vi.fn((_method: string, path: string) => {
  asked.push({ method: 'GET', path })
  return held(path)
})
const rpc = vi.fn((method: string, _params?: unknown) => {
  asked.push({ method: 'RPC', path: `rpc:${method}` })
  return held(`rpc:${method}`)
})

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: (...args: unknown[]) => http(args[0] as string, args[1] as string),
    rpc: (...args: unknown[]) => rpc(args[0] as string, args[1] as unknown)
  },
  GatewayError: class extends Error {}
}))

const text = (host: HTMLElement) => host.textContent ?? ''

// Paths the node typecheck doesn't follow: these components are the renderer's, checked by tsconfig.web.json.
const USAGE_PANE = '../src/renderer/src/components/UsagePage.tsx'
const PLUGINS_TAB = '../src/renderer/src/components/PluginsTab.tsx'

async function mount(file: string, name: string, props: Record<string, unknown>) {
  const loaded = (await import(/* @vite-ignore */ file)) as Record<string, ComponentType<never>>
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(loaded[name]!, props as never)))
  return { host, unmount: () => act(() => root.unmount()) }
}

let hostCount = 0

beforeEach(() => {
  setLanguage('en')
  // A host of its own per test: the kept answers' memory outlives localStorage.clear().
  setKeptAnswersHost(`http://host.test/${++hostCount}`)
  asked.length = 0
  pending.clear()
  failing.clear()
  http.mockClear()
  rpc.mockClear()
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('Settings > Usage', () => {
  it('compares a fresh exact-profile and period total, clearing the transient target on period switch', async () => {
    const view=await mount(USAGE_PANE,'UsagePage',{bots:[{name:'default',title:'Hermes'}],profile:'default',onBack:()=>{}})
    await settle()
    const setGoal=async(value:string)=>act(async()=>{
      const input=view.host.querySelector<HTMLInputElement>('input[aria-label="Input and output token target"]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value)
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    try {
      await setGoal('100')
      expect(text(view.host)).toContain('Refresh for recorded session totals.')
      await act(async()=>{pending.get('/api/analytics/usage?days=30')!({period_days:30,totals:{total_input:75,total_output:50}})})
      expect(text(view.host)).toContain('Target reached: 125 of 100 tokens.')
      const seven=[...view.host.querySelectorAll<HTMLButtonElement>('button[role=radio]')].find(b=>b.textContent==='7 days')!
      await act(async()=>seven.click())
      expect(text(view.host)).not.toContain('Target reached')
      expect(view.host.querySelector<HTMLInputElement>('input[aria-label="Input and output token target"]')!.value).toBe('')
      await setGoal('200')
      await act(async()=>{pending.get('/api/analytics/usage?days=7')!({period_days:30,totals:{total_input:1000,total_output:0}})})
      expect(text(view.host)).not.toContain('Target reached')
      expect(text(view.host)).toContain('Refresh for recorded session totals.')
      await act(async()=>Array.from(view.host.querySelectorAll('button')).find(b=>b.textContent==='Refresh')!.click())
      await act(async()=>{pending.get('/api/analytics/usage?days=7')!({period_days:7,totals:{total_input:25,total_output:25}})})
      expect(text(view.host)).toContain('150 tokens below target')
      await act(async()=>Array.from(view.host.querySelectorAll('button')).find(b=>b.textContent==='Refresh')!.click())
      expect(text(view.host)).not.toContain('150 tokens below target')
      await act(async()=>{failing.get('/api/analytics/usage?days=7')!({code:403})})
      expect(text(view.host)).toContain('Refresh for recorded session totals.')
    } finally {view.unmount()}
  })

  it('asks the totals, the models and the quotas together, so the pane waits for the slowest, not their sum', async () => {
    // Fake timers only after the mount: the reads go out on the effect, which needs no time.
    const view = await mount(USAGE_PANE, 'UsagePage', { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} })
    await settle()
    try {
      expect(asked.map(a => a.path).sort()).toEqual([
        '/api/analytics/models?days=30',
        '/api/analytics/usage?days=30',
        'rpc:model.options'
      ])
    } finally {
      view.unmount()
    }
  })

  it('draws the totals without waiting for the quota read', async () => {
    const view = await mount(USAGE_PANE, 'UsagePage', { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} })
    await settle()
    try {
      await act(async () => {
        pending.get('/api/analytics/usage?days=30')!({ totals: { total_input: 1000, total_output: 500 } })
        pending.get('/api/analytics/models?days=30')!({ models: [] })
        // rpc:model.options stays in flight: its own section never holds the totals.
      })
      await settle()
      expect(text(view.host)).toContain('Totals')
      expect(text(view.host)).not.toContain('Loading…')
    } finally {
      view.unmount()
    }
  })

  it('draws a quick return from the answer it kept, without asking the slow route again', async () => {
    const props = { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} }
    const first = await mount(USAGE_PANE, 'UsagePage', props)
    await settle()
    await act(async () => {
      pending.get('/api/analytics/usage?days=30')!({ totals: { total_input: 1000, total_output: 500 } })
      pending.get('/api/analytics/models?days=30')!({ models: [] })
      pending.get('rpc:model.options')!({ options: [] })
    })
    await settle()
    expect(text(first.host)).toContain('Totals')
    first.unmount()

    // Back into the pane a moment later: the kept answer draws and nothing is asked.
    asked.length = 0
    pending.clear()
    const again = await mount(USAGE_PANE, 'UsagePage', props)
    await settle()
    try {
      expect(text(again.host)).toContain('Totals')
      expect(asked).toEqual([])
    } finally {
      again.unmount()
    }
  })

  it('asks again on a quick return when the quota read failed, so no older quota is drawn as current (desktop#477)', async () => {
    const props = { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} }
    const first = await mount(USAGE_PANE, 'UsagePage', props)
    await settle()
    await act(async () => {
      pending.get('/api/analytics/usage?days=30')!({ totals: { total_input: 1000, total_output: 500 } })
      pending.get('/api/analytics/models?days=30')!({ models: [] })
      pending.get('rpc:model.options')!(Promise.reject(new Error('rate limited')))
    })
    await settle()
    first.unmount()

    asked.length = 0
    pending.clear()
    const again = await mount(USAGE_PANE, 'UsagePage', props)
    await settle()
    try {
      // The totals it kept draw at once, and the reads go out again.
      expect(text(again.host)).toContain('Totals')
      expect(asked.map(a => a.path)).toContain('rpc:model.options')
    } finally {
      again.unmount()
    }
  })

  it('drops a read for the period left when the period come back to draws its kept answer', async () => {
    const view = await mount(USAGE_PANE, 'UsagePage', { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} })
    await settle()
    try {
      await act(async () => {
        pending.get('/api/analytics/usage?days=30')!({ totals: { total_input: 1000, total_output: 500 } })
        pending.get('/api/analytics/models?days=30')!({ models: [] })
        pending.get('rpc:model.options')!({ options: [] })
      })
      await settle()
      const radios = () => [...view.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      const thirty = radios().findIndex(radio => radio.getAttribute('aria-checked') === 'true')
      const other = radios().findIndex((_, index) => index !== thirty)
      // Away to another period, whose read stays out, and back inside the window.
      act(() => radios()[other]!.click())
      await settle()
      act(() => radios()[thirty]!.click())
      await settle()
      const shown = text(view.host)
      const late = [...pending.keys()].find(key => key.startsWith('/api/analytics/usage?days=') && !key.endsWith('=30'))!
      await act(async () => {
        pending.get(late)!({ totals: { total_input: 987_654_321, total_output: 1 } })
      })
      await settle()
      expect(text(view.host)).toBe(shown)
      const refresh = [...view.host.querySelectorAll('button')].find(button => button.textContent?.includes('Refresh'))!
      expect(refresh.disabled).toBe(false)
    } finally {
      view.unmount()
    }
  })

  it('draws the totals while the per-model route is still out', async () => {
    const view = await mount(USAGE_PANE, 'UsagePage', { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} })
    await settle()
    try {
      await act(async () => {
        pending.get('/api/analytics/usage?days=30')!({ totals: { total_input: 1000, total_output: 500 } })
        // /api/analytics/models stays in flight: the totals never wait on it.
      })
      await settle()
      expect(text(view.host)).toContain('Totals')
      expect(text(view.host)).not.toContain('Loading…')
    } finally {
      view.unmount()
    }
  })

  it('says it is still working past ten seconds, then draws the answer that lands', async () => {
    vi.useFakeTimers()
    const view = await mount(USAGE_PANE, 'UsagePage', { bots: [{ name: 'default', title: 'Hermes' }], profile: 'default', onBack: () => {} })
    await settle()
    // A quick read never flashes the loading block; past half a second it says what it waits on.
    expect(text(view.host)).not.toContain('Loading from Hermes…')
    act(() => void vi.advanceTimersByTime(500))
    await settle()
    expect(text(view.host)).toContain('Loading from Hermes…')

    act(() => void vi.advanceTimersByTime(10_000))
    await settle()
    expect(text(view.host)).toContain('This is taking longer than usual.')

    await act(async () => {
      pending.get('/api/analytics/usage?days=30')!({ totals: { total_input: 1000, total_output: 500 } })
      pending.get('/api/analytics/models?days=30')!({ models: [] })
      pending.get('rpc:model.options')!({ options: [] })
    })
    await settle()
    expect(text(view.host)).not.toContain('This is taking longer than usual.')
    expect(text(view.host)).toContain('Totals')
    view.unmount()
  })
})

describe('Skills & tools > Plugins', () => {
  it('says it is still working when the plugins hub takes longer than usual', async () => {
    vi.useFakeTimers()
    const view = await mount(PLUGINS_TAB, 'PluginsTab', { profile: 'default', query: '', host: undefined })
    await settle()
    act(() => void vi.advanceTimersByTime(500))
    await settle()
    expect(text(view.host)).toContain('Loading from Hermes…')
    expect(view.host.querySelector('.page-loading canvas.orb[data-state="searching"]')).not.toBeNull()

    act(() => void vi.advanceTimersByTime(10_000))
    await settle()
    expect(text(view.host)).toContain('This is taking longer than usual.')
    view.unmount()
  })
})

describe('Skills & tools > Plugins, one answer at a time', () => {
  it('says the catalog is still working when it alone takes longer than usual (desktop#477)', async () => {
    vi.useFakeTimers()
    const view = await mount(PLUGINS_TAB, 'PluginsTab', { profile: 'default', query: '', host: undefined })
    await settle()
    try {
      await act(async () => {
        pending.get('/api/dashboard/plugins/hub')!({ plugins: [{ name: 'zeta', source: 'git', can_update_git: true }] })
      })
      await settle()
      act(() => void vi.advanceTimersByTime(500))
      await settle()
      expect(text(view.host)).toContain('Loading from Hermes…')
      act(() => void vi.advanceTimersByTime(10_000))
      await settle()
      // The installed list is drawn; only the catalog's section still waits, and says so.
      expect(text(view.host)).toContain('zeta')
      expect(view.host.querySelectorAll('.page-loading')).toHaveLength(1)
      expect(text(view.host)).toContain('This is taking longer than usual.')
    } finally {
      view.unmount()
    }
  })


  it('draws the installed list while the catalog is still out', async () => {
    // Catalog is a separate route, and the slower one: the list must not wait for it.
    const view = await mount(PLUGINS_TAB, 'PluginsTab', { profile: 'default', query: '', host: undefined })
    await settle()
    try {
      await act(async () => {
        pending.get('/api/dashboard/plugins/hub')!({ plugins: [{ name: 'zeta', source: 'git', can_update_git: true }] })
      })
      await settle()
      const installedOnly = view.host.querySelectorAll('.cap-row').length
      expect(installedOnly).toBe(1)
      // The catalog's rows join when their own route answers, without a second look at the list.
      await act(async () => {
        pending.get('/api/plugins/conduit_push/plugin-catalog')!({ entries: [{ name: 'alpha', title: 'Alpha' }, { name: 'beta', title: 'Beta' }] })
      })
      await settle()
      expect(view.host.querySelectorAll('.cap-row').length).toBe(installedOnly + 2)
    } finally {
      view.unmount()
    }
  })

})

const KEPT_ROUTE = '/api/plugins/conduit_push/plugin-catalog'
const HERMES_ROUTE = '/api/dashboard/plugins/catalog'
const catalogRows = (host: HTMLElement) => [...host.querySelectorAll('.cap-row')].map(row => row.textContent ?? '')

describe('Skills & tools > Plugins, the catalog kept and the plugin\'s copy (notifier#1166)', () => {
  afterEach(() => setLargeStore(null))

  it('draws the catalog kept from last time until the fresh one lands, which replaces it', async () => {
    const store = memoryLargeStore()
    setLargeStore(store)
    await store.put(`${keptAnswersHost()}\n${HERMES_ROUTE}`, { entries: [{ name: 'old', title: 'Old one' }] })
    const view = await mount(PLUGINS_TAB, 'PluginsTab', { profile: 'default', query: '', host: undefined })
    await settle()
    try {
      await act(async () => pending.get('/api/dashboard/plugins/hub')!({ plugins: [] }))
      await settle()
      expect(catalogRows(view.host).join()).toContain('Old one')
      await act(async () => pending.get(KEPT_ROUTE)!({ entries: [{ name: 'new', title: 'New one' }] }))
      await settle()
      expect(catalogRows(view.host).join()).toContain('New one')
      expect(catalogRows(view.host).join()).not.toContain('Old one')
    } finally {
      view.unmount()
    }
  })

  it('never covers the fresh catalog with a kept one read after it', async () => {
    let releaseKept: () => void = () => undefined
    const base = memoryLargeStore()
    const slow: LargeStore = {
      ...base,
      get: async key => {
        await new Promise<void>(resolve => (releaseKept = resolve))
        return base.get(key)
      }
    }
    setLargeStore(slow)
    await base.put(`${keptAnswersHost()}\n${HERMES_ROUTE}`, { entries: [{ name: 'old', title: 'Old one' }] })
    const view = await mount(PLUGINS_TAB, 'PluginsTab', { profile: 'default', query: '', host: undefined })
    await settle()
    try {
      await act(async () => pending.get('/api/dashboard/plugins/hub')!({ plugins: [] }))
      await act(async () => pending.get(KEPT_ROUTE)!({ entries: [{ name: 'new', title: 'New one' }] }))
      await settle()
      await act(async () => releaseKept())
      await settle()
      expect(catalogRows(view.host).join()).toContain('New one')
      expect(catalogRows(view.host).join()).not.toContain('Old one')
    } finally {
      view.unmount()
    }
  })

  it("reads Hermes' own catalog on a plugin without the kept copy", async () => {
    setLargeStore(memoryLargeStore())
    const view = await mount(PLUGINS_TAB, 'PluginsTab', { profile: 'default', query: '', host: undefined })
    await settle()
    try {
      await act(async () => pending.get('/api/dashboard/plugins/hub')!({ plugins: [] }))
      await act(async () => failing.get(KEPT_ROUTE)!(Object.assign(new Error('Not Found'), { code: 404 })))
      await settle()
      expect(asked.map(a => a.path)).toContain(HERMES_ROUTE)
      await act(async () => pending.get(HERMES_ROUTE)!({ entries: [{ name: 'alpha', title: 'Alpha' }] }))
      await settle()
      expect(catalogRows(view.host).join()).toContain('Alpha')
    } finally {
      view.unmount()
    }
  })
})
