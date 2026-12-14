// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, settle } from './hookHarness'
import type { FeedStore, UseFeeds } from '../src/renderer/src/state/feeds'

// The Inbox feeds poll's wiring (issue 1813's review): a failing store sits out polls but not a Refresh, a hidden
// window reads nothing until it's shown, and a read overtaken by a newer one counts for nothing.
const reads: string[] = []
let answer: () => Promise<unknown> = async () => ({ feeds: [] })
vi.mock('../src/renderer/src/gateway', () => ({
  dashboardHttp: () => async (_method: string, path: string) => {
    reads.push(path)
    return answer()
  }
}))
vi.mock('../src/renderer/src/components/LivePages', () => ({ farProfiles: async () => [] }))

// A variable path keeps the node typecheck off the component's JSX. The cast is `useFeeds`' own
// signature (state/feeds.ts), so a reordered or renamed parameter fails `pnpm typecheck` here (issue 1832).
const feedsModule = '../src/renderer/src/components/Feeds'
const { useFeeds } = (await import(/* @vite-ignore */ feedsModule)) as { useFeeds: UseFeeds }
const own: readonly FeedStore[] = [{ host: null, profile: 'default' }]
const failing = () => Promise.reject(Object.assign(new Error('down'), { status: 500 }))
let hidden = false
const FEED = 'f_0123456789ab'

beforeEach(() => {
  vi.useFakeTimers()
  reads.length = 0
  answer = async () => ({ feeds: [] })
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})
afterEach(() => vi.useRealTimers())

const minute = async () => {
  await act(async () => {
    vi.advanceTimersByTime(60_000)
  })
  await settle()
}

describe('the feeds poll', () => {
  it('lets a failing store sit out the next poll, and a Refresh read it at once', async () => {
    answer = failing
    const hook = renderHook(() => useFeeds(true, own, true, []), undefined)
    await settle()
    expect(reads).toHaveLength(1)
    await minute()
    expect(reads).toHaveLength(1)
    await minute()
    expect(reads).toHaveLength(2)
    act(() => hook.result().reload())
    await settle()
    expect(reads).toHaveLength(3)
    hook.unmount()
  })

  it('reads nothing while hidden, and once when shown', async () => {
    const hook = renderHook(() => useFeeds(true, own, true, []), undefined)
    await settle()
    hidden = true
    await minute()
    await minute()
    expect(reads).toHaveLength(1)
    hidden = false
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    expect(reads).toHaveLength(2)
    hook.unmount()
  })

  it('keeps the same reads for a poll that found the same feeds', async () => {
    answer = async () => ({ feeds: [{ id: FEED, name: 'F', unread: 2 }] })
    const hook = renderHook(() => useFeeds(true, own, true, []), undefined)
    await settle()
    const { rows, listeners, stores } = hook.result()
    expect(rows).toHaveLength(1)
    await minute()
    expect(reads).toHaveLength(2)
    // What the rail and the Inbox read keeps its identity, so their memoized parts don't draw again.
    expect(hook.result().rows).toBe(rows)
    expect(hook.result().listeners).toBe(listeners)
    expect(hook.result().stores).toBe(stores)
    hook.unmount()
  })

  it("doesn't let a poll overtaken by a Refresh count its failure", async () => {
    let fail: (error: unknown) => void = () => {}
    const hook = renderHook(() => useFeeds(true, own, true, []), undefined)
    await settle()
    answer = () => new Promise((_, reject) => (fail = reject))
    await minute()
    expect(reads).toHaveLength(2)
    answer = async () => ({ feeds: [] })
    act(() => hook.result().reload())
    await settle()
    await act(async () => fail(Object.assign(new Error('late'), { status: 500 })))
    await settle()
    // The overtaken failure set no backoff: the next poll reads.
    await minute()
    expect(reads).toHaveLength(4)
    hook.unmount()
  })
})
