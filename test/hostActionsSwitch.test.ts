// @vitest-environment happy-dom
/**
 * Settings > Hermes across a shown-dashboard switch (issue 1359, audit Desktop-031 leftover).
 *
 * The page's Update Hermes and Restart Gateway confirmations are asked with the page's own
 * AbortController, so they close when the page unmounts on a switch, and no late answer exists
 * (the `signal` option of `state/dialogs.ts`, as #1241/#1295/#1322). The stand-in for main routes an
 * unpinned call to whichever dashboard is shown, as main/index.ts does.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { settle } from './hookHarness'

const HOST_A = 'https://a.example'
const HOST_B = 'https://b.example'

type Call = { method: string; path: string; host: string; pinned?: string }

let shown = HOST_A
let calls: Call[] = []
let posts: Call[] = []
let pid = 100
let heldChecks: Array<{ resolve: (v: unknown) => void }> = []
let holdCheck = false
let checkAnswer: Record<string, unknown> = {}

const CHECK_UP_TO_DATE = { update_available: false, can_apply: true, behind: 0, current_version: '0.23.6', install_method: 'pip' }
const CHECK_AHEAD = { update_available: true, can_apply: true, behind: 3, current_version: '0.23.6', source_version: '0.24.0', install_method: 'pip', commits: [] }

beforeEach(() => {
  setLanguage('en')
  localStorage.clear()
  shown = HOST_A
  calls = []
  posts = []
  pid = 100
  heldChecks = []
  holdCheck = false
  checkAnswer = CHECK_UP_TO_DATE
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (method: string, path: string, _body?: unknown, _timeout?: unknown, pinnedHost?: string) => {
      const host = pinnedHost !== undefined && pinnedHost !== shown ? 'REFUSED' : shown
      calls.push({ method, path, host, pinned: pinnedHost })
      if (pinnedHost !== undefined && pinnedHost !== shown) return { ok: false, error: 'That Hermes is no longer shown.' }
      if (method !== 'GET') posts.push({ method, path, host })
      if (path.startsWith('/api/hermes/update/check')) {
        if (holdCheck && shown === HOST_B) return { ok: true, result: await new Promise(resolve => heldChecks.push({ resolve })) }
        return { ok: true, result: checkAnswer }
      }
      if (path === '/api/status') return { ok: true, result: { gateway_running: true, gateway_state: 'running', gateway_pid: pid, gateway_shared_with: [] } }
      if (path === '/api/gateway/restart') {
        pid = 200
        return { ok: true, result: {} }
      }
      if (path.startsWith('/api/actions/')) return { ok: true, result: { running: false, exit_code: 0, lines: [] } }
      if (path.startsWith('/api/plugins')) return { ok: false, error: 'no plugin', code: 404 }
      return { ok: true, result: {} }
    },
    rpcOutcome: async () => ({ ok: true, result: {} }),
    httpCancel: () => {},
    reconnect: async () => {}
  }
})

afterEach(() => {
  document.body.replaceChildren()
})

const text = (host: Node) => host.textContent ?? ''

function bySelector(host: ParentNode, selector: string, needle?: string): HTMLElement {
  const found = [...host.querySelectorAll(selector)].find(el => !needle || (el.textContent ?? '').includes(needle))
  if (!found) throw new Error(`no ${selector}${needle ? ` "${needle}"` : ''}`)
  return found as HTMLElement
}

/** Fresh module instances per test: hostActions' module state (current/runs) must start empty. */
async function importFresh() {
  const { vi } = await import('vitest')
  vi.resetModules()
  // Paths in variables: a literal .tsx import fails typecheck in this node project (TS6142), a literal .ts one needs allowImportingTsExtensions.
  const pagePath = '../src/renderer/src/components/HostActions.tsx'
  const dialogsPath = '../src/renderer/src/components/Dialogs.tsx'
  const actionsPath = '../src/renderer/src/state/hostActions.ts'
  const profilesPath = '../src/renderer/src/state/dashboardProfile.ts'
  const ha = await import(/* @vite-ignore */ pagePath)
  const dg = await import(/* @vite-ignore */ dialogsPath)
  const actions = await import(/* @vite-ignore */ actionsPath)
  const profiles = await import(/* @vite-ignore */ profilesPath)
  return { HostActions: ha.HostActions, DialogHost: dg.DialogHost, actions, profiles }
}

/** DialogHost outside the Shell, as main.tsx mounts it: it survives the page's unmount. */
function mountDialogs(DialogHost: unknown) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(createElement(DialogHost as never)))
  return { container, unmount: () => act(() => root.unmount()) }
}

/** One Settings page per dashboard, as Shell key={status.url} draws it: a switch is a fresh root. */
async function mountPage(HostActions: unknown) {
  let root: ReturnType<typeof createRoot> | null = null
  let container = document.createElement('div')
  const draw = async (next: string) => {
    if (root) await act(async () => root!.unmount())
    shown = next
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    // Settings draws this page's dt/dd fragments inside a <dl>; the repo's global axe teardown enforces it.
    await act(async () => root!.render(createElement('dl', null, createElement(HostActions as never, { host: next, connected: true }))))
    for (let i = 0; i < 8; i++) await settle()
  }
  return { draw, containerOf: () => container }
}

const restartPosts = () => posts.filter(c => c.path === '/api/gateway/restart')
const updatePosts = () => posts.filter(c => c.path === '/api/hermes/update')

async function openRestartConfirmation(page: { containerOf: () => HTMLElement }) {
  await act(async () => {
    bySelector(page.containerOf(), 'button', 'Restart Gateway').click()
    await settle()
  })
}

describe('a Settings > Hermes confirmation across a shown-dashboard switch (#1359)', () => {
  it('goes with the page on the switch, so nothing is answered late and the shown host keeps its panel', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = await mountPage(m.HostActions)

    m.profiles.setDashboardProfilesHost(HOST_A)
    await page.draw(HOST_A)
    expect(text(page.containerOf())).toContain('up to date')
    await openRestartConfirmation(page)
    expect(text(dialogs.container)).toContain('Restart the gateway?')

    // The user switches the shown dashboard. The page remounts for B; the dialog dies with A's page.
    m.profiles.setDashboardProfilesHost(HOST_B)
    await page.draw(HOST_B)
    expect(text(page.containerOf())).toContain('up to date')
    expect(m.actions.hostActionsNow()).toMatchObject({ host: HOST_B, update: { kind: 'checked' } })
    expect(text(dialogs.container)).not.toContain('Restart the gateway?')

    // Nothing was answered late: no restart reached any host, and B's panel is untouched.
    for (let i = 0; i < 6; i++) await settle()
    expect(restartPosts()).toHaveLength(0)
    expect(m.actions.hostActionsNow()).toMatchObject({ host: HOST_B, update: { kind: 'checked' } })
    expect(text(page.containerOf())).toContain('0.23.6')
    expect(page.containerOf().querySelectorAll('.host-status')).toHaveLength(1)
    dialogs.unmount()
  }, 20_000)

  it('keeps the shown host update check that was in flight when the update confirmation outlived its page', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = await mountPage(m.HostActions)

    // A is shown with an update available: the Update button renders and asks its confirmation.
    checkAnswer = CHECK_AHEAD
    m.profiles.setDashboardProfilesHost(HOST_A)
    await page.draw(HOST_A)
    const updateButton = [...page.containerOf().querySelectorAll('button')].find(el => (el.textContent ?? '').includes('Update Hermes'))
    expect(updateButton).toBeTruthy()
    await act(async () => {
      updateButton!.click()
      await settle()
    })
    expect(text(dialogs.container)).toContain('Update Hermes on your host?')

    // Switch to B mid-confirmation; B's auto-check is held in flight. The confirmation goes with A's page.
    checkAnswer = CHECK_UP_TO_DATE
    holdCheck = true
    m.profiles.setDashboardProfilesHost(HOST_B)
    await page.draw(HOST_B)
    expect(text(page.containerOf())).toContain('Checking for updates…')
    expect(m.actions.hostActionsNow()).toMatchObject({ host: HOST_B, update: { kind: 'checking' } })
    expect(text(dialogs.container)).not.toContain('Update Hermes on your host?')
    expect(updatePosts()).toHaveLength(0)

    // B's held check answers: it lands on B, which is still the dashboard shown.
    await act(async () => {
      const pending = heldChecks.splice(0)
      for (const h of pending) h.resolve(CHECK_UP_TO_DATE)
      for (let i = 0; i < 10; i++) await settle()
    })
    expect(updatePosts()).toHaveLength(0)
    expect(m.actions.hostActionsNow()).toMatchObject({ host: HOST_B, update: { kind: 'checked' }, version: '0.23.6' })
    expect(text(page.containerOf())).toContain('up to date')
    expect(page.containerOf().querySelectorAll('.host-status')).toHaveLength(1)
    dialogs.unmount()
  }, 30_000)

  it('control: with no switch the confirmation still restarts the gateway here', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = await mountPage(m.HostActions)

    m.profiles.setDashboardProfilesHost(HOST_A)
    await page.draw(HOST_A)
    await openRestartConfirmation(page)
    await act(async () => {
      bySelector(dialogs.container, 'button.primary', 'Restart Gateway').click()
      await settle()
    })
    // runRestart polls every 1500 ms; the stand-in flips the gateway pid once the restart POST lands.
    for (let i = 0; i < 60 && m.actions.hostActionsNow().restart.kind !== 'restarted'; i++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      await settle()
    }
    expect(restartPosts()).toHaveLength(1)
    expect(restartPosts()[0].host).toBe(HOST_A)
    expect(m.actions.hostActionsNow()).toMatchObject({ host: HOST_A, restart: { kind: 'restarted' } })
    expect(text(page.containerOf())).toContain('Gateway restarted')
    dialogs.unmount()
  }, 30_000)
})
