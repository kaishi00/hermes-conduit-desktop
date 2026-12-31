// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useLayoutEffect } from 'react'
import { renderHook, settle } from './hookHarness'
import type { GatewayEventMessage } from '../src/shared/ipc'

const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: (...args: unknown[]) => http(...args) } }))

import { WAITING_CHANGED } from '../src/renderer/src/state/lockAnswer'
import { resetNeedsYou } from '../src/renderer/src/state/needsYou'
import { useWaiting } from '../src/renderer/src/state/useNeedsYou'

const names = ['alpha', 'beta']
const approval = (id: string, session = 'live-a') => ({ id, kind: 'approval', session_ids: [session], title: 'Chat', summary: 'Approve command', questions: 0, at: 10 })
const question = (id: string) => ({ id, kind: 'question', session_ids: ['live-q'], title: 'Chat', summary: 'Choose', questions: 1, at: 10 })
const listed = (...waiting: unknown[]) => ({ ok: true, waiting })
const profile = (url: string) => new URL(url, 'https://synthetic.invalid').searchParams.get('profile')
const deferred = () => {
  let resolve!: (body: unknown) => void
  const promise = new Promise<unknown>(r => { resolve = r })
  return { promise, resolve }
}
let listener: (event: GatewayEventMessage) => void

const event = async (type: string, replayed = false) => {
  await act(async () => listener({ type, session_id: 'live-a', payload: { prompt_id: 'exact-a' }, replayed }))
  await settle()
}
const changed = async () => {
  await act(async () => void window.dispatchEvent(new Event(WAITING_CHANGED)))
  await settle()
}
const ids = (rows: { id: string }[]) => rows.map(row => row.id).sort()
const rowIds = (hook: { result(): { rows: { id: string }[] } }) => ids(hook.result().rows)

beforeEach(() => {
  resetNeedsYou()
  vi.useFakeTimers()
  http.mockReset()
  ;(window as unknown as { conduit: unknown }).conduit = {
    onEvent: (fn: typeof listener) => { listener = fn; return () => undefined },
    onChatGone: () => () => undefined
  }
})
afterEach(() => vi.useRealTimers())

describe('authoritative Needs you refresh after a prompt settles', () => {
  it('reads on live approval and clarify settlement without waiting for the next turn or poll', async () => {
    http.mockResolvedValue(listed(approval('a')))
    const hook = renderHook(() => useWaiting(true, ['alpha']), undefined)
    await settle()
    expect(rowIds(hook)).toEqual(['a'])
    http.mockResolvedValue(listed())
    await event('approval.settled')
    expect(http.mock.calls.length).toBe(2)
    expect(rowIds(hook)).toEqual([])
    http.mockResolvedValue(listed(question('q')))
    await event('clarify.settled')
    expect(http.mock.calls.length).toBe(3)
    expect(rowIds(hook)).toEqual(['q'])
    hook.unmount()
  })

  it('does not read for replayed settlements or unrelated events', async () => {
    http.mockResolvedValue(listed(approval('a')))
    const hook = renderHook(() => useWaiting(true, ['alpha']), undefined)
    await settle()
    await event('approval.settled', true)
    await event('clarify.settled', true)
    await event('approval.request')
    await event('tool.complete')
    expect(http.mock.calls.length).toBe(1)
    expect(rowIds(hook)).toEqual(['a'])
    hook.unmount()
  })

  it('publishes accepted approval removal before an unrelated profile answers', async () => {
    http.mockImplementation(async (_method: string, url: string) => profile(url) === 'alpha' ? listed(approval('a'), question('q')) : listed(approval('b', 'live-b')))
    const hook = renderHook(() => useWaiting(true, names), undefined)
    await settle()
    expect(rowIds(hook)).toEqual(['a','b','q'])
    const slow = deferred()
    http.mockImplementation((_method: string, url: string) => profile(url) === 'alpha' ? Promise.resolve(listed(question('q'))) : slow.promise)
    // The existing trigger reproduces the all-profile blocking separately from settlement handling.
    await changed()
    expect(rowIds(hook)).toEqual(['b','q'])
    await act(async () => slow.resolve(listed(approval('b', 'live-b'))))
    await settle()
    expect(rowIds(hook)).toEqual(['b','q'])
    hook.unmount()
  })

  it('preserves a pending approval on a failed or malformed list response', async () => {
    http.mockResolvedValue(listed(approval('a')))
    const hook = renderHook(() => useWaiting(true, ['alpha']), undefined)
    await settle()
    http.mockRejectedValue(new Error('503'))
    await changed()
    expect(rowIds(hook)).toEqual(['a'])
    for (const body of [{ ok: false, message: 'unavailable' }, { waiting: null }, { waiting: [null] }, { waiting: [{ kind: 'approval' }] }, { ok: 'false', waiting: [] }, { waiting: [{ id: 'x', kind: 'unknown' }] }, { waiting: [{ id: 'x', kind: 'workstream', work: ' ' }] }]) {
      http.mockResolvedValue(body)
      await changed()
      expect(rowIds(hook)).toEqual(['a'])
    }
    hook.unmount()
  })

  it('coalesces simultaneous terminal events but keeps a still-listed approval until the host actually drops it', async () => {
    http.mockResolvedValue(listed(approval('a')))
    const hook = renderHook(() => useWaiting(true, ['alpha']), undefined)
    await settle()
    await act(async () => {
      listener({ type: 'approval.settled', session_id: 'live-a', payload: { prompt_id: 'older' } })
      listener({ type: 'approval.settled', session_id: 'live-a', payload: { prompt_id: 'other' } })
    })
    await settle()
    expect(http.mock.calls.length).toBe(2)
    // The host can still be processing the decision, or its listed approval is a different one in the same session.
    expect(rowIds(hook)).toEqual(['a'])
    http.mockResolvedValue(listed(approval('new-pending')))
    await event('approval.settled')
    expect(rowIds(hook)).toEqual(['new-pending'])
    hook.unmount()
  })

  it('cannot publish a queued earlier removal when a newer same-session approval arrives in the same React batch', async () => {
    http.mockResolvedValue(listed(approval('a')))
    const commits: string[][] = []
    const hook = renderHook(() => {
      const value = useWaiting(true, ['alpha'])
      useLayoutEffect(() => { commits.push(ids(value.rows)) }, [value.rows])
      return value
    }, undefined)
    await settle()
    expect(rowIds(hook)).toEqual(['a'])
    const earlier = deferred()
    const newer = deferred()
    http.mockImplementationOnce(() => earlier.promise).mockImplementationOnce(() => newer.promise)
    await changed()
    await event('approval.settled')
    commits.length = 0
    await act(async () => {
      earlier.resolve(listed())
      newer.resolve(listed(approval('replacement')))
    })
    await settle()
    expect(rowIds(hook)).toEqual(['replacement'])
    expect(commits).not.toContainEqual([])
    hook.unmount()
  })

  it('publishes the last accepted cache after a later failed alpha read even while both beta reads are held', async () => {
    http.mockImplementation(async (_method: string, url: string) => profile(url) === 'alpha' ? listed(approval('old')) : listed(approval('b')))
    const hook = renderHook(() => useWaiting(true, names), undefined)
    try {
      await settle()
      expect(rowIds(hook)).toEqual(['b', 'old'])
      const firstAlpha = deferred(), secondAlpha = deferred(), firstBeta = deferred(), secondBeta = deferred()
      let alpha = 0, beta = 0
      http.mockImplementation((_method: string, url: string) => profile(url) === 'alpha'
        ? (++alpha === 1 ? firstAlpha.promise : secondAlpha.promise)
        : (++beta === 1 ? firstBeta.promise : secondBeta.promise))
      await changed()
      await changed()
      await act(async () => {
        firstAlpha.resolve(listed(approval('new')))
        secondAlpha.resolve({ok: false, waiting: []})
      })
      await settle()
      expect(rowIds(hook)).toEqual(['b', 'new'])
      await act(async () => {
        firstBeta.resolve(listed(approval('b')))
        secondBeta.resolve(listed(approval('b')))
      })
      await settle()
      expect(rowIds(hook)).toEqual(['b', 'new'])
    } finally { hook.unmount() }
  })

  it('does not accept an older alpha success arriving after a newer failure already landed', async () => {
    http.mockResolvedValue(listed(approval('old')))
    const hook = renderHook(() => useWaiting(true, ['alpha']), undefined)
    try {
      await settle()
      const earlier = deferred(), later = deferred()
      http.mockImplementationOnce(() => earlier.promise).mockImplementationOnce(() => later.promise)
      await changed()
      await changed()
      await act(async () => later.resolve({ok: false, waiting: []})); await settle()
      await act(async () => earlier.resolve(listed(approval('stale')))); await settle()
      expect(rowIds(hook)).toEqual(['old'])
    } finally { hook.unmount() }
  })

  it('preserves the next approval in the same session and prevents an older response from resurrecting the old one', async () => {
    http.mockResolvedValue(listed(approval('a')))
    const hook = renderHook(() => useWaiting(true, ['alpha']), undefined)
    await settle()
    const old = deferred()
    http.mockImplementationOnce(() => old.promise)
    await changed()
    http.mockResolvedValue(listed(approval('replacement')))
    await event('approval.settled')
    expect(rowIds(hook)).toEqual(['replacement'])
    await act(async () => old.resolve(listed(approval('a'))))
    await settle()
    expect(rowIds(hook)).toEqual(['replacement'])
    hook.unmount()
  })

  it('discards a previous account/host response after scope replacement and pins each read to its own host', async () => {
    const old = deferred()
    http.mockImplementationOnce(() => old.promise)
    const hook = renderHook(({host, account}: {host: string; account: string}) => useWaiting(true, ['alpha'], host, account), {host: 'https://a.invalid', account: 'a'})
    await settle()
    http.mockResolvedValue(listed(approval('new')))
    hook.rerender({host: 'https://b.invalid', account: 'b'})
    await settle()
    expect(rowIds(hook)).toEqual(['new'])
    expect(http.mock.calls.map(call => call[5])).toEqual(['https://a.invalid','https://b.invalid'])
    await act(async () => old.resolve(listed(approval('old'))))
    await settle()
    expect(rowIds(hook)).toEqual(['new'])
    hook.unmount()
  })

  it('keeps an unrelated profile’s approval even when its id and session collide', async () => {
    http.mockResolvedValue(listed(approval('same')))
    const hook = renderHook(() => useWaiting(true, names), undefined)
    await settle()
    expect(hook.result().rows.map(row => row.profile).sort()).toEqual(names)
    const slow = deferred()
    http.mockImplementation((_method: string, url: string) => profile(url) === 'alpha' ? Promise.resolve(listed()) : slow.promise)
    await event('approval.settled')
    expect(hook.result().rows.map(row => row.profile)).toEqual(['beta'])
    await act(async () => slow.resolve(listed(approval('same'))))
    await settle()
    expect(hook.result().rows.map(row => row.profile)).toEqual(['beta'])
    hook.unmount()
  })

  it('never republishes the earlier account’s rows in an A → B → A scope change with neither new read resolved', async () => {
    http.mockResolvedValue(listed(approval('earlier')))
    const hook = renderHook(({account}: {account: string}) => useWaiting(true, ['alpha'], 'https://host.invalid', account), {account: 'a'})
    await settle()
    expect(rowIds(hook)).toEqual(['earlier'])
    const second = deferred()
    const third = deferred()
    http.mockImplementationOnce(() => second.promise).mockImplementationOnce(() => third.promise)
    hook.rerender({account: 'b'})
    await settle()
    expect(rowIds(hook)).toEqual([])
    hook.rerender({account: 'a'})
    await settle()
    expect(rowIds(hook)).toEqual([])
    await act(async () => second.resolve(listed(approval('other'))))
    await settle()
    expect(rowIds(hook)).toEqual([])
    await act(async () => third.resolve(listed(approval('fresh'))))
    await settle()
    expect(rowIds(hook)).toEqual(['fresh'])
    hook.unmount()
  })

  it('does not republish old profile rows when a removed profile returns or a disconnected read resolves', async () => {
    const old = deferred()
    http.mockImplementationOnce(() => old.promise)
    const hook = renderHook(({connected, profiles}: {connected: boolean; profiles: string[]}) => useWaiting(connected, profiles), {connected: true, profiles: ['alpha']})
    await settle()
    http.mockResolvedValue(listed())
    hook.rerender({connected: true, profiles: ['beta']})
    await settle()
    hook.rerender({connected: false, profiles: ['alpha']})
    await settle()
    await act(async () => old.resolve(listed(approval('old'))))
    await settle()
    expect(rowIds(hook)).toEqual([])
    hook.rerender({connected: true, profiles: ['alpha']})
    await settle()
    expect(rowIds(hook)).toEqual([])
    hook.unmount()
  })
})
