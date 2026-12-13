// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

const HOST_A = 'https://a.example'
const HOST_B = 'https://b.example'
const skill = (name: string) => ({ name, category: 'tools', enabled: true })
const plugin = (name: string) => ({ name, source: 'user', runtime_status: 'active', can_remove: true, path: `/p/${name}` })
let shown = HOST_A
/** Every call that reached a dashboard, as main routes it: a call pinned to a host that isn't shown is refused. */
let reads: Array<{ host: string; path: string }> = []
let rpcs: Array<{ host: string; method: string }> = []
let writes: Array<{ host: string; path: string }> = []
/** The host each write named: the one it was drawn for, or the one shown when it sent nothing else. */
let pins: Array<{ method: string; path: string; host: string }> = []
let refused: string[] = []
let release: Array<() => void> = []

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('conduit.capabilities.tab', 'skills')
  shown = HOST_A
  reads = []
  rpcs = []
  writes = []
  pins = []
  refused = []
  release = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (method: string, path: string, body?: unknown, _timeout?: unknown, pinnedHost?: string) => {
      if (pinnedHost !== undefined && pinnedHost !== shown) {
        refused.push(`${method} ${path}`)
        return { ok: false, error: 'That Hermes is no longer shown.' }
      }
      if (method === 'GET') {
        reads.push({ host: shown, path })
        if (path.startsWith('/api/skills')) return { ok: true, result: shown === HOST_A ? [skill('alpha'), skill('only-on-a')] : [skill('alpha'), skill('only-on-b')] }
        if (path.startsWith('/api/dashboard/plugins/hub')) return { ok: true, result: { plugins: [plugin(shown === HOST_A ? 'plugin-on-a' : 'plugin-on-b')] } }
        if (path === '/api/plugins/conduit_push/plugin-catalog') return { ok: true, result: { entries: [{ name: 'alpha', title: 'Alpha' }] } }
        return { ok: true, result: {} }
      }
      pins.push({ method, path, host: pinnedHost ?? shown })
      if (method === 'PUT') {
        writes.push({ host: shown, path })
        if (path === '/api/skills/toggle' && release.length === 0 && writes.length === 1) await new Promise<void>(resolve => release.push(resolve))
        return { ok: true, result: { ok: true } }
      }
      writes.push({ host: shown, path })
      // A plugin update first asks for consent; its acceptance is a second POST, the one behind the dialog.
      if (method === 'POST' && path.endsWith('/update') && (body as { accept_capabilities?: boolean } | undefined)?.accept_capabilities !== true)
        return { ok: true, result: { consent_required: true, delta_lines: ['Adds a tool'] } }
      return { ok: true, result: {} }
    },
    // Main sends an unpinned call to the dashboard shown when it is sent; a pinned one only to its own.
    rpcOutcome: async (method: string, params?: Record<string, unknown>, pinnedHost?: string) => {
      const action = params?.action
      const change = method === 'plugins.manage' && action !== 'list'
      if (pinnedHost !== undefined && pinnedHost !== shown) {
        refused.push(`RPC ${method}${change ? ` ${String(action)}` : ''}`)
        return { ok: false, error: 'That Hermes is no longer shown.' }
      }
      rpcs.push({ host: shown, method })
      // Hermes' own plugin list: plugin-on-a has a setting, so its row draws the settings form.
      if (method === 'plugins.manage' && action === 'list')
        return { ok: true, result: { plugins: [{ name: 'plugin-on-a', key: 'plugin-on-a', settings_schema: [{ key: 'city', type: 'string', value: 'Paris' }, { key: 'token', type: 'secret', env: 'PLUGIN_ON_A_TOKEN' }] }] } }
      if (change) {
        const path = `plugins.manage ${String(action)} ${String(params?.name ?? params?.key ?? params?.catalog_name)}`
        pins.push({ method: 'RPC', path, host: pinnedHost ?? shown })
        writes.push({ host: shown, path })
        // A plugin update first asks for consent; its acceptance is a second call, the one behind the dialog.
        if (action === 'update' && params?.accept_capabilities !== true) return { ok: true, result: { consent_required: true, delta_lines: ['Adds a tool'] } }
        return { ok: true, result: { ok: true } }
      }
      return { ok: false, error: 'unavailable', reason: 'CONNECTORS_UNAVAILABLE' }
    }
  }
})

async function open() {
  const path = '../src/renderer/src/components/CapabilitiesPage.tsx'
  const { CapabilitiesPage } = (await import(/* @vite-ignore */ path)) as { CapabilitiesPage: unknown }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const draw = (host: string) =>
    act(() => root.render(createElement(CapabilitiesPage as never, { bots: [], profile: 'default', host, onBack: () => undefined })))
  return { draw, root }
}

describe('Skills & tools across a shown-dashboard switch', () => {
  it('reads the lists again for the dashboard now shown', async () => {
    const { draw, root } = await open()
    draw(HOST_A)
    await settle()
    expect(reads.filter(read => read.path === '/api/skills')).toHaveLength(1)
    shown = HOST_B
    draw(HOST_B)
    await settle()
    expect(reads.filter(read => read.path === '/api/skills')).toHaveLength(2)
    act(() => root.unmount())
  })

  it('does not send a write queued on one dashboard to the one shown after it', async () => {
    const { draw, root } = await open()
    draw(HOST_A)
    await settle()
    const rows = [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')]
    const alpha = rows.find(input => input.getAttribute('aria-label') === 'alpha')!
    const other = rows.find(input => input.getAttribute('aria-label') === 'only-on-a')!
    // The first flip is in flight (held), the second waits behind it in the page's write chain.
    act(() => alpha.click())
    act(() => other.click())
    await settle()
    expect(writes).toHaveLength(1)
    shown = HOST_B
    draw(HOST_B)
    await settle()
    release.forEach(resolve => resolve())
    await settle()
    expect(writes.filter(write => write.host === HOST_B)).toEqual([])
    act(() => root.unmount())
  })

  it('refuses a write queued for one dashboard that main would send to the one shown first, and sent the held one to the first', async () => {
    const { draw, root } = await open()
    draw(HOST_A)
    await settle()
    const rows = [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')]
    act(() => rows.find(input => input.getAttribute('aria-label') === 'alpha')!.click())
    act(() => rows.find(input => input.getAttribute('aria-label') === 'only-on-a')!.click())
    await settle()
    // Main has switched; the window has not drawn the switch yet, so the page's generation has not moved.
    shown = HOST_B
    release.forEach(resolve => resolve())
    await settle()
    expect(writes).toEqual([{ host: HOST_A, path: '/api/skills/toggle' }])
    expect(refused).toContain('PUT /api/skills/toggle')
    // The re-read after the refusal is pinned too, so nothing of B is drawn under A.
    expect(reads.filter(read => read.host === HOST_B)).toEqual([])
    act(() => root.unmount())
  })

  it('reads the Plugins tab again and shows none of the first dashboard’s plugins', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const { draw, root } = await open()
    draw(HOST_A)
    await settle()
    expect(document.body.textContent).toContain('plugin-on-a')
    shown = HOST_B
    draw(HOST_B)
    await settle()
    expect(reads.filter(read => read.host === HOST_B && read.path.startsWith('/api/dashboard/plugins/hub'))).not.toHaveLength(0)
    expect(document.body.textContent).toContain('plugin-on-b')
    expect(document.body.textContent).not.toContain('plugin-on-a')
    act(() => root.unmount())
  })

  it('reads the connected apps again from the dashboard now shown', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'connectors')
    const { draw, root } = await open()
    draw(HOST_A)
    await settle()
    expect(rpcs.filter(rpc => rpc.method === 'connectors.list').map(rpc => rpc.host)).toEqual([HOST_A])
    shown = HOST_B
    draw(HOST_B)
    await settle()
    expect(rpcs.filter(rpc => rpc.method === 'connectors.list').map(rpc => rpc.host)).toEqual([HOST_A, HOST_B])
    act(() => root.unmount())
  })

  it('marks the open tab with the selected look', async () => {
    const { draw, root } = await open()
    draw(HOST_A)
    await settle()
    const tab = (name: string) => document.querySelector<HTMLButtonElement>(`[role="tab"][data-setting]:nth-child(${name})`)!
    expect(tab('1').getAttribute('aria-selected')).toBe('true')
    expect(tab('1').classList.contains('on')).toBe(true)
    expect(tab('2').classList.contains('on')).toBe(false)
    act(() => tab('2').click())
    expect(tab('2').classList.contains('on')).toBe(true)
    expect(tab('1').classList.contains('on')).toBe(false)
    act(() => root.unmount())
  })
})

/** Hermes' dialog host: in the app it sits at the root, outside the settings page a switch remounts. */
async function mountDialogs() {
  const path = '../src/renderer/src/components/Dialogs.tsx'
  const { DialogHost } = (await import(/* @vite-ignore */ path)) as { DialogHost: unknown }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(createElement(DialogHost as never)))
  return root
}

const byText = (selector: string, needle: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find(el => (el.textContent ?? '').trim() === needle)
  if (!found) throw new Error(`no ${selector} "${needle}"`)
  return found
}

const pluginWrites = () => writes.filter(write => write.path.startsWith('plugins.manage '))

/** A row's name is its expanded header's button, which also carries the badges and the description. */
const rowButton = (name: string) => {
  const found = [...document.querySelectorAll<HTMLElement>('button.cap-row-text')].find(el => (el.textContent ?? '').includes(name))
  if (!found) throw new Error(`no row "${name}"`)
  return found
}

describe('Plugins tab destructive asks across a shown-dashboard switch (desktop#1233)', () => {
  it('a Remove confirmation answered on another dashboard removes nothing there', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const dialogs = await mountDialogs()
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      // Expand the row and press Remove: the confirmation is up, and nothing is sent until it's answered.
      act(() => rowButton('plugin-on-a').click())
      await settle()
      act(() => byText('button.secondary.danger', 'Remove').click())
      await settle()
      expect(document.body.textContent).toContain('Remove plugin-on-a?')
      expect(pluginWrites()).toEqual([])

      // The shown dashboard changes before the user answers: Shell key={status.url} remounts the page.
      shown = HOST_B
      draw(HOST_B)
      await settle()

      // The confirmation belonged to the tab that asked it, so it went with that tab.
      expect(document.body.textContent).not.toContain('Remove plugin-on-a?')
      expect(document.body.textContent).toContain('plugin-on-b')
      expect(pluginWrites()).toEqual([])
      expect(refused).toEqual([])
    } finally {
      act(() => root.unmount())
      act(() => dialogs.unmount())
    }
  })

  it('answered while its own dashboard is shown, the Remove deletes there, naming that dashboard', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const dialogs = await mountDialogs()
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      act(() => rowButton('plugin-on-a').click())
      await settle()
      act(() => byText('button.secondary.danger', 'Remove').click())
      await settle()
      expect(document.body.textContent).toContain('Remove plugin-on-a?')
      act(() => byText('button.primary.destructive', 'Remove').click())
      await settle()
      expect(pluginWrites()).toEqual([{ host: HOST_A, path: 'plugins.manage remove plugin-on-a' }])
      // Pinned to the instance's own dashboard, so main could refuse it had the shown one changed.
      expect(pins.filter(pin => pin.path.startsWith('plugins.manage remove'))).toEqual([{ method: 'RPC', path: 'plugins.manage remove plugin-on-a', host: HOST_A }])
    } finally {
      act(() => root.unmount())
      act(() => dialogs.unmount())
    }
  })

  it('an Update consent answered on another dashboard sends no second update there', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const dialogs = await mountDialogs()
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      act(() => rowButton('plugin-on-a').click())
      await settle()
      act(() => byText('button.secondary', 'Update').click())
      await settle()
      expect(document.body.textContent).toContain('Plugin requires approval for plugin-on-a')
      // The update request itself went to A, before the consent was asked.
      expect(pluginWrites()).toEqual([{ host: HOST_A, path: 'plugins.manage update plugin-on-a' }])

      shown = HOST_B
      draw(HOST_B)
      await settle()
      // The consent died with A's tab: no acceptance re-POST, on B or anywhere.
      expect(document.body.textContent).not.toContain('Plugin requires approval for plugin-on-a')
      expect(pluginWrites()).toEqual([{ host: HOST_A, path: 'plugins.manage update plugin-on-a' }])
    } finally {
      act(() => root.unmount())
      act(() => dialogs.unmount())
    }
  })

  it('a plugin switched after main changed dashboards is refused, not sent to the one now shown', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      // Main has switched; the window has not drawn the switch yet, so this page is still A's.
      shown = HOST_B
      const toggle = document.querySelector<HTMLInputElement>('input[role="switch"]')!
      act(() => toggle.click())
      await settle()
      expect(refused.some(call => call.startsWith('RPC plugins.manage toggle'))).toBe(true)
      // Nothing of A's plugin was enabled or disabled on B; the refusal is shown, not swallowed.
      expect(pluginWrites()).toEqual([])
      const dialogs = await mountDialogs()
      await settle()
      expect(document.body.textContent).toContain('That Hermes is no longer shown.')
      act(() => byText('button.primary', 'OK').click())
      await settle()
      act(() => dialogs.unmount())
    } finally {
      act(() => root.unmount())
    }
  })

  it("a plugin's settings saved after main changed dashboards are refused, not written to the one now shown", async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      act(() => rowButton('plugin-on-a').click())
      await settle()
      const city = document.querySelector<HTMLInputElement>('.plugin-setting input[type="text"]')!
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        setValue.call(city, 'Rome')
        city.dispatchEvent(new Event('input', { bubbles: true }))
      })
      // Main has switched; the window has not drawn the switch yet, so this page is still A's.
      shown = HOST_B
      act(() => byText('button.plugin-save', 'Save Settings').click())
      await settle()
      expect(refused).toContain('RPC plugins.manage settings')
      expect(pluginWrites()).toEqual([])
    } finally {
      act(() => root.unmount())
    }
  })

  it("a plugin's secret saved after main changed dashboards is refused, not written to the .env of the one now shown", async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      act(() => rowButton('plugin-on-a').click())
      await settle()
      const token = document.querySelector<HTMLInputElement>('.plugin-setting input[type="password"]')!
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        setValue.call(token, 'sk-from-a')
        token.dispatchEvent(new Event('input', { bubbles: true }))
      })
      // Main has switched; the window has not drawn the switch yet, so this page is still A's.
      shown = HOST_B
      act(() => byText('button.plugin-save', 'Save Settings').click())
      await settle()
      expect(refused.some(call => call.startsWith('PUT /api/env'))).toBe(true)
      expect(writes.filter(w => w.path.startsWith('/api/env'))).toEqual([])
    } finally {
      act(() => root.unmount())
    }
  })

  it('an Install confirmation answered on another dashboard installs nothing there', async () => {
    localStorage.setItem('conduit.capabilities.tab', 'plugins')
    const dialogs = await mountDialogs()
    const { draw, root } = await open()
    try {
      draw(HOST_A)
      await settle()
      act(() => byText('button.secondary', 'Install').click())
      await settle()
      expect(document.body.textContent).toContain('Install Alpha?')

      shown = HOST_B
      draw(HOST_B)
      await settle()
      expect(document.body.textContent).not.toContain('Install Alpha?')
      expect(pluginWrites()).toEqual([])
      expect(refused).toEqual([])
    } finally {
      act(() => root.unmount())
      act(() => dialogs.unmount())
    }
  })
})
