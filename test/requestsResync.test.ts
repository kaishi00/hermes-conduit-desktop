// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import type { PendingRequest } from '../src/shared/ipc'
import { resetExpiredQuestions } from '../src/renderer/src/state/expiredQuestions'
import { useRequests } from '../src/renderer/src/state/useNeedsYou'

const ask = (id: string): PendingRequest => ({ id, method: 'clarify', sessionId: 'live-1', params: { questions: [] }, receivedAt: 0 })

describe("the window's requests", () => {
  let list: PendingRequest[]
  let reads: number

  beforeEach(() => {
    resetExpiredQuestions()
    list = []
    reads = 0
    ;(window as unknown as { conduit: unknown }).conduit = {
      requests: () => {
        reads++
        return Promise.resolve(list)
      },
      onRequests: () => () => undefined,
      onEvent: () => () => undefined
    }
  })

  afterEach(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  })

  it('reads the main process again when the window is shown or focused, so a missed change is not kept', async () => {
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    expect(reads).toBe(1)
    expect(hook.result()).toEqual([])
    // The list changed while this window was suspended: its IPC update never landed.
    list = [ask('missed')]
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['missed'])
    expect(reads).toBe(2)
    // And it is cleared the same way.
    list = []
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(hook.result()).toEqual([])
    expect(reads).toBe(3)
    hook.unmount()
  })

  it('does not read while the window is hidden', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    const hook = renderHook(() => useRequests(), undefined)
    await settle()
    expect(reads).toBe(1)
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(reads).toBe(1)
    hook.unmount()
  })
})
