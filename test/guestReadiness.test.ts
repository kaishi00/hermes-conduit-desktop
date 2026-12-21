// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ownerClient, useGuestReadiness, type OwnerClient } from '../src/renderer/src/state/guestReadiness'
import { ROOM_DASHBOARD_PROFILES_CAPABILITY, SETUP_PATH } from '../src/renderer/src/state/roomSetup'
import { STATUS_PATH } from '../src/renderer/src/state/plugin'
import { useFrontDialog } from '../src/renderer/src/state/dialogs'
import { renderHook, settle } from './hookHarness'

const bots = [{ id: 'default', name: 'First' }, { id: 'mei', name: 'Mei' }]
const row = { name: 'Sam', mode: 'shared', bots: ['default', 'mei'], id: 'g_sam' }
const ready = (profile: string) => ({
  ok: true, profile, ready: true, needs: [], blockers: [], ceiling: [],
  api_server: { enabled: true, key_set: true, profile_key_set: true, running: true, error: null, address: 'localhost' },
})
const target = (read: (method: string, path: string, body?: unknown) => unknown, host = 'shown', caps: string[] | null = []) =>
  ownerClient(host, (async (method: string, path: string, body?: unknown) => read(method, path, body)) as Parameters<typeof ownerClient>[1], caps ?? undefined)
const ownerPath = '../src/renderer/src/components/OwnerGuests.tsx'
const mounted: (() => void)[] = []
afterEach(() => { for (const close of mounted.splice(0)) close() })

async function show(client: OwnerClient, guest?: typeof row, edit = false) {
  const { ShareWithGuestSheet, GuestsSection } = await import(/* @vite-ignore */ ownerPath)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  mounted.push(() => { act(() => root.unmount()); host.remove() })
  const render = async (list = bots) => {
    await act(async () => {
      root.render(createElement(edit ? GuestsSection : ShareWithGuestSheet, {
        bots: list, bot: bots[1], owner: 'Owner', guest, client, onClose: () => undefined,
      }))
    })
  }
  await render()
  return render
}
const submit = () => document.querySelector<HTMLButtonElement>('button[type=submit]')!
const click = async (selector: string, index = 0) => { await act(async () => document.querySelectorAll<HTMLElement>(selector)[index]!.click()) }

describe('owner readiness', () => {
  it('checks the exact profile including default, and the kept host’s own routing capability', async () => {
    const read = vi.fn((_method: string, path: string) => path === STATUS_PATH
      ? { capabilities: [ROOM_DASHBOARD_PROFILES_CAPABILITY] } : ready(path === SETUP_PATH ? 'default' : 'mei'))
    const far = target(read, 'kept', null)
    expect((await far.setup.state('mei')).ready).toBe(true)
    expect((await far.setup.state('default')).ready).toBe(true)
    expect(read.mock.calls.map(c => c[1])).toEqual([STATUS_PATH, `${SETUP_PATH}?conduit_profile=mei`, SETUP_PATH])
    expect((await target(read).setup.state('mei')).ready).toBe(true)
    expect(read.mock.calls.at(-1)?.[1]).toBe(`${SETUP_PATH}?profile=mei`)
    await expect(target(() => ready('mei')).setup.state('default')).rejects.toThrow()
  })

  it('fails closed on partial, malformed, contradictory, cross-profile and unavailable responses', async () => {
    const ok = ready('mei')
    for (const answer of [null, {}, { ...ok, profile: '' }, ready('Mei'), { ...ok, ready: false }, { ...ok, ok: false },
      { ...ok, error: 'offline' }, { ...ok, blockers: undefined }, { ...ok, blockers: [{}] }, { ...ok, blockers: [{ message: 'blocked' }] },
      { ...ok, needs: [false] }, { ...ok, needs: ['restart'] }, { ...ok, api_server: {} },
      ...['enabled', 'key_set', 'profile_key_set', 'running'].flatMap(key => [false, 1, undefined].map(v => ({ ...ok, api_server: { ...ok.api_server, [key]: v } }))),
      ...['failed', {}, false].map(error => ({ ...ok, api_server: { ...ok.api_server, error } })),
    ]) expect(await target(() => answer).setup.state('mei').then(s => s.ready, () => false)).toBe(false)
  })

  it('rejects a late positive result from an old host, a superseded refresh or a removed profile', async () => {
    const pending: ((value: unknown) => void)[] = []
    const first = target(() => new Promise(resolve => pending.push(resolve)))
    const second = target(() => { throw new Error('offline') }, 'other')
    const hook = renderHook(({ client, ids }: { client: OwnerClient; ids: string[] }) => useGuestReadiness(client, ids, ids), { client: first, ids: ['mei'] })
    mounted.push(hook.unmount)
    let pass!: ReturnType<ReturnType<typeof useGuestReadiness>['check']>
    act(() => { pass = hook.result().check(['mei']) })
    act(() => { void hook.result().check(['mei']) })
    pending[1]!(ready('mei'))
    expect(await pass.then(r => r.status)).toBe('unknown')
    hook.rerender({ client: second, ids: ['mei'] })
    pending[0]!(ready('mei'))
    pending[2]!(ready('mei'))
    await settle()
    expect(hook.result().status('mei')).toBe('unknown')
    hook.rerender({ client: first, ids: ['mei'] })
    hook.rerender({ client: first, ids: [] })
    pending[3]!(ready('mei'))
    await settle()
    expect(hook.result().ready).toBe(false)
  })

  it('checks every selection again, then lets the owner drop a failed bot without losing the draft', async () => {
    let offline = false
    const read = vi.fn((_method: string, path: string) => {
      if (offline && path === SETUP_PATH) throw new Error('offline')
      return ready(path === SETUP_PATH ? 'default' : 'mei')
    })
    const client = target(read)
    const invite = vi.spyOn(client, 'invite').mockRejectedValue(new Error('offline'))
    await show(client)
    const name = document.querySelector<HTMLInputElement>('form input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Sam')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('button[aria-label="Add another bot"]')
    await click('.conduit-select-menu [role=option]', 1)
    read.mockClear()
    offline = true
    await click('button[type=submit]')
    expect(read.mock.calls.map(c => c[1])).toEqual([`${SETUP_PATH}?profile=mei`, SETUP_PATH])
    expect(submit().disabled).toBe(true)
    expect(invite).not.toHaveBeenCalled()
    await click('form .link-row button.danger', 1)
    await click('button[type=submit]')
    expect(invite).toHaveBeenCalledWith('Sam', 'shared', ['mei'], 'Owner', undefined)
  })

  it('does not issue a device link when another owner has changed the grant', async () => {
    const client = target((_method, path) => path.endsWith('/guests')
      ? { guests: [{ ...row, bots: ['default'] }] } : ready(path === SETUP_PATH ? 'default' : 'mei'))
    const invite = vi.spyOn(client, 'invite')
    await show(client, row)
    await click('button[type=submit]')
    expect(invite).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('changed somewhere else')
  })

  it('rechecks every device bot and never silently drops one missing from the roster', async () => {
    let stopped = false
    const read = vi.fn((_method: string, path: string) => path.endsWith('/guests') ? { guests: [row] } : path === SETUP_PATH ? ready('default') : { ...ready('mei'), ready: !stopped })
    const client = target(read)
    const invite = vi.spyOn(client, 'invite')
    const render = await show(client, row)
    expect(submit().disabled).toBe(false)
    read.mockClear()
    stopped = true
    await click('button[type=submit]')
    expect(read.mock.calls.map(c => c[1])).toEqual([expect.stringMatching(/guests$/), SETUP_PATH, `${SETUP_PATH}?profile=mei`])
    expect(submit().disabled).toBe(true)
    stopped = false
    await render(bots.slice(0, 1))
    expect(document.body.textContent).toContain('mei')
    expect(submit().disabled).toBe(true)
    expect(invite).not.toHaveBeenCalled()
  })

  it('retains the draft on a failed recheck, requires explicit tool and interrupt consent, then refreshes', async () => {
    const dialog = renderHook(useFrontDialog, undefined)
    mounted.push(dialog.unmount)
    let up = true
    const writes: unknown[] = []
    const client = target((method, path, body) => {
      if (method === 'POST') {
        writes.push({ path, body })
        up = writes.length === 2
      }
      return up ? ready('mei') : { ...ready('mei'), ready: false, needs: ['restart'], changes: ['ceiling'],
        choices: [{ id: 'web', label: 'Web', lookup: true }], restart: { busy: true } }
    })
    const invite = vi.spyOn(client, 'invite').mockRejectedValue(new Error('offline'))
    await show(client)
    const name = document.querySelector<HTMLInputElement>('form input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Sam')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    up = false
    await click('button[type=submit]')
    expect(invite).not.toHaveBeenCalled()
    expect(name.value).toBe('Sam')
    await click('.guest-readiness [aria-expanded]')
    await click('.setup-choice input')
    expect(writes).toHaveLength(0)
    await click('section button.primary')
    const question = dialog.result()
    expect(question?.title).toContain('Restart the gateway')
    expect(writes).toEqual([{ path: `${SETUP_PATH}?profile=mei`, body: { interrupt: false, ceiling: ['web'] } }])
    expect(submit().disabled).toBe(true)
    await act(async () => { if (question?.kind === 'ask') question.settle(true) })
    expect(writes[1]).toMatchObject({ body: { interrupt: true } })
    expect(submit().disabled).toBe(false)
    await click('button[type=submit]')
    expect(invite).toHaveBeenCalledWith('Sam', 'shared', ['mei'], 'Owner', undefined)
    expect(name.value).toBe('Sam')
  })

  it('keeps a pending grant alive through Escape and sends it once after readiness', async () => {
    let resolve!: (state: unknown) => void
    let wait = false
    const client = target((method, path) => {
      if (method === 'PATCH') return { guest: row }
      if (path.endsWith('/guests')) return { guests: [{ ...row, bots: ['default'] }] }
      if (wait) return new Promise(done => { resolve = done })
      return ready(path === SETUP_PATH ? 'default' : 'mei')
    })
    const update = vi.spyOn(client, 'update')
    await show(client, undefined, true)
    await click('.guest-owner-row')
    wait = true
    await click('input[role=switch]', 1)
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(document.querySelector('.guest-owner-sheet')).not.toBeNull()
    expect(update).not.toHaveBeenCalled()
    await act(async () => resolve(ready('mei')))
    expect(update).toHaveBeenCalledExactlyOnceWith(row.id, { bots: row.bots })
  })

  it('lets the owner replace a missing sole bot without a dead retry action', async () => {
    const render = await show(target((_method, path) => ready(path === SETUP_PATH ? 'default' : 'mei')))
    await render(bots.slice(0, 1))
    expect(document.body.textContent).toContain('No longer available')
    expect(document.querySelector('.guest-readiness button')).toBeNull()
    await click('form .link-row button.danger')
    await click('button[aria-label="Add another bot"]')
    await click('.conduit-select-menu [role=option]', 1)
    expect(document.body.textContent).toContain('Ready to share')
  })

  it('checks only additions at PATCH time; blocked existing bots can still be removed', async () => {
    let shared = ['default']
    let available = true
    const read = vi.fn((method: string, path: string, body?: unknown) => {
      if (method === 'PATCH') {
        shared = (body as { bots: string[] }).bots
        return { guest: { ...row, bots: shared } }
      }
      if (path === SETUP_PATH) throw new Error('offline')
      if (path.startsWith(SETUP_PATH)) return { ...ready('mei'), ready: available, blockers: available ? [] : [{ code: 'yolo', message: 'YOLO mode is on' }] }
      return { guests: [{ ...row, bots: shared }] }
    })
    await show(target(read), undefined, true)
    await click('.guest-owner-row')
    read.mockClear()
    available = false
    await click('input[role=switch]', 1)
    expect(read.mock.calls.map(c => c[1])).toEqual([`${SETUP_PATH}?profile=mei`])
    expect(shared).toEqual(['default'])
    expect(document.body.textContent).toContain('YOLO mode is on')
    available = true
    await click('.guest-readiness button:last-child', 1)
    read.mockClear()
    await click('input[role=switch]', 1)
    expect(shared).toEqual(['default', 'mei'])
    await click('input[role=switch]')
    expect(shared).toEqual(['mei'])
    expect(read.mock.calls.map(c => c[0])).toEqual(['GET', 'PATCH', 'PATCH'])
  })

  it('clears a stale submit-time check failure when a later check succeeds, but keeps an invite refusal', async () => {
    let offline = false
    const read = vi.fn((_method: string, path: string) => {
      if (offline && path.startsWith(SETUP_PATH)) throw new Error('offline')
      return ready(path === SETUP_PATH ? 'default' : 'mei')
    })
    const client = target(read)
    const invite = vi.spyOn(client, 'invite').mockRejectedValue(new Error('invite refused'))
    await show(client)
    const name = document.querySelector<HTMLInputElement>('form input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Sam')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    offline = true
    await click('button[type=submit]')
    expect(document.querySelector('form .error-text')?.textContent).toBe('Could not check sharing')
    expect(invite).not.toHaveBeenCalled()
    offline = false
    await click('.guest-readiness button:last-child')
    expect(document.querySelector('form .error-text')).toBeNull()
    expect(submit().disabled).toBe(false)
    await click('button[type=submit]')
    expect(document.querySelector('form .error-text')?.textContent).toBe('invite refused')
    offline = true
    await click('.guest-readiness button:last-child')
    offline = false
    await click('.guest-readiness button:last-child')
    expect(document.querySelector('form .error-text')?.textContent).toBe('invite refused')
  })

  it('explains recovery when a guest’s only bot is missing and no replacement is ready, apart from new-invite selection', async () => {
    let meiReady = false
    let shared = ['default']
    const read = vi.fn((method: string, path: string, body?: unknown) => {
      if (method === 'PATCH') {
        shared = (body as { bots: string[] }).bots
        return { guest: { ...row, bots: shared } }
      }
      if (path.endsWith('/guests')) return { guests: [{ ...row, bots: shared }] }
      if (path.startsWith(SETUP_PATH)) return { ...ready('mei'), ready: meiReady }
      return ready('default')
    })
    const render = await show(target(read), undefined, true)
    await render([{ id: 'mei', name: 'Mei' }])
    await click('.guest-owner-row')
    const note = () => document.querySelector('.guest-readiness-note')?.textContent ?? ''
    const switches = () => [...document.querySelectorAll<HTMLInputElement>('input[role=switch]')]
    expect(note()).toContain('Set up another bot')
    expect(switches()[0]!.disabled).toBe(true)
    expect(switches()[1]!.disabled).toBe(true)
    expect(document.body.textContent).toContain('Set up')
    meiReady = true
    await click('.guest-readiness button:last-child')
    expect(note()).toBe('')
    expect(switches()[0]!.disabled).toBe(false)
    await click('input[role=switch]', 0)
    expect(shared).toEqual(['default', 'mei'])
    await click('input[role=switch]', 1)
    expect(shared).toEqual(['mei'])
  })

  it('offers a recheck, not setup advice, when a replacement cannot be checked', async () => {
    const read = vi.fn((_method: string, path: string) => {
      if (path.endsWith('/guests')) return { guests: [{ ...row, bots: ['default'] }] }
      throw new Error('offline')
    })
    const render = await show(target(read), undefined, true)
    await render([{ id: 'mei', name: 'Mei' }])
    await click('.guest-owner-row')
    expect(document.body.textContent).toContain('Check again')
    expect(document.querySelector('.guest-readiness-note')).toBeNull()
  })

  it('points to revoking access when a guest’s only bot is missing and the host has no other bot', async () => {
    const read = vi.fn((method: string, path: string) => {
      if (method === 'PATCH') return { guest: { ...row, bots: ['default'] } }
      if (path.endsWith('/guests')) return { guests: [{ ...row, bots: ['default'] }] }
      return ready('default')
    })
    const render = await show(target(read), undefined, true)
    await render([])
    await click('.guest-owner-row')
    expect(document.querySelector('.guest-readiness-note')?.textContent).toContain('revoke this guest’s access')
  })

  it('shows the blocker a switch re-check just found, not the last render’s snapshot', async () => {
    const blocker = 'HERMES_YOLO_MODE is on for this Hermes, so rooms refuse to start.'
    let readyNow = true
    const read = vi.fn((method: string, path: string, body?: unknown) => {
      if (method === 'PATCH') return { guest: { ...row, bots: (body as { bots: string[] }).bots } }
      if (path.endsWith('/guests')) return { guests: [{ ...row, bots: ['default'] }] }
      if (path.startsWith(SETUP_PATH)) return { ...ready(path === SETUP_PATH ? 'default' : 'mei'), ready: readyNow, blockers: readyNow ? [] : [{ code: 'yolo', message: blocker }] }
      return ready('default')
    })
    await show(target(read), undefined, true)
    await click('.guest-owner-row')
    await settle()
    // The sheet's first read said mei was ready; only the switch's re-check finds the blocker.
    expect(document.querySelector('p.error-text')).toBeNull()
    expect(document.querySelectorAll<HTMLInputElement>('input[role=switch]')[1]!.disabled).toBe(false)
    readyNow = false
    await click('input[role=switch]', 1)
    await settle()
    expect(document.querySelector('p.error-text')?.textContent).toBe(blocker)
  })

  it('shows the owner the first safe blocker message when Set up cannot resolve it', async () => {
    const blocker = 'HERMES_YOLO_MODE is on for this Hermes, which turns approvals off for every turn, and rooms refuse that.'
    const blocked = { ...ready('mei'), ready: false, blockers: [
      { code: 'yolo', message: blocker }, { code: 'second', message: 'a later blocker' },
    ] }
    const read = vi.fn((_method: string, path: string) => path === SETUP_PATH ? ready('default') : blocked)
    await show(target(read))
    expect(document.body.textContent).toContain('Not ready to share')
    expect(document.body.textContent).toContain(blocker)
    expect(document.body.textContent).not.toContain('a later blocker')
    expect(submit().disabled).toBe(true)
  })
})
