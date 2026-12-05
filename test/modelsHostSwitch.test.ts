// @vitest-environment happy-dom
/**
 * Settings > Models & providers across a shown-dashboard switch (issue 1285, audit Desktop-029).
 *
 * The page's reads and saves are pinned to the dashboard it was drawn for, so a write that comes off the queue after
 * another dashboard is shown is refused by main instead of landing on that one, and a confirmation the page can't
 * outlive answers Cancel. The stand-in for main routes an unpinned call to whichever dashboard is shown and refuses a
 * pinned one for another, as `pinnedHostMatches` does.
 */
import { StrictMode, act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { settle } from './hookHarness'

const HOST_A = 'https://a.example'
const HOST_B = 'https://b.example'

type Write = { method: string; path: string; host: string; body?: unknown }
let shown = HOST_A
let writes: Write[] = []
let pins: Array<{ method: string; path: string; host: string }> = []
let refused: string[] = []
let reads: Array<{ path: string; host: string }> = []
/** Every call the window made, with the host it named (undefined when unpinned). */
let calls: Array<{ method: string; path: string; pinned?: string }> = []
/** A `GET /api/config` whose ordinal is at or past its gate is held instead of answered. */
let configGate = 0
let configReads = 0
let held: Array<{ resolve: (result: unknown) => void; host: string }> = []

const CONFIG_A = { agent: { reasoning_effort: 'low' }, display: { personality: 'pirate' }, terminal: { cwd: '/srv/host-a' } }
const CONFIG_B = { agent: { reasoning_effort: 'low' }, display: { personality: 'noir' }, terminal: { cwd: '/srv/host-b' } }
const configOf = (host: string) => (host === HOST_A ? CONFIG_A : CONFIG_B)

const auxiliaryAnswer = {
  main: { provider: 'openai', model: 'gpt-5' },
  tasks: [{ task: 'background_review', label: 'Background review', provider: '', model: '', reasoning_effort: 'low' }]
}
const catalogAnswer = { providers: [{ slug: 'expensive', name: 'Expensive AI', models: ['gpt-5', 'm1'] }] }

beforeEach(() => {
  setLanguage('en')
  localStorage.clear()
  shown = HOST_A
  writes = []
  pins = []
  refused = []
  reads = []
  calls = []
  configGate = 0
  configReads = 0
  held = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (method: string, path: string, body?: unknown, _timeout?: unknown, pinnedHost?: string) => {
      calls.push({ method, path, pinned: pinnedHost })
      if (pinnedHost !== undefined && pinnedHost !== shown) {
        refused.push(`${method} ${path}`)
        return { ok: false, error: 'That Hermes is no longer shown.' }
      }
      const host = shown
      if (method === 'GET') {
        reads.push({ path, host })
        if (path === '/api/model/auxiliary') return { ok: true, result: auxiliaryAnswer }
        if (path.startsWith('/api/config')) {
          configReads += 1
          if (configGate && configReads >= configGate)
            return { ok: true, result: await new Promise(resolve => held.push({ resolve, host })) as unknown }
          return { ok: true, result: configOf(host) }
        }
        if (path.startsWith('/api/dashboard/plugins/hub')) return { ok: true, result: {} }
        return { ok: true, result: {} }
      }
      pins.push({ method, path, host: pinnedHost ?? shown })
      writes.push({ method, path, host, body })
      if (method === 'PUT' && path.startsWith('/api/config')) return { ok: true, result: {} }
      if (method === 'POST' && path.startsWith('/api/model/set')) {
        const confirmed = (body as { confirm_expensive_model?: boolean } | undefined)?.confirm_expensive_model === true
        if (!confirmed) return { ok: true, result: { confirm_required: true, confirm_message: 'm1 costs a lot on Expensive AI' } }
        return { ok: true, result: null }
      }
      return { ok: true, result: {} }
    },
    rpcOutcome: async () => ({ ok: true, result: catalogAnswer })
  }
})

afterEach(() => {
  document.body.replaceChildren()
})

/** One page per dashboard, as `Shell key={status.url}` draws it: a switch is a fresh root, the old page unmounted. */
async function mountPage(options: { strict?: boolean } = {}) {
  const path = '../src/renderer/src/components/ModelsPage.tsx'
  const { ModelsPage } = (await import(/* @vite-ignore */ path)) as { ModelsPage: unknown }
  const wrap = (page: unknown) => (options.strict ? createElement(StrictMode, null, page as never) : (page as never))
  let root: ReturnType<typeof createRoot> | null = null
  const draw = async (next: string) => {
    if (root) await act(async () => root!.unmount())
    shown = next
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const page = root
    await act(async () =>
      page.render(
        wrap(createElement(ModelsPage as never, { bots: [{ name: 'default', title: 'Default' }], profile: 'default', host: next, onBack: () => undefined }))
      )
    )
    for (let i = 0; i < 6; i++) await settle()
  }
  return { draw }
}

async function mountDialogs() {
  const path = '../src/renderer/src/components/Dialogs.tsx'
  const { DialogHost } = (await import(/* @vite-ignore */ path)) as { DialogHost: unknown }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(createElement(DialogHost as never)))
  return { unmount: () => act(() => root.unmount()) }
}

const text = (host: Node) => host.textContent ?? ''

function bySelector(host: ParentNode, selector: string, needle?: string): HTMLElement {
  const found = [...host.querySelectorAll(selector)].find(el => !needle || (el.textContent ?? '').includes(needle))
  if (!found) throw new Error(`no ${selector}${needle ? ` "${needle}"` : ''}`)
  return found as HTMLElement
}

async function openReasoning() {
  const button = bySelector(document.body, 'button[aria-label="Chat model"]')
  await act(async () => button.click())
  await settle()
  return bySelector(document.body, 'div.reasoning-bars-strip')
}

async function pickChatModel() {
  await act(async () => bySelector(document.body, 'button[aria-label="Chat model"]').click())
  await settle()
  const search = bySelector(document.body, 'input[type="search"]')
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(search, 'm1')
    search.dispatchEvent(new Event('input', { bubbles: true }))
    search.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
  await act(async () => bySelector(document.body, 'button.pick-row', 'm1').click())
  await settle()
}

const configWrites = () => writes.filter(write => write.path.startsWith('/api/config'))
const setPosts = () => writes.filter(write => write.path === '/api/model/set')

describe('Models & providers across a shown-dashboard switch', () => {
  it('does not put the first dashboard config on the one shown after a switch', async () => {
    const { draw } = await mountPage()
    await draw(HOST_A)
    const strip = await openReasoning()
    // Everything already read is a mount read; the save's own read, the next one, holds like a slow host.
    configGate = configReads + 1
    act(() => {
      strip.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(held).toHaveLength(1)
    expect(configWrites()).toHaveLength(0)

    // The window shows another dashboard: the page goes, the held read answers host A's document.
    await draw(HOST_B)
    const first = held[0]!
    held = []
    await act(async () => first.resolve(CONFIG_A))
    await settle()

    // The save that came off the queue is refused, and nothing of host A's config reaches host B.
    expect(refused).toContain('PUT /api/config')
    expect(configWrites()).toHaveLength(0)
    expect(writes.filter(write => write.host === HOST_B && write.method !== 'GET')).toHaveLength(0)
  })

  it('answers nothing to a model confirmation once another dashboard is shown', async () => {
    const dialogs = await mountDialogs()
    try {
      const { draw } = await mountPage()
      await draw(HOST_A)
      await pickChatModel()
      expect(text(document.body)).toContain('m1 costs a lot on Expensive AI')
      expect(setPosts()).toHaveLength(1)
      expect((setPosts()[0]!.body as { confirm_expensive_model?: boolean }).confirm_expensive_model).toBeUndefined()

      // The window shows another dashboard while the confirmation waits.
      await draw(HOST_B)
      await settle()

      // The page's own question went with it, and no confirmed write is sent to host B.
      expect(text(document.body)).not.toContain('m1 costs a lot on Expensive AI')
      expect(setPosts()).toHaveLength(1)
      expect(writes.filter(write => write.host === HOST_B && write.path === '/api/model/set')).toHaveLength(0)
    } finally {
      dialogs.unmount()
    }
  })

  it('still saves on its own dashboard while it stays shown, under StrictMode as the app runs', async () => {
    const dialogs = await mountDialogs()
    try {
      // Dev builds draw the app in StrictMode, whose double mount must not leave the page's own cancel armed.
      const { draw } = await mountPage({ strict: true })
      await draw(HOST_A)
      await pickChatModel()
      await act(async () => bySelector(document.body, 'button.primary', 'OK').click())
      await settle()
      const posts = setPosts()
      expect(posts).toHaveLength(2)
      expect((posts[1]!.body as { confirm_expensive_model?: boolean }).confirm_expensive_model).toBe(true)
      expect(posts.every(post => post.host === HOST_A)).toBe(true)
      expect(pins.filter(pin => pin.path === '/api/model/set').every(pin => pin.host === HOST_A)).toBe(true)
    } finally {
      dialogs.unmount()
    }
  })
})

describe('Fallback models across a shown-dashboard switch', () => {
  it('does not put a fallback save on the dashboard shown after a switch', async () => {
    const path = '../src/renderer/src/components/FallbackModels.tsx'
    const { FallbackModels } = (await import(/* @vite-ignore */ path)) as { FallbackModels: unknown }
    let root: ReturnType<typeof createRoot> | null = null
    const draw = async (next: string) => {
      if (root) await act(async () => root!.unmount())
      shown = next
      const container = document.createElement('div')
      document.body.append(container)
      root = createRoot(container)
      const page = root
      await act(async () => page.render(createElement(FallbackModels as never, { profile: 'default', host: next })))
      for (let i = 0; i < 6; i++) await settle()
    }
    await draw(HOST_A)
    // A fallback picked, so the list differs and Save is offered.
    await act(async () => bySelector(document.body, 'button', 'Add fallback').click())
    await settle()
    await act(async () => bySelector(document.body, 'button[aria-label="Fallback 1"]').click())
    await settle()
    const search = bySelector(document.body, 'input[type="search"]')
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      set.call(search, 'm1')
      search.dispatchEvent(new Event('input', { bubbles: true }))
      search.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    await act(async () => bySelector(document.body, 'button.pick-row', 'm1').click())
    await settle()

    // The save's own read holds, then another dashboard is shown.
    configGate = configReads + 1
    await act(async () => bySelector(document.body, 'button', 'Save fallbacks').click())
    await settle()
    expect(held).toHaveLength(1)
    await draw(HOST_B)
    const first = held[0]!
    held = []
    await act(async () => first.resolve(CONFIG_A))
    await settle()

    expect(refused).toContain('PUT /api/config')
    expect(configWrites()).toHaveLength(0)
    expect(writes.filter(write => write.host === HOST_B && write.method !== 'GET')).toHaveLength(0)
  })
})

describe('Providers across a shown-dashboard switch', () => {
  it('names the dashboard it was drawn for on every provider call', async () => {
    const path = '../src/renderer/src/components/ProvidersSection.tsx'
    const { ProvidersSection } = (await import(/* @vite-ignore */ path)) as { ProvidersSection: unknown }
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        createElement(ProvidersSection as never, {
          profile: 'default',
          profileName: 'Default',
          profiles: ['default'],
          defaultProvider: '',
          catalog: [],
          host: HOST_A,
          onChanged: () => undefined
        })
      )
    )
    for (let i = 0; i < 6; i++) await settle()
    expect(calls.length).toBeGreaterThan(0)
    // No provider call can land on a dashboard shown later: each one names the one it was drawn for.
    expect(calls.filter(call => call.pinned !== HOST_A)).toEqual([])
    expect(refused).toEqual([])
    await act(async () => root.unmount())
  })
})
