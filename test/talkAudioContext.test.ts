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
  const audio = Object.assign(events, {
    state: initial, sampleRate: 44100, close: vi.fn(async () => {}),
    createGain: () => node, createMediaStreamSource: () => node,
    createScriptProcessor: () => ({ ...node })
  })
  let release: () => void
  let result: (event: { result: { text: string } }) => void
  const final = vi.fn()
  class KaldiRecognizer {
    on(key: string, cb: typeof result) { if (key === 'result') result = cb }
    retrieveFinalResult = final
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
    audio, track, final, reports, release: () => release(),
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
