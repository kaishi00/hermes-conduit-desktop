import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.doUnmock('vosk-browser')
  vi.resetModules()
})

async function hold(initial: AudioContextState, muted = false) {
  const reports: string[] = []
  const events = new EventTarget()
  const track = Object.assign(new EventTarget(), { muted, readyState: 'live', stop: vi.fn() })
  const node = { connect() {}, disconnect() {}, gain: { value: 1 } }
  const processor = { ...node, bufferSize: 4096, onaudioprocess: null as ((event: { inputBuffer: { length: number } }) => void) | null }
  const audio = Object.assign(events, {
    currentTime: 0,
    state: initial, sampleRate: 44100, close: vi.fn(async () => {}),
    createGain: () => node, createMediaStreamSource: () => node,
    createScriptProcessor: () => processor
  })
  let release: () => void
  let result: (event: { result: { text: string } }) => void
  const final = vi.fn()
  const accept = vi.fn()
  class KaldiRecognizer {
    on(key: string, cb: typeof result) { if (key === 'result') result = cb }
    retrieveFinalResult = final
    acceptWaveform = accept
    remove() {}
  }
  vi.doMock('vosk-browser', () => ({ createModel: async () => ({ KaldiRecognizer }) }))
  vi.stubGlobal('window', { wakeHost: {
    modelUrl: async () => 'conduit-wake://model/test.tar.gz',
    onPhrases() {}, onNextHold() {},
    onRelease(fn: () => void) { release = fn; return () => {} },
    report(event: { kind: string }) { reports.push(event.kind) }
  } })
  vi.stubGlobal('location', { hash: '#hold' })
  vi.stubGlobal('AudioContext', function () { return audio })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({
    getTracks: () => [track], getAudioTracks: () => [track]
  }) } })
  await import('../src/renderer/src/wake/main')
  await vi.waitFor(() => expect(release).toBeDefined())
  return {
    audio, track, final, reports, accept,
    block() { processor.onaudioprocess?.({ inputBuffer: { length: processor.bufferSize } }) },
    release: () => release(),
    words: () => result({ result: { text: 'scroll down' } }),
    change(state: AudioContextState) {
      audio.state = state
      audio.dispatchEvent(new Event('statechange'))
    }
  }
}

it('waits for running audio before Listening and ignores the expected close while draining', async () => {
  const h = await hold('suspended')
  expect(h.reports).toEqual([])
  h.change('running')
  h.change('running')
  expect(h.reports).toEqual(['listening'])
  h.release()
  h.change('closed')
  expect(h.final).toHaveBeenCalledOnce()
  h.words()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'words']))
  expect(h.track.stop).toHaveBeenCalledOnce()
})

it('discards partial words and stops capture when audio is suspended during a hold', async () => {
  const h = await hold('running')
  h.words()
  h.change('suspended')
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'failed']))
  expect(h.track.stop).toHaveBeenCalled()
  h.change('running')
  h.release()
  h.words()
  expect(h.final).not.toHaveBeenCalled()
  expect(h.reports).toEqual(['listening', 'failed'])
})

it('rejects release when suspension has preceded the statechange callback', async () => {
  const h = await hold('running')
  h.audio.state = 'suspended'
  h.release()
  expect(h.final).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'failed']))
})

it('waits for an initially muted microphone to supply audio before announcing Listening', async () => {
  const h = await hold('running', true)
  expect(h.reports).toEqual([])
  h.track.muted = false
  h.track.dispatchEvent(new Event('unmute'))
  expect(h.reports).toEqual(['listening'])
  h.release()
  h.track.dispatchEvent(new Event('mute'))
  h.words()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'words']))
})

it('discards the entire take on mute, even when the track resumes before release', async () => {
  const h = await hold('running')
  h.words()
  h.track.muted = true
  h.track.dispatchEvent(new Event('mute'))
  h.track.muted = false
  h.track.dispatchEvent(new Event('unmute'))
  h.release()
  h.words()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'failed']))
  expect(h.track.stop).toHaveBeenCalled()
  expect(h.final).not.toHaveBeenCalled()
})

it.each(['muted', 'ended'])('checks a %s track on release before its event arrives', async reason => {
  const h = await hold('running')
  if (reason === 'muted') h.track.muted = true
  else h.track.readyState = 'ended'
  h.release()
  expect(h.final).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'failed']))
})

it.each(['callback', 'release'])('discards stale audio on %s even if the microphone never muted', async when => {
  const h = await hold('running')
  h.audio.currentTime = 4096 / h.audio.sampleRate
  h.block()
  h.words()
  // The graph advanced three blocks without a callback. Chromium may
  // already have reused the queued input buffers.
  h.audio.currentTime = 4 * 4096 / h.audio.sampleRate
  if (when === 'callback') h.block()
  h.release()
  h.words()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'failed']))
  expect(h.track.stop).toHaveBeenCalled()
  expect(h.accept).toHaveBeenCalledOnce()
  expect(h.final).not.toHaveBeenCalled()
})

it('allows a pair of bunched callbacks and slow recognition after a muted startup', async () => {
  const h = await hold('running', true)
  h.audio.currentTime = 5
  h.track.muted = false
  h.track.dispatchEvent(new Event('unmute'))
  h.audio.currentTime += 2 * 4096 / h.audio.sampleRate
  h.block()
  h.block()
  h.audio.currentTime += 4096 / h.audio.sampleRate
  h.block()
  h.release()
  expect(h.accept).toHaveBeenCalledTimes(3)
  expect(h.final).not.toHaveBeenCalled()
  h.words()
  h.words()
  h.words()
  expect(h.final).toHaveBeenCalledOnce()
  h.words()
  await vi.waitFor(() => expect(h.reports).toEqual(['listening', 'words']))
})
