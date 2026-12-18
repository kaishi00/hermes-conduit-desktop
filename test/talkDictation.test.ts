import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveSocketEvent } from '../src/shared/ipc'
import { talkDictation } from '../src/renderer/src/state/talkDictation'

const rate = 16000
const host = 'https://example.test/hermes'
const frame = () => new Float32Array(1024).fill(0.25)
const opened = { ok: true as const, id: 'dictation' }
const wire = (type: 'partial' | 'final', text: string): LiveSocketEvent =>
  ({ type: 'message', id: opened.id, data: JSON.stringify({ type, ...(type === 'final' ? { transcript: text } : { text }) }) })

function rig() {
  let event: ((event: LiveSocketEvent) => void) | undefined
  let resolve!: (reply: typeof opened | { ok: false }) => void
  const promise = new Promise<typeof opened | { ok: false }>(fn => { resolve = fn })
  const off = vi.fn()
  const bridge = {
    talkSttOpen: vi.fn(() => promise),
    liveSend: vi.fn(),
    liveClose: vi.fn(),
    onLive: vi.fn((fn: typeof event) => { event = fn; return off })
  }
  const stream = talkDictation(bridge, host, rate)
  const emit = (value: LiveSocketEvent) => event?.(value)
  async function open(early = false) {
    if (early) emit({ id: opened.id, type: 'open' })
    resolve(opened)
    await promise
    if (!early) emit({ id: opened.id, type: 'open' })
  }
  return { bridge, stream, open, emit, resolve, off }
}

describe('Talk press-to-release live dictation', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('retains audio at socket startup, sends PCM before release and commits only final words', async () => {
    const { bridge, stream, open, emit } = rig()
    stream.push(frame())
    expect(bridge.liveSend).not.toHaveBeenCalled()
    await open(true)
    stream.push(frame())
    stream.push(frame())
    expect(bridge.talkSttOpen).toHaveBeenCalledWith(host)
    expect(bridge.liveSend.mock.calls).toHaveLength(4)
    expect(bridge.liveSend.mock.calls[0]).toEqual([opened.id, '{"sample_rate":16000}'])
    expect(Array.from((bridge.liveSend.mock.calls[1]![1] as Uint8Array).slice(0, 2))).toEqual([0, 32])
    emit(wire('partial', 'Not final'))
    const done = stream.finish(.19)
    expect(bridge.liveSend).toHaveBeenLastCalledWith(opened.id, '{"eos":true}')
    stream.push(frame())
    emit(wire('final', '  Scroll down  '))
    await expect(done).resolves.toBe('Scroll down')
    expect(bridge.liveSend).toHaveBeenCalledTimes(5)
    expect(bridge.liveClose).toHaveBeenCalledOnce()
  })

  it('allows a long hold after open but caps post-release provider silence', async () => {
    const { bridge, stream, open, emit } = rig()
    await open()
    for (let i = 0; i < 100; ++i) stream.push(frame())
    await vi.advanceTimersByTimeAsync(3000)
    expect(bridge.liveClose).not.toHaveBeenCalled()
    const done = stream.finish(6.4)
    await vi.advanceTimersByTimeAsync(1201)
    await expect(done).resolves.toBeNull()
    emit(wire('final', 'Late provider words'))
    expect(bridge.liveClose).toHaveBeenCalledOnce()
  })

  it('falls back on unavailable, early final, or an incomplete live capture', async () => {
    const unavailable = rig()
    unavailable.resolve({ ok: false })
    await Promise.resolve()
    await expect(unavailable.stream.finish(1)).resolves.toBeNull()
    const early = rig()
    await early.open()
    early.emit(wire('final', 'Unexpected early words'))
    await expect(early.stream.finish(1)).resolves.toBeNull()
    const incomplete = rig()
    await incomplete.open()
    for (let i = 0; i < 4; ++i) incomplete.stream.push(frame())
    await expect(incomplete.stream.finish(1)).resolves.toBeNull()
    expect(incomplete.bridge.liveSend).not.toHaveBeenCalledWith(opened.id, '{"eos":true}')
  })

  it('distinguishes valid silence from failure, closes late sockets, and bounds the queued prefix', async () => {
    const silent = rig()
    await silent.open()
    for (let i = 0; i < 4; ++i) silent.stream.push(frame())
    const done = silent.stream.finish(.256)
    silent.emit(wire('final', ''))
    await expect(done).resolves.toBe('')
    const stopped = rig()
    stopped.stream.cancel()
    await stopped.open()
    expect(stopped.bridge.liveClose).toHaveBeenCalledOnce()
    expect(stopped.bridge.liveSend).not.toHaveBeenCalled()
    expect(stopped.off).toHaveBeenCalledOnce()
    const stalled = rig()
    for (let i = 0; i < 17; ++i) stalled.stream.push(frame())
    await stalled.open()
    expect(stalled.bridge.liveSend).not.toHaveBeenCalled()
    await expect(stalled.stream.finish(1)).resolves.toBeNull()
  })
})
