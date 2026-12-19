import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TRANSCRIBE_SOCKET_PATH, type LiveSocketEvent } from '../src/shared/ipc'
import { LIVE_SAMPLE_RATE, OPENING_BACKLOG_S, liveDictation, liveDictationAvailable, pcm16, resetLiveDictation } from '../src/renderer/src/state/liveDictation'
import { heardWords } from '../src/renderer/src/state/voice'

// Live words take the corrections once, as an upload's do (issue 4858).
vi.mock('../src/renderer/src/state/dictationVocabulary', () => ({
  vocabularyReady: async () => undefined,
  applyCorrections: (text: string) => text.replace(/\bcon\b/g, 'Conduit')
}))

// After stephenlthorn's desktop#2065 tests, widened to every dictation.
const host = 'https://example.test/hermes'
const frame = (seconds = 1024 / LIVE_SAMPLE_RATE) => new Float32Array(Math.round(seconds * LIVE_SAMPLE_RATE)).fill(0.25)
const opened = { ok: true as const, id: 'dictation' }
const wire = (data: Record<string, unknown>): LiveSocketEvent => ({ type: 'message', id: opened.id, data: JSON.stringify(data) })

function rig(options: { profile?: string; finishMs?: number } = {}) {
  let listener: ((event: LiveSocketEvent) => void) | undefined
  let answer!: (reply: typeof opened | { ok: false; error: string }) => void
  const promise = new Promise<typeof opened | { ok: false; error: string }>(resolve => (answer = resolve))
  const off = vi.fn()
  const partials: string[] = []
  const bridge = {
    liveOpen: vi.fn(() => promise),
    liveSend: vi.fn(),
    liveClose: vi.fn(),
    onLive: vi.fn((fn: (event: LiveSocketEvent) => void) => {
      listener = fn
      return off
    })
  }
  const live = liveDictation({ host, profile: options.profile, finishMs: options.finishMs, onPartial: text => partials.push(text), bridge })
  const emit = (event: LiveSocketEvent) => listener?.(event)
  async function open(early = false) {
    if (early) emit({ id: opened.id, type: 'open' })
    answer(opened)
    await promise
    if (!early) emit({ id: opened.id, type: 'open' })
  }
  return { bridge, live, open, emit, answer, off, partials }
}

describe('live dictation over transcribe-stream', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetLiveDictation()
  })
  afterEach(() => vi.useRealTimers())

  it('opens Hermes’ socket on the profile, sends the rate, the audio held while it opened, then eos, and gives the final words', async () => {
    const { bridge, live, open, emit, partials } = rig({ profile: 'furina' })
    live.push(frame())
    expect(bridge.liveSend).not.toHaveBeenCalled()
    await open(true)
    live.push(frame())
    // Hermes' own route reads `profile`, as the upload does, never the plugin's conduit_profile.
    expect(bridge.liveOpen).toHaveBeenCalledWith(TRANSCRIBE_SOCKET_PATH, { profile: 'furina' })
    expect(bridge.liveSend.mock.calls[0]).toEqual([opened.id, `{"sample_rate":${LIVE_SAMPLE_RATE}}`])
    expect(bridge.liveSend.mock.calls).toHaveLength(3)
    emit(wire({ type: 'partial', text: '  Hello  ' }))
    expect(partials).toEqual(['Hello'])
    const words = live.end()
    expect(bridge.liveSend).toHaveBeenLastCalledWith(opened.id, '{"eos":true}')
    // Nothing more goes after the end of speech.
    live.push(frame())
    emit(wire({ type: 'final', transcript: '  Hello there  ' }))
    await expect(words).resolves.toBe('Hello there')
    expect(bridge.liveSend).toHaveBeenCalledTimes(4)
    expect(bridge.liveClose).toHaveBeenCalledOnce()
    expect(live.end()).toBe(words)
  })

  it('the default profile sends no profile', async () => {
    const { bridge } = rig({ profile: 'default' })
    expect(bridge.liveOpen).toHaveBeenCalledWith(TRANSCRIBE_SOCKET_PATH, {})
  })

  it('another socket’s events before the open answers never crowd out this one’s open', async () => {
    const { bridge, live, answer, emit } = rig()
    for (let i = 0; i < 100; i++) emit({ id: 'live-call', type: 'message', data: '{}' })
    emit({ id: opened.id, type: 'open' })
    answer(opened)
    await Promise.resolve()
    await Promise.resolve()
    expect(bridge.liveSend).toHaveBeenCalledWith(opened.id, `{"sample_rate":${LIVE_SAMPLE_RATE}}`)
    const words = live.end()
    expect(bridge.liveSend).toHaveBeenLastCalledWith(opened.id, '{"eos":true}')
    emit(wire({ type: 'final', transcript: 'ok' }))
    await expect(words).resolves.toBe('ok')
  })

  it('keeps this socket’s open and close even when 64 other sockets filled the message buffer first', async () => {
    const openedRun = rig()
    for (let i = 0; i < 64; i++) openedRun.emit({ id: `other-${i}`, type: 'message', data: '{}' })
    openedRun.emit({ id: opened.id, type: 'open' })
    openedRun.answer(opened)
    await Promise.resolve()
    await Promise.resolve()
    expect(openedRun.bridge.liveSend).toHaveBeenCalledWith(opened.id, `{"sample_rate":${LIVE_SAMPLE_RATE}}`)
    const words = openedRun.live.end()
    openedRun.emit(wire({ type: 'final', transcript: 'ok' }))
    await expect(words).resolves.toBe('ok')

    const closedRun = rig()
    for (let i = 0; i < 64; i++) closedRun.emit({ id: `other-${i}`, type: 'message', data: '{}' })
    closedRun.emit({ id: opened.id, type: 'close', code: 1006, reason: '' })
    closedRun.answer(opened)
    await Promise.resolve()
    await Promise.resolve()
    await expect(closedRun.live.end()).resolves.toBeNull()
    expect(closedRun.bridge.liveClose).toHaveBeenCalledOnce()

    const erroredRun = rig()
    for (let i = 0; i < 64; i++) erroredRun.emit({ id: `other-${i}`, type: 'message', data: '{}' })
    erroredRun.emit({ id: opened.id, type: 'error', message: 'boom' })
    erroredRun.answer(opened)
    await Promise.resolve()
    await Promise.resolve()
    await expect(erroredRun.live.end()).resolves.toBeNull()
    expect(erroredRun.bridge.liveClose).toHaveBeenCalledOnce()
  })

  it('sends PCM16, little-endian', () => {
    expect(Array.from(pcm16(new Float32Array([0.25, -1, 1])))).toEqual([0, 32, 0, 128, 255, 127])
  })

  it('goes to the upload on a refused open, a closed socket, an empty final or no final in time', async () => {
    const refused = rig()
    refused.answer({ ok: false, error: 'nope' })
    await Promise.resolve()
    await expect(refused.live.end()).resolves.toBeNull()

    const closed = rig()
    await closed.open()
    closed.emit({ id: opened.id, type: 'close', code: 1006, reason: '' })
    await expect(closed.live.end()).resolves.toBeNull()

    const empty = rig()
    await empty.open()
    const words = empty.live.end()
    empty.emit(wire({ type: 'final', transcript: '   ' }))
    await expect(words).resolves.toBeNull()

    const slow = rig({ finishMs: 1000 })
    await slow.open()
    const late = slow.live.end()
    await vi.advanceTimersByTimeAsync(1001)
    await expect(late).resolves.toBeNull()
    expect(slow.bridge.liveClose).toHaveBeenCalledOnce()
  })

  it('a final before the end of speech is not taken', async () => {
    const { live, open, emit } = rig()
    await open()
    emit(wire({ type: 'final', transcript: 'too early' }))
    await expect(live.end()).resolves.toBeNull()
  })

  it('an error before any words marks the profile as having no live speech to text; a later one does not', async () => {
    const refused = rig({ profile: 'zhongli' })
    await refused.open()
    refused.emit(wire({ type: 'error', message: 'stt.streaming is off' }))
    await expect(refused.live.end()).resolves.toBeNull()
    expect(liveDictationAvailable(host, 'zhongli')).toBe(false)
    expect(liveDictationAvailable(host, 'furina')).toBe(true)
    expect(liveDictationAvailable('https://other.test', 'zhongli')).toBe(true)

    const midway = rig({ profile: 'nahida' })
    await midway.open()
    midway.emit(wire({ type: 'partial', text: 'some' }))
    midway.emit(wire({ type: 'error', message: 'provider dropped' }))
    expect(liveDictationAvailable(host, 'nahida')).toBe(true)
  })

  it('a cancel before the socket answers closes it once it does and sends nothing', async () => {
    const { bridge, live, open, off } = rig()
    live.cancel()
    await open()
    expect(bridge.liveClose).toHaveBeenCalledOnce()
    expect(bridge.liveSend).not.toHaveBeenCalled()
    expect(off).toHaveBeenCalledOnce()
  })

  it('a socket that never opens holds a bounded backlog, then lets the upload have it', async () => {
    const { bridge, live, open } = rig()
    live.push(frame(OPENING_BACKLOG_S + 1))
    await open()
    expect(bridge.liveSend).not.toHaveBeenCalledWith(opened.id, expect.any(Uint8Array))
    await expect(live.end()).resolves.toBeNull()
  })
})

describe('heardWords', () => {
  it('takes the live words when they came and uploads otherwise', async () => {
    const upload = vi.fn(async () => 'uploaded')
    await expect(heardWords(Promise.resolve('live words'), upload)).resolves.toBe('live words')
    await expect(heardWords(Promise.resolve('open con'), upload)).resolves.toBe('open Conduit')
    expect(upload).not.toHaveBeenCalled()
    await expect(heardWords(Promise.resolve(null), upload)).resolves.toBe('uploaded')
    await expect(heardWords(undefined, upload)).resolves.toBe('uploaded')
    await expect(heardWords(Promise.reject(new Error('x')), upload)).resolves.toBe('uploaded')
  })
})
