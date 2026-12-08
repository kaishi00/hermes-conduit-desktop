// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import {
  LAUNCH_READ_ATTEMPTS,
  LAUNCH_RETRY_MS,
  loadOrders,
  prefsPath,
  SYNC_KEY,
  usePinnedOrder
} from '../src/renderer/src/state/pinnedOrder'
import type { ChatRow } from '../src/renderer/src/state/chats'

const pin = (id: string, profile = 'coder'): ChatRow => ({ id, title: id, pinned: true, profile })
const answer = (ids: string[]) => ({ values: { [SYNC_KEY]: { value: ids } } })

/** A GET whose answer is held until the test lets it land. */
function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

describe('a launch read that fails or is dropped (issue 1454)', () => {
  const host = 'https://hermes.example.com'
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.useRealTimers())

  it('asks a failed launch read again and takes that answer', async () => {
    vi.useFakeTimers()
    const a = pin('a')
    const b = pin('b')
    const c = pin('c')
    const second = held<unknown>()
    let gets = 0
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method !== 'GET' ? Promise.resolve({}) : ++gets === 1 ? Promise.reject(new Error('offline')) : second.promise
    )
    const list = renderHook(() => usePinnedOrder(host, [a, b, c], http), undefined)
    expect(gets).toBe(1)

    // The read failed; the local order must not stand in for the rest of the launch.
    await settle()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LAUNCH_RETRY_MS)
    })
    expect(gets).toBe(2)
    expect(http).toHaveBeenLastCalledWith('GET', prefsPath('coder'))

    second.resolve(answer(['c', 'b', 'a']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['c', 'b', 'a'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'b', 'a'])
    list.unmount()
  })

  it('stops asking after the last failed read, so a host that is down is not hammered', async () => {
    vi.useFakeTimers()
    let gets = 0
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method !== 'GET' ? Promise.resolve({}) : (gets++, Promise.reject(new Error('offline')))
    )
    const list = renderHook(() => usePinnedOrder(host, [pin('a')], http), undefined)
    for (let failed = 1; failed < LAUNCH_READ_ATTEMPTS; failed++) {
      await settle()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LAUNCH_RETRY_MS * failed)
      })
    }
    await settle()
    expect(gets).toBe(LAUNCH_READ_ATTEMPTS)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LAUNCH_RETRY_MS * 10)
    })
    expect(gets).toBe(LAUNCH_READ_ATTEMPTS)
    list.unmount()
  })

  it('keeps a drag made while a failed read waits, when the retry answers', async () => {
    vi.useFakeTimers()
    const a = pin('a')
    const b = pin('b')
    const c = pin('c')
    const second = held<unknown>()
    let gets = 0
    // The network is down: the GET fails and the drag's PUT goes nowhere.
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method !== 'GET' ? Promise.reject(new Error('offline')) : ++gets === 1 ? Promise.reject(new Error('offline')) : second.promise
    )
    const list = renderHook(() => usePinnedOrder(host, [a, b, c], http), undefined)
    await settle()

    act(() => list.result().reorder([c, a, b]))
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'a', 'b'])

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LAUNCH_RETRY_MS)
    })
    expect(gets).toBe(2)

    // The retry's answer predates the drag: the fence still compares against the slot's first read.
    second.resolve(answer(['a', 'b', 'c']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['c', 'a', 'b'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c', 'a', 'b'])
    list.unmount()
  })

  it('asks a profile again when its pending answer left with a changed pinned set', async () => {
    const c1 = pin('c1')
    const c2 = pin('c2')
    const m1 = pin('m1', 'mira')
    const reads = [held<unknown>(), held<unknown>(), held<unknown>()]
    let gets = 0
    const http = vi.fn((method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method !== 'GET' ? Promise.resolve({}) : reads[gets++].promise
    )
    const list = renderHook(({ rows }: { rows: ChatRow[] }) => usePinnedOrder(host, rows, http), { rows: [c1, c2] })
    expect(gets).toBe(1)
    expect(http).toHaveBeenCalledWith('GET', prefsPath('coder'))

    // A chat in a second profile is pinned while coder's read is still in flight.
    list.rerender({ rows: [c1, c2, m1] })
    expect(gets).toBe(3)
    expect(http).toHaveBeenLastCalledWith('GET', prefsPath('mira'))

    // coder's first answer left with the effect, so it is not taken.
    reads[0].resolve(answer(['c1', 'c2']))
    await settle()
    expect(list.result().orders.byProfile.coder).toBeUndefined()

    // The re-asked read is taken, and the second profile's too.
    reads[1].resolve(answer(['c2', 'c1']))
    reads[2].resolve(answer(['m1']))
    await settle()
    expect(list.result().orders.byProfile.coder).toEqual(['c2', 'c1'])
    expect(list.result().orders.byProfile.mira).toEqual(['m1'])
    expect(loadOrders(host).byProfile.coder).toEqual(['c2', 'c1'])
    list.unmount()
  })

  it('asks a kept host again when its read failed', async () => {
    vi.useFakeTimers()
    const hostA = 'https://a.example'
    const hostB = 'https://b.example'
    const localHttp = vi.fn(async () => ({ values: {} }))
    const second = held<unknown>()
    let gets = 0
    const otherHttp = vi.fn((_h: string, method: 'GET' | 'PUT', _path: string, _body?: unknown) =>
      method !== 'GET' ? Promise.resolve({}) : ++gets === 1 ? Promise.reject(new Error('offline')) : second.promise
    )
    const list = renderHook(
      () => usePinnedOrder(hostA, [pin('a1', 'default')], localHttp as never, [{ ...pin('b1', 'mira'), host: hostB }], otherHttp as never, true),
      undefined
    )
    expect(gets).toBe(1)

    await settle()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LAUNCH_RETRY_MS)
    })
    expect(gets).toBe(2)

    second.resolve(answer(['b1']))
    await settle()
    expect(loadOrders(hostB).byProfile.mira).toEqual(['b1'])
    list.unmount()
  })
})
