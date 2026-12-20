// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { GuestsError, guestsClient, guestsCode, guestsMessage, isGuestPrivate, useGuestPrivateSessions, type GuestsHttp } from '../src/renderer/src/state/guests'

const row = (over: Record<string, unknown> = {}) => ({
  id: 'g_mei', name: 'Mei', mode: 'shared', bots: ['furina'], cap_per_day: null, commands: false,
  devices: [{ id: 'd1', name: 'Mei’s iPhone', last_seen: 1_797_600_000 }], usage: { today: { turns: 2 }, month: { turns: 40 } },
  allowed: [{ bot: 'furina', pattern: 'ls *' }], revoked: false, ...over,
})

function recorder(answer: (method: string, path: string, body: unknown) => unknown) {
  const calls: { method: string; path: string; body: unknown; timeoutMs?: number }[] = []
  const http: GuestsHttp = async <T,>(method: string, path: string, body?: unknown, timeoutMs?: number) => {
    calls.push({ method, path, body, timeoutMs })
    return answer(method, path, body) as T
  }
  return { calls, client: guestsClient(http) }
}

// A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
const OWNER_GUESTS = '../src/renderer/src/components/OwnerGuests.tsx'
const owner = async () => (await import(/* @vite-ignore */ OWNER_GUESTS)) as {
  useOwnerGuests: (client: unknown) => { guests: { commands: boolean }[]; errors: Record<string, string>; load: () => Promise<void>; setCommands: (id: string, on: boolean) => Promise<void> }
  GuestSheet: unknown
}

describe('guests client', () => {
  it('an invite shows the plugin’s https link, else its conduit:// one', async () => {
    let answer: Record<string, unknown> = { url: 'conduit://guest#abc', invite: { id: 'inv1', name: 'Mei', expires_at: 1 } }
    const { client } = recorder(() => answer)
    expect((await client.invite('Mei', 'shared', ['furina'], null)).url).toBe('conduit://guest#abc')
    answer = { ...answer, link: 'https://example.com/join#abc' }
    expect((await client.invite('Mei', 'shared', ['furina'], null)).url).toBe('conduit://guest#abc')
  })

  it('client requests and parses every route', async () => {
    const { calls, client } = recorder((method, path) => {
      if (method === 'GET' && path.endsWith('/guests')) return { guests: [row(), row({ id: 'g_x', revoked: true })], private_sessions: ['s_private'] }
      if (path.endsWith('/invites')) return { url: 'conduit://guest#abc', link: 'https://hermesconduit.app/join#abc', invite: { id: 'inv1', name: 'Mei', expires_at: 1_797_686_400 } }
      if (path.includes('chat-authors')) return { c1: { name: 'Mei' }, c2: {} }
      if (method === 'PATCH' || path.includes('/allowed')) return { guest: row({ commands: true }) }
      return { ok: true }
    })
    const list = await client.list()
    expect(list.guests[0]).toMatchObject({ id: 'g_mei', commands: false, turnsToday: 2, turnsThisMonth: 40, capPerDay: null })
    expect(list.guests[0]!.devices[0]).toEqual({ id: 'd1', name: 'Mei’s iPhone', lastSeen: 1_797_600_000 })
    expect([...list.privateSessions]).toEqual(['s_private'])
    expect(await client.invite('Mei', 'private', ['furina'], 'Eric')).toEqual({ url: 'https://hermesconduit.app/join#abc', id: 'inv1', name: 'Mei', expiresAt: 1_797_686_400 })
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { name: 'Mei', mode: 'private', bots: ['furina'], owner: 'Eric' }, timeoutMs: 55_000 })
    await client.invite('Mei', 'shared', ['furina'], null, 'g_mei')
    expect(calls.at(-1)!.body).toEqual({ name: 'Mei', mode: 'shared', bots: ['furina'], guest_id: 'g_mei' })
    expect([...(await client.chatAuthors(['c2', 'c1', 'c1']))]).toEqual([['c1', 'Mei']])
    expect(calls.at(-1)!.path).toBe('/api/plugins/conduit_push/guests/chat-authors?ids=c1%2Cc2')
    expect((await client.update('g_mei', { commands: true, capPerDay: null })).commands).toBe(true)
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: '/api/plugins/conduit_push/guests/g_mei', body: { commands: true, cap_per_day: null } })
    await client.clearAllowed('g_mei', { bot: 'furina', pattern: 'ls *' })
    expect(calls.at(-1)!.path).toBe('/api/plugins/conduit_push/guests/g_mei/allowed?bot=furina&pattern=ls%20*')
    await client.revoke('g_mei', true)
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/plugins/conduit_push/guests/g_mei?delete_chats=1', timeoutMs: 55_000 })
    await client.removeDevice('g_mei', 'd1')
    expect(calls.at(-1)!.path).toBe('/api/plugins/conduit_push/guests/g_mei/devices/d1')
    await expect(client.revoke('../x', false)).rejects.toThrow(GuestsError)
  })

  it('client maps error codes', async () => {
    const { client } = recorder(() => { throw new Error("run_still_going: The guest's reply is still stopping") })
    const error = await client.revoke('g_mei', false).catch((e) => e)
    expect(guestsCode(error)).toBe('run_still_going')
    expect(guestsMessage(error, 'Mei')).toBe("Mei's reply is still stopping. Try again in a moment.")
    expect(guestsMessage(new GuestsError('too_many_invites'))).toBe("You've made too many invites. Wait for one to be used or to expire.")
    expect(guestsMessage(new GuestsError('something_new'))).toBe("Hermes couldn't change this guest. Try again.")
    expect(guestsMessage(new Error('HTTP 502'))).toBe('HTTP 502')
  })

  it("private sessions are read again while the window stays open", async () => {
    vi.useFakeTimers()
    try {
      let reads = 0
      const http: GuestsHttp = async <T,>() => {
        reads += 1
        return { guests: [], private_sessions: reads > 1 ? ['s_new'] : [] } as T
      }
      const hook = renderHook(() => useGuestPrivateSessions(true, 'h', http), undefined)
      await vi.advanceTimersByTimeAsync(0)
      expect(hook.result().has('s_new')).toBe(false)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(hook.result().has('s_new')).toBe(true)
      hook.unmount()
    } finally { vi.useRealTimers() }
  })

  it('private sessions left out of the chat list', () => {
    const hidden = new Set(['s_private'])
    expect(isGuestPrivate(['s_other', 's_private'], hidden)).toBe(true)
    expect(isGuestPrivate(['s_other', undefined], hidden)).toBe(false)
    expect(isGuestPrivate(['s_private'], new Set())).toBe(false)
  })
})

describe('owner guests', () => {
  it('commands switch is off by default and patches', async () => {
    const { useOwnerGuests, GuestSheet } = await owner()
    const { calls, client } = recorder((method) => (method === 'GET' ? { guests: [row()] } : { guest: row({ commands: true }) }))
    const hook = renderHook(() => useOwnerGuests(client), undefined)
    await hook.result().load()
    await settle()
    expect(hook.result().guests[0]!.commands).toBe(false)
    const root = createRoot(document.createElement('div'))
    await act(async () => { root.render(createElement(GuestSheet as never, { guest: hook.result().guests[0], bots: [{ id: 'furina', name: 'Furina' }], owner: 'Eric', model: hook.result(), onClose: () => {} })) })
    const commands = document.querySelector('.guest-owner-group input[role="switch"]') as HTMLInputElement
    expect(commands.checked).toBe(false)
    expect(commands.closest('label')?.textContent).toContain('Can run commands and schedule jobs')
    expect(document.querySelector('.guest-owner-group')?.textContent).toContain("Lets Mei's turns use the terminal")
    act(() => root.unmount())
    await hook.result().setCommands('g_mei', true)
    await settle()
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', body: { commands: true } })
    expect(hook.result().guests[0]!.commands).toBe(true)
    hook.unmount()
  })

  it('commands switch reverts when the patch fails', async () => {
    const { useOwnerGuests } = await owner()
    const { client } = recorder((method) => {
      if (method === 'GET') return { guests: [row()] }
      throw new Error('storage_unavailable: The guests files on this host can’t be written')
    })
    const hook = renderHook(() => useOwnerGuests(client), undefined)
    await hook.result().load()
    await settle()
    await hook.result().setCommands('g_mei', true)
    await settle()
    expect(hook.result().guests[0]!.commands).toBe(false)
    expect(hook.result().errors.g_mei).toBe("Hermes couldn't change this guest. Try again.")
    hook.unmount()
  })

  it("a failed change doesn't undo another that the plugin took", async () => {
    const mod = await owner() as unknown as { useOwnerGuests: (c: unknown) => {
      load: () => Promise<void>; setName: (id: string, name: string) => Promise<void>; setCommands: (id: string, on: boolean) => Promise<void>
      guests: { name: string; commands: boolean }[]; errors: Record<string, string> } }
    const { client } = recorder((method, _path, body) => {
      if (method === 'GET') return { guests: [row()] }
      if ((body as { name?: string }).name) return new Promise((_, reject) => setTimeout(() => reject(new Error('unavailable: no')), 50))
      return { guest: row({ commands: true }) }
    })
    const hook = renderHook(() => mod.useOwnerGuests(client), undefined)
    await hook.result().load()
    await settle()
    const naming = hook.result().setName('g_mei', 'Mia')
    await settle()
    const switching = hook.result().setCommands('g_mei', true)
    await Promise.all([naming, switching])
    await settle()
    expect(hook.result().guests[0]!.commands).toBe(true)
    expect(hook.result().guests[0]!.name).toBe('Mei')
    expect(hook.result().errors.g_mei).toBeTruthy()
    hook.unmount()
  })

  it('revoke run_still_going shows try again, and revoke sends delete private chats', async () => {
    const mod = await owner() as unknown as { useOwnerGuests: (c: unknown) => { load: () => Promise<void>; revoke: (id: string, del: boolean) => Promise<boolean>; stillStopping: Record<string, string>; guests: unknown[] } }
    let refuse = true
    const { calls, client } = recorder((method) => {
      if (method === 'GET') return { guests: [row()] }
      if (refuse) throw new Error('run_still_going: still stopping')
      return { ok: true }
    })
    const hook = renderHook(() => mod.useOwnerGuests(client), undefined)
    await hook.result().load()
    await settle()
    expect(await hook.result().revoke('g_mei', true)).toBe(false)
    await settle()
    expect(hook.result().stillStopping.g_mei).toBe("Mei's reply is still stopping. Try again in a moment.")
    refuse = false
    expect(await hook.result().revoke('g_mei', true)).toBe(true)
    await settle()
    expect(calls.at(-1)!.path).toContain('delete_chats=1')
    expect(hook.result().guests).toEqual([])
    hook.unmount()
  })

  it('try again on a device removal still stopping removes the device again, not the guest', async () => {
    const mod = await owner() as unknown as { useOwnerGuests: (c: unknown) => {
      load: () => Promise<void>; removeDevice: (id: string, device: string) => Promise<boolean>; stopAgain: (id: string) => Promise<boolean>
      stillStopping: Record<string, string>; guests: { devices: unknown[] }[] } }
    let refuse = true
    const { calls, client } = recorder((method) => {
      if (method === 'GET') return { guests: [row()] }
      if (refuse) throw new Error('run_still_going: still stopping')
      return { ok: true }
    })
    const hook = renderHook(() => mod.useOwnerGuests(client), undefined)
    await hook.result().load()
    await settle()
    expect(await hook.result().removeDevice('g_mei', 'd1')).toBe(false)
    await settle()
    expect(hook.result().stillStopping.g_mei).toBeTruthy()
    refuse = false
    expect(await hook.result().stopAgain('g_mei')).toBe(true)
    await settle()
    expect(calls.at(-1)!.method).toBe('DELETE')
    expect(calls.at(-1)!.path).toBe('/api/plugins/conduit_push/guests/g_mei/devices/d1')
    expect(hook.result().guests).toHaveLength(1)
    expect(hook.result().guests[0]!.devices).toEqual([])
    expect(hook.result().stillStopping.g_mei).toBeFalsy()
    hook.unmount()
  })
})