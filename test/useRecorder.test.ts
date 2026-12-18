// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRecorder } from '../src/renderer/src/state/useRecorder'

let root: Root
let hook: ReturnType<typeof useRecorder>
let failure: string
const tracks: { stop: ReturnType<typeof vi.fn> }[] = []
const recorders: Recorder[] = []
const contexts: Context[] = []

function check(stage: string) {
  if (failure === stage) throw new Error(stage)
}
class Recorder {
  static isTypeSupported() { return true }
  state = 'inactive'
  onstop: (() => void) | null = null
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  constructor() { check('recorder'); recorders.push(this) }
  start() { check('start'); this.state = 'recording' }
  stop() { this.state = 'inactive' }
}
class Context {
  sampleRate = 48000
  tap = {
    onaudioprocess: null as ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null,
    connect: () => ({ connect: vi.fn() })
  }
  createScriptProcessor() { return this.tap }
  createGain() { return { gain: { value: 1 } } }
  async resume() {}
  close = vi.fn(async () => {})
  constructor() { check('context'); contexts.push(this) }
  createAnalyser() { return { fftSize: 0 } }
  createMediaStreamSource() { return { connect: () => check('connect') } }
}
function Probe() {
  hook = useRecorder()
  return null
}
beforeEach(() => {
  failure = ''
  tracks.length = contexts.length = recorders.length = 0
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('MediaRecorder', Recorder)
  vi.stubGlobal('AudioContext', Context)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => {
    const track = { stop: vi.fn() }
    tracks.push(track)
    return { getTracks: () => [track] }
  } } })
  root = createRoot(document.createElement('div'))
  act(() => root.render(createElement(Probe)))
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

it.each(['recorder', 'context', 'connect', 'start'])('releases acquired audio on %s failure and allows retry', async stage => {
  failure = stage
  let started: boolean | undefined
  await act(async () => { started = await hook.start() })
  expect(tracks[0]!.stop).toHaveBeenCalledOnce()
  for (const context of contexts) expect(context.close).toHaveBeenCalledOnce()
  expect(started).toBe(false)
  expect(hook.recording).toBe(false)
  expect(hook.error).toBe(stage)
  failure = ''
  await act(async () => { expect(await hook.start()).toBe(true) })
  expect(hook.recording).toBe(true)
  act(() => hook.cancel())
  expect(tracks[1]!.stop).toHaveBeenCalledOnce()
})

it('ignores a queued stop from a cancelled recorder while a new clip finishes', async () => {
  await act(async () => { await hook.start() })
  const oldStop = recorders[0]!.onstop!
  const first = hook.stop()
  act(() => hook.cancel())
  expect(await first).toBeNull()
  await act(async () => { await hook.start() })
  const second = hook.stop()
  act(() => oldStop())
  expect(tracks[1]!.stop).not.toHaveBeenCalled()
  expect(hook.recording).toBe(true)
  recorders[1]!.ondataavailable!({ data: new Blob(['new']) })
  act(() => recorders[1]!.onstop!())
  expect(await (await second)?.blob.text()).toBe('new')
  expect(tracks[1]!.stop).toHaveBeenCalledOnce()
  expect(contexts[1]!.close).toHaveBeenCalledOnce()
  expect(hook.recording).toBe(false)
})

it('discards a stream that arrives after cancellation', async () => {
  await act(async () => {
    const start = hook.start()
    hook.cancel()
    await start
  })
  expect(tracks[0]!.stop).toHaveBeenCalledOnce()
  expect(recorders).toHaveLength(0)
})

it('only delivers live PCM to the recording that owns the tap', async () => {
  const receive = vi.fn()
  await act(async () => { await hook.start(receive) })
  const send = contexts[0]!.tap.onaudioprocess!
  const samples = new Float32Array([0.2])
  const event = { inputBuffer: { getChannelData: () => samples } }
  send(event)
  expect(receive).toHaveBeenCalledWith(samples, 48000)
  act(() => hook.cancel())
  await act(async () => { await hook.start(receive) })
  send(event)
  expect(receive).toHaveBeenCalledOnce()
  contexts[1]!.tap.onaudioprocess!(event)
  expect(receive).toHaveBeenCalledTimes(2)
})
