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
import { memoryLargeStore, setLargeStore } from '../src/renderer/src/state/keptLarge'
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

const http = vi.fn(async (_method: string, path: string) => {
  reads.push(path)
  if (path.startsWith('/api/dashboard/plugins/hub')) return hub
  if (path === '/api/plugins/conduit_push/plugin-catalog') return CATALOG
  throw Object.assign(new Error('Not Found'), { code: 404 })
})
const rpc = vi.fn(async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, ...params })
  if (params.action === 'list') return params.profile === 'raiden' ? new Promise(() => undefined) : listed
  if (params.action === 'install') return { ok: true, plugin_name: 'claude_sdk', restart_required: false }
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
  ask: async () => true,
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
  localStorage.clear()
})
afterEach(() => {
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
