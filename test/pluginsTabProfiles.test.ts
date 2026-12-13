// @vitest-environment happy-dom
/**
 * Skills & tools > Plugins for a bot that isn't the dashboard's own profile (Eric, 2026-12-12: a
 * plugin installed from the tab landed on Furina, the default profile, and Nahida couldn't install
 * it or turn hers off). Every change goes to the gateway's `plugins.manage` for the bot on screen,
 * and a change never reads the three-thousand-entry catalog again or draws it whole.
 */
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { setKeptAnswersHost } from '../src/renderer/src/state/keptAnswers'
import { memoryLargeStore, largeKeeper, setLargeStore } from '../src/renderer/src/state/keptLarge'
import { CATALOG_PATH } from '../src/renderer/src/state/plugins'
import { settle } from './hookHarness'

const reads: string[] = []
const calls: Record<string, unknown>[] = []
const CATALOG = {
  entries: [
    ...Array.from({ length: 3000 }, (_, i) => ({
      name: `p${i}`,
      title: `Plugin ${i}`,
      tier: 'community'
    })),
    // Installed on the default profile, which is what the catalog's marks say.
    {
      name: 'claude-subscription-directsdk',
      title: 'Claude Subscription SDK',
      tier: 'verified',
      installed: true
    }
  ]
}
let hub: unknown = { plugins: [] }
let listed: unknown = { plugins: [] }
/** What the catalog's route answers: the test can hand back another one than the first mount saw. */
let catalogBody: unknown = CATALOG
// An install held until the test lets it answer, and a toggle Hermes refuses.
let installGate: Promise<void> | null = null
let refuseToggle = false
// A confirmation held until the test answers it.
let askGate: Promise<boolean> | null = null
// The catalog held until the test lets it answer, and an update that asks for consent first.
let catalogGate: Promise<void> | null = null
/** The catalog's route failing, until the test lets it answer. */
let catalogFails = false
let updateAsksConsent = false
/** A settings save held until the test lets it answer. */
let saveGate: Promise<void> | null = null
/** An update held until the test lets it answer. */
let updateGate: Promise<void> | null = null

const http = vi.fn(async (_method: string, path: string) => {
  reads.push(path)
  if (path.startsWith('/api/dashboard/plugins/hub')) return hub
  if (path === '/api/plugins/conduit_push/plugin-catalog') {
    if (catalogGate) await catalogGate
    if (catalogFails) throw Object.assign(new Error('Bad Gateway'), { code: 502 })
    return catalogBody
  }
  throw Object.assign(new Error('Not Found'), { code: 404 })
})
const rpc = vi.fn(async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, ...params })
  if (params.action === 'list') return params.profile === 'raiden' ? new Promise(() => undefined) : listed
  if (params.action === 'install') {
    if (installGate) await installGate
    return { ok: true, plugin_name: 'claude_sdk', restart_required: false }
  }
  if (params.action === 'update' && updateAsksConsent && params.accept_capabilities !== true) return { consent_required: true, delta_lines: ['Adds a tool'] }
  if (params.action === 'settings' && saveGate) await saveGate
  if (params.action === 'update' && updateGate) await updateGate
  if (params.action === 'toggle' && refuseToggle) throw new Error('Hermes refused it.')
  return { ok: true }
})

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: (...args: unknown[]) => http(args[0] as string, args[1] as string),
    rpc: (...args: unknown[]) => rpc(args[0] as string, args[1] as Record<string, unknown>)
  },
  GatewayError: class extends Error {}
}))
vi.mock('../src/renderer/src/state/dialogs', () => ({
  // The real `ask` answers false when the dialog's signal aborts, which is how a newer dialog drops
  // an older one; the tests need that to open two confirms in a row.
  ask: (_text: string, options: { signal?: AbortSignal } = {}) =>
    new Promise<boolean>(resolve => {
      if (options.signal?.aborted) return resolve(false)
      options.signal?.addEventListener('abort', () => resolve(false), { once: true })
      void (askGate ? askGate : Promise.resolve(true)).then(resolve)
    }),
  tell: async () => undefined
}))

// A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
const PLUGINS_TAB = '../src/renderer/src/components/PluginsTab.tsx'

async function mount(profile: string) {
  const { PluginsTab } = (await import(/* @vite-ignore */ PLUGINS_TAB)) as {
    PluginsTab: ComponentType<never>
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      createElement(PluginsTab, {
        profile,
        query: '',
        host: undefined
      } as never)
    )
  )
  await settle()
  await settle()
  return {
    host,
    rerender: (next: string) => act(() => root.render(createElement(PluginsTab, { profile: next, query: '', host: undefined } as never))),
    unmount: () => act(() => root.unmount())
  }
}

const button = (host: HTMLElement, label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(label))!

let hostCount = 0
beforeEach(() => {
  setLanguage('en')
  setKeptAnswersHost(`http://plugins-profile.test/${++hostCount}`)
  setLargeStore(memoryLargeStore())
  reads.length = 0
  calls.length = 0
  hub = { plugins: [] }
  listed = { plugins: [] }
  catalogBody = CATALOG
  installGate = null
  refuseToggle = false
  askGate = null
  catalogGate = null
  catalogFails = false
  updateAsksConsent = false
  saveGate = null
  updateGate = null
  localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  setLargeStore(null)
  document.body.replaceChildren()
})

describe('Plugins for a bot that is not the default profile', () => {
  it("offers a plugin the default profile has, installs it for this bot through the gateway, and doesn't read the catalog again", async () => {
    const view = await mount('nahida')
    try {
      expect(view.host.textContent).not.toContain('default profile')
      // The shelf, not three thousand rows: the curated pick leads it.
      const rows = view.host.querySelectorAll('.cap-row-block')
      expect(rows.length).toBeLessThanOrEqual(8)
      expect(rows[0]!.textContent).toContain('Claude Subscription SDK')
      const catalogReads = reads.filter(p => p.includes('catalog')).length
      await act(async () => button(rows[0] as HTMLElement, 'Install').click())
      await settle()
      await settle()
      expect(calls).toContainEqual({
        method: 'plugins.manage',
        action: 'install',
        catalog_name: 'claude-subscription-directsdk',
        enable: true,
        profile: 'nahida'
      })
      expect(reads.filter(p => p.includes('catalog')).length).toBe(catalogReads)
      expect(reads).toContain('/api/dashboard/plugins/hub?profile=nahida')
    } finally {
      view.unmount()
    }
  })

  it("turns off and removes this bot's own copy, by Hermes' key and folder, for this bot", async () => {
    hub = {
      plugins: [
        {
          name: 'claude_sdk',
          source: 'user',
          runtime_status: 'enabled',
          can_remove: true,
          path: '/h/profiles/nahida/plugins/claude_sdk'
        }
      ]
    }
    listed = {
      plugins: [
        {
          name: 'claude_sdk',
          key: 'claude_sdk',
          install_dir: '/h/profiles/nahida/plugins/claude_sdk',
          catalog_name: 'claude-subscription-directsdk'
        }
      ]
    }
    const view = await mount('nahida')
    try {
      // Hers is installed, so the catalog no longer offers it.
      expect([...view.host.querySelectorAll('.cap-row-block')].filter(r => r.textContent?.includes('Claude Subscription SDK'))).toHaveLength(0)
      const toggle = view.host.querySelector<HTMLInputElement>('input[role="switch"][aria-label="claude_sdk"]')!
      expect(toggle.disabled).toBe(false)
      await act(async () => toggle.click())
      await settle()
      expect(calls).toContainEqual({
        method: 'plugins.manage',
        action: 'toggle',
        key: 'claude_sdk',
        enable: false,
        profile: 'nahida'
      })
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      await act(async () => button(view.host, 'Remove').click())
      await settle()
      await settle()
      expect(calls).toContainEqual({
        method: 'plugins.manage',
        action: 'remove',
        name: 'claude_sdk',
        profile: 'nahida'
      })
      expect(view.host.querySelector('input[role="switch"][aria-label="claude_sdk"]')).toBeNull()
    } finally {
      view.unmount()
    }
  })

  it("drops one bot's list on a switch, so the next isn't read as having its plugins", async () => {
    listed = { plugins: [{ name: 'claude_sdk', key: 'claude_sdk', install_dir: '/h/plugins/claude_sdk', catalog_name: 'claude-subscription-directsdk' }] }
    const view = await mount('nahida')
    try {
      const offered = () => [...view.host.querySelectorAll('.cap-row-block')].some(r => r.textContent?.includes('Claude Subscription SDK'))
      expect(offered()).toBe(false)
      // Raiden's own list hasn't answered: Nahida's never stands in for it.
      view.rerender('raiden')
      await settle()
      await settle()
      expect(offered()).toBe(true)
    } finally {
      view.unmount()
    }
  })

  it('pages Browse All forty at a time', async () => {
    const view = await mount('default')
    try {
      await act(async () => button(view.host, 'Browse all').click())
      await settle()
      expect(view.host.querySelectorAll('.cap-row-block')).toHaveLength(40)
      await act(async () => button(view.host, 'Show 40 more').click())
      await settle()
      expect(view.host.querySelectorAll('.cap-row-block')).toHaveLength(80)
    } finally {
      view.unmount()
    }
  })
})

const NAHIDA_SDK = {
  hub: {
    plugins: [{ name: 'claude_sdk', source: 'user', runtime_status: 'enabled', can_remove: true, path: '/h/profiles/nahida/plugins/claude_sdk' }]
  },
  listed: {
    plugins: [{ name: 'claude_sdk', key: 'claude_sdk', install_dir: '/h/profiles/nahida/plugins/claude_sdk', catalog_name: 'claude-subscription-directsdk' }]
  }
}
const hubReads = (profile: string) => reads.filter(p => p === `/api/dashboard/plugins/hub?profile=${profile}`).length

describe("A change's outcome across a bot switch", () => {
  it('an install still running when another bot comes on screen draws its note and busy row on neither', async () => {
    let answer = () => undefined as void
    installGate = new Promise<void>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      const row = () => [...view.host.querySelectorAll('.cap-row-block')].find(r => r.textContent?.includes('Claude Subscription SDK')) as HTMLElement
      await act(async () => button(row(), 'Install').click())
      await settle()
      expect(button(row(), 'Installing')).toBeDefined()
      view.rerender('raiden')
      await settle()
      // Raiden's row is Raiden's own: not busy with Nahida's install.
      expect(button(row(), 'Install').disabled).toBe(false)
      await act(async () => answer())
      await settle()
      await settle()
      expect(calls).toContainEqual(expect.objectContaining({ action: 'install', profile: 'nahida' }))
      expect(view.host.textContent).not.toContain('is installed')
      expect(button(row(), 'Install').disabled).toBe(false)
    } finally {
      view.unmount()
    }
  })

  it('a Remove confirmed after another bot came on screen removes nothing', async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    let answer = (_yes: boolean) => undefined as void
    askGate = new Promise<boolean>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      await act(async () => button(view.host, 'Remove').click())
      await settle()
      view.rerender('raiden')
      await settle()
      await act(async () => answer(true))
      await settle()
      await settle()
      expect(calls.filter(c => c.action === 'remove')).toEqual([])
    } finally {
      view.unmount()
    }
  })

  it('an Install confirmed after another bot came on screen installs nothing', async () => {
    let answer = (_yes: boolean) => undefined as void
    askGate = new Promise<boolean>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      const row = [...view.host.querySelectorAll('.cap-row-block')].find(r => r.textContent?.includes('Claude Subscription SDK')) as HTMLElement
      await act(async () => button(row, 'Install').click())
      await settle()
      view.rerender('raiden')
      await settle()
      await act(async () => answer(true))
      await settle()
      await settle()
      expect(calls.filter(c => c.action === 'install')).toEqual([])
    } finally {
      view.unmount()
    }
  })

  it("an update's consent given after another bot came on screen sends no second update, and leaves no row busy", async () => {
    hub = { plugins: [{ ...NAHIDA_SDK.hub.plugins[0], update_available: true }] }
    listed = { plugins: [{ ...NAHIDA_SDK.listed.plugins[0], update_available: true }] }
    updateAsksConsent = true
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      let answer = (_yes: boolean) => undefined as void
      askGate = new Promise<boolean>(resolve => (answer = resolve))
      await act(async () => button(view.host, 'Update').click())
      await settle()
      await settle()
      expect(calls.filter(c => c.action === 'update')).toHaveLength(1)
      view.rerender('raiden')
      await settle()
      await act(async () => answer(true))
      await settle()
      await settle()
      expect(calls.filter(c => c.action === 'update' && c.accept_capabilities === true)).toEqual([])
      expect(view.host.textContent).not.toContain('Working…')
    } finally {
      view.unmount()
    }
  })

  it('a change while the first catalog read is out takes that answer instead of reading again', async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    let answer = () => undefined as void
    catalogGate = new Promise<void>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      const catalogReads = reads.filter(p => p.includes('catalog')).length
      // Only the bot's own plugin is drawn: the catalog hasn't answered.
      const before = view.host.querySelectorAll('.cap-row-block').length
      expect(catalogReads).toBe(1)
      vi.useFakeTimers()
      await act(async () => view.host.querySelector<HTMLInputElement>('input[role="switch"][aria-label="claude_sdk"]')!.click())
      await settle()
      // The settle read after the hub's cache lets go waits on the same answer, not a second read.
      await act(async () => vi.advanceTimersByTime(5_500))
      await settle()
      expect(reads.filter(p => p.includes('catalog')).length).toBe(1)
      catalogGate = null
      await act(async () => answer())
      await settle()
      await settle()
      // The change's load drew the answer the read still out gave.
      expect(reads.filter(p => p.includes('catalog')).length).toBe(1)
      expect(view.host.querySelectorAll('.cap-row-block').length).toBeGreaterThan(before)
    } finally {
      view.unmount()
    }
  })

  it("doesn't stay on the kept catalog when a change lands before Hermes' read answers", async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    // What the tab kept last time it was open on this dashboard. The memory store's put is written
    // by the time the keeper returns, so there's nothing to await.
    largeKeeper(CATALOG_PATH)({ entries: [{ name: 'kept-only', title: 'Kept Only', tier: 'community' }] })
    let answer = () => undefined as void
    catalogGate = new Promise<void>(resolve => (answer = resolve))
    catalogBody = { entries: [{ name: 'fresh-only', title: 'Fresh Only', tier: 'community' }] }
    const view = await mount('nahida')
    try {
      const drawn = (title: string) => [...view.host.querySelectorAll('.cap-row-block')].some(r => r.textContent?.includes(title))
      // The kept catalog stands in while Hermes' own route is still out.
      expect(drawn('Kept Only')).toBe(true)
      const catalogReads = reads.filter(p => p.includes('catalog')).length
      expect(catalogReads).toBe(1)
      await act(async () => view.host.querySelector<HTMLInputElement>('input[role="switch"][aria-label="claude_sdk"]')!.click())
      await settle()
      catalogGate = null
      await act(async () => answer())
      await settle()
      await settle()
      expect(drawn('Kept Only')).toBe(false)
      expect(drawn('Fresh Only')).toBe(true)
      // Taking the read still out, not a second one of the same ~10 MB answer.
      expect(reads.filter(p => p.includes('catalog')).length).toBe(1)
    } finally {
      view.unmount()
    }
  })

  it("a switch that lands on the read still out takes its answer instead of reading again", async () => {
    let answer = () => undefined as void
    catalogGate = new Promise<void>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      const catalogReads = () => reads.filter(p => p.includes('catalog')).length
      expect(catalogReads()).toBe(1)
      view.rerender('raiden')
      await settle()
      catalogGate = null
      await act(async () => answer())
      await settle()
      await settle()
      // The catalog is the same for every bot on this dashboard: one read serves both.
      expect(catalogReads()).toBe(1)
      expect(view.host.querySelectorAll('.cap-row-block').length).toBeGreaterThan(0)
    } finally {
      view.unmount()
    }
  })

  it('a failed catalog read is read again on the next change, and its answer drawn', async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    catalogFails = true
    const view = await mount('nahida')
    try {
      const catalogReads = () => reads.filter(p => p.includes('catalog')).length
      expect(view.host.textContent?.toLowerCase()).toContain("couldn't load the catalog")
      expect(catalogReads()).toBe(1)
      // The failure is not kept as the answer: the next change reads the catalog again.
      catalogFails = false
      await act(async () => view.host.querySelector<HTMLInputElement>('input[role="switch"][aria-label="claude_sdk"]')!.click())
      await settle()
      await settle()
      expect(catalogReads()).toBe(2)
      expect([...view.host.querySelectorAll('.cap-row-block')].some(r => r.textContent?.includes('Plugin 0'))).toBe(true)
    } finally {
      view.unmount()
    }
  })

  it("ends an open plugin in one footer row: Update and Remove grouped, Save Settings last (Eric 2026-12-13: they stacked in two rows)", async () => {
    hub = NAHIDA_SDK.hub
    listed = {
      plugins: [
        {
          ...NAHIDA_SDK.listed.plugins[0],
          settings_schema: [{ key: 'upstream_proxy', label: 'Upstream CONNECT proxy', type: 'string' }]
        }
      ]
    }
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      const rows = view.host.querySelectorAll('.plugin-actions')
      expect(rows).toHaveLength(1)
      expect([...rows[0].querySelectorAll('button')].map(b => b.textContent?.trim())).toEqual(['Update', 'Remove', 'Save Settings'])
      expect(rows[0].querySelector('.plugin-manage-actions')?.textContent).toBe('UpdateRemove')
      expect(button(view.host, 'Save Settings').className).toContain('primary')
      expect(button(view.host, 'Remove').className).toContain('danger')
      // A save in flight holds Update and Remove until it ends.
      let answer = () => undefined as void
      saveGate = new Promise<void>(resolve => (answer = resolve))
      const input = view.host.querySelector<HTMLInputElement>('.plugin-setting input')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'http://proxy:3128')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => button(view.host, 'Save Settings').click())
      expect(button(view.host, 'Remove').disabled).toBe(true)
      expect(button(view.host, 'Update').disabled).toBe(true)
      await act(async () => answer())
      await settle()
      expect(calls).toContainEqual({ method: 'plugins.manage', action: 'settings', key: 'claude_sdk', values: { upstream_proxy: 'http://proxy:3128' }, profile: 'nahida' })
      expect(button(view.host, 'Remove').disabled).toBe(false)
      // ... and Update is usable again too, not left held by the save that ended.
      expect(button(view.host, 'Update').disabled).toBe(false)
      // And the other way: an Update running holds Save until it ends.
      let updated = () => undefined as void
      updateGate = new Promise<void>(resolve => (updated = resolve))
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'http://proxy:8080')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(button(view.host, 'Save Settings').disabled).toBe(false)
      await act(async () => button(view.host, 'Update').click())
      expect(button(view.host, 'Save Settings').disabled).toBe(true)
      await act(async () => updated())
      await settle()
      // Save is usable again once the Update settled.
      expect(button(view.host, 'Save Settings').disabled).toBe(false)
    } finally {
      view.unmount()
    }
  })

  it("holds Save and the row's buttons from Remove's click, since the dialog has no focus trap", async () => {
    hub = NAHIDA_SDK.hub
    listed = {
      plugins: [{ ...NAHIDA_SDK.listed.plugins[0], settings_schema: [{ key: 'upstream_proxy', label: 'Upstream CONNECT proxy', type: 'string' }] }]
    }
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      const input = view.host.querySelector<HTMLInputElement>('.plugin-setting input')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'http://proxy:3128')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(button(view.host, 'Save Settings').disabled).toBe(false)
      let answer = (_yes: boolean) => undefined as void
      askGate = new Promise<boolean>(resolve => (answer = resolve))
      await act(async () => button(view.host, 'Remove').click())
      // Behind the dialog, a Tab press could reach Save, Update or Remove: none of them answers.
      expect(button(view.host, 'Save Settings').disabled).toBe(true)
      expect(button(view.host, 'Update').disabled).toBe(true)
      expect(button(view.host, 'Remove').disabled).toBe(true)
      await act(async () => answer(false))
      await settle()
      // Cancelled: the row is usable again and nothing was sent.
      expect(button(view.host, 'Save Settings').disabled).toBe(false)
      expect(button(view.host, 'Update').disabled).toBe(false)
      expect(button(view.host, 'Remove').disabled).toBe(false)
      expect(calls.filter(c => c.action === 'remove')).toEqual([])
    } finally {
      view.unmount()
    }
  })

  it("lets go of Remove's hold on a bot switch, and the dialog answered after it removes nothing", async () => {
    hub = NAHIDA_SDK.hub
    listed = {
      plugins: [{ ...NAHIDA_SDK.listed.plugins[0], settings_schema: [{ key: 'upstream_proxy', label: 'Upstream CONNECT proxy', type: 'string' }] }]
    }
    let answer = (_yes: boolean) => undefined as void
    askGate = new Promise<boolean>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      await act(async () => button(view.host, 'Remove').click())
      expect(button(view.host, 'Remove').disabled).toBe(true)
      view.rerender('furina')
      await settle()
      await settle()
      // The next bot's own row is not held by the dialog the last bot's tab has up.
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      expect(button(view.host, 'Remove').disabled).toBe(false)
      expect(button(view.host, 'Update').disabled).toBe(false)
      await act(async () => answer(true))
      await settle()
      await settle()
      expect(calls.filter(c => c.action === 'remove')).toEqual([])
    } finally {
      view.unmount()
    }
  })

  it("keeps a second Remove confirm's hold when the first dialog is dropped by it", async () => {
    hub = {
      plugins: [
        { name: 'claude_sdk', source: 'user', runtime_status: 'enabled', can_remove: true, path: '/h/profiles/nahida/plugins/claude_sdk' },
        { name: 'other_plugin', source: 'user', runtime_status: 'enabled', can_remove: true, path: '/h/profiles/nahida/plugins/other_plugin' }
      ]
    }
    const schema = [{ key: 'upstream_proxy', label: 'Upstream CONNECT proxy', type: 'string' }]
    listed = {
      plugins: [
        { ...NAHIDA_SDK.listed.plugins[0], settings_schema: schema },
        { name: 'other_plugin', key: 'other_plugin', install_dir: '/h/profiles/nahida/plugins/other_plugin', settings_schema: schema }
      ]
    }
    let answer = (_yes: boolean) => undefined as void
    askGate = new Promise<boolean>(resolve => (answer = resolve))
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      await act(async () => button(view.host, 'Remove').click())
      expect(button(view.host, 'Remove').disabled).toBe(true)
      // The other row is still a Tab stop behind the dialog: its Remove drops the first dialog and
      // takes the hold. The dropped dialog's cancel must not take that hold away.
      await act(async () => button(view.host, 'other_plugin').click())
      await settle()
      const input = view.host.querySelector<HTMLInputElement>('.plugin-setting input')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'http://proxy:3128')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => button(view.host, 'Remove').click())
      await settle()
      expect(button(view.host, 'Save Settings').disabled).toBe(true)
      expect(button(view.host, 'Update').disabled).toBe(true)
      expect(button(view.host, 'Remove').disabled).toBe(true)
      await act(async () => answer(true))
      await settle()
      await settle()
      expect(calls).toContainEqual({ method: 'plugins.manage', action: 'remove', name: 'other_plugin', profile: 'nahida' })
      expect(calls.filter(c => c.action === 'remove')).toHaveLength(1)
    } finally {
      view.unmount()
    }
  })

  it('a plugin with no settings still has Update and Remove in that row', async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      const rows = view.host.querySelectorAll('.plugin-actions')
      expect(rows).toHaveLength(1)
      expect([...rows[0].querySelectorAll('button')].map(b => b.textContent?.trim())).toEqual(['Update', 'Remove'])
    } finally {
      view.unmount()
    }
  })

  it("closes the open plugin on a switch: the next bot's row isn't opened as the last one's", async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    const view = await mount('nahida')
    try {
      await act(async () => button(view.host, 'claude_sdk').click())
      await settle()
      expect(button(view.host, 'Remove')).toBeDefined()
      view.rerender('raiden')
      await settle()
      expect(button(view.host, 'Remove')).toBeUndefined()
    } finally {
      view.unmount()
    }
  })

  it("reads the list again once the hub's cache lets go, even after a switch away and back", async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    const view = await mount('nahida')
    vi.useFakeTimers()
    try {
      await act(async () => view.host.querySelector<HTMLInputElement>('input[role="switch"][aria-label="claude_sdk"]')!.click())
      await settle()
      view.rerender('raiden')
      await settle()
      view.rerender('nahida')
      await settle()
      const before = hubReads('nahida')
      await act(async () => vi.advanceTimersByTime(5_500))
      await settle()
      expect(hubReads('nahida')).toBe(before + 1)
    } finally {
      view.unmount()
    }
  })

  it('a refused change reads the list at once to put the row back, and again after the cache', async () => {
    hub = NAHIDA_SDK.hub
    listed = NAHIDA_SDK.listed
    refuseToggle = true
    const view = await mount('nahida')
    vi.useFakeTimers()
    try {
      const before = hubReads('nahida')
      const toggle = () => view.host.querySelector<HTMLInputElement>('input[role="switch"][aria-label="claude_sdk"]')!
      await act(async () => toggle().click())
      await settle()
      await settle()
      expect(hubReads('nahida')).toBe(before + 1)
      expect(toggle().checked).toBe(true)
      await act(async () => vi.advanceTimersByTime(5_500))
      await settle()
      expect(hubReads('nahida')).toBe(before + 2)
    } finally {
      view.unmount()
    }
  })

  it('a change that settles after the tab has closed reads nothing more', async () => {
    let answer = () => undefined as void
    installGate = new Promise<void>(resolve => (answer = resolve))
    const view = await mount('nahida')
    vi.useFakeTimers()
    const row = [...view.host.querySelectorAll('.cap-row-block')].find(r => r.textContent?.includes('Claude Subscription SDK')) as HTMLElement
    await act(async () => button(row, 'Install').click())
    await settle()
    view.unmount()
    const before = reads.length
    answer()
    for (let i = 0; i < 10; i++) await Promise.resolve()
    vi.advanceTimersByTime(5_500)
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(reads.length).toBe(before)
  })
})
