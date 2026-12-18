// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  start: vi.fn(async () => true),
  stop: vi.fn(async () => ({ blob: new Blob(['test']), mime: 'audio/webm', duration: 1 })),
  cancel: vi.fn(),
  transcribe: vi.fn(async () => 'scroll down')
}))
vi.mock('../src/renderer/src/state/useRecorder', () => ({ useRecorder: () => mocks }))
vi.mock('../src/renderer/src/state/voice', () => ({ blobToBase64: () => 'test', transcribe: mocks.transcribe }))

let host: HTMLElement
let dashboard: string
let status: (value: { url: string }) => void
let sequence = 0
let root: Root
const talk = vi.fn()
const getButton = (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent === label)!
const key = (kind: string) => new KeyboardEvent(kind, { key: ' ', bubbles: true, cancelable: true })

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  dashboard = `https://fixture-${++sequence}.invalid`
  talk.mockReset()
  talk.mockImplementation(async ({ mode }) => ({
    ok: true, route: 'instant', mode, steps: [{ verdict: 'allow', action: { action: 'scroll' } }], message: 'Scroll down'
  }))
  ;(window as unknown as { conduit: unknown }).conduit = { onStatus: (listener: typeof status) => { status = listener; return () => undefined }, pcControl: { talk, onStopped: () => () => undefined } }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const path = '../src/renderer/src/components/TalkControlSetting'
  const { TalkControlSetting } = await import(/* @vite-ignore */ path)
  await act(async () => root.render(createElement('dl', null, createElement(TalkControlSetting, { host: dashboard, stops: 0 }))))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('turns a keyboard hold into an editable draft and runs only after preview and explicit Run', async () => {
  const input = host.querySelector<HTMLInputElement>('input[type=text]')!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, 'Safari')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const mic = getButton('Hold to talk')
  await act(async () => { mic.dispatchEvent(key('keydown')) })
  expect(mic.textContent).toBe('Release to transcribe')
  await act(async () => { mic.dispatchEvent(key('keyup')) })
  expect(host.querySelector('textarea')!.value).toBe('scroll down')
  expect(talk).not.toHaveBeenCalled()
  expect(getButton('Run').disabled).toBe(true)
  await act(async () => { getButton('Preview').click() })
  expect(talk.mock.calls).toEqual([[{ text: 'scroll down', app: 'Safari', mode: 'dry-run' }]])
  await act(async () => { getButton('Run').click() })
  expect(talk.mock.calls[1]).toEqual([{ text: 'scroll down', app: 'Safari', mode: 'live' }])
})

it.each(['Preview', 'Run'])('recovers after remote Stop during %s and ignores late replies', async action => {
  const input = host.querySelector<HTMLInputElement>('input[type=text]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Safari')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const mic = getButton('Hold to talk')
  await act(async () => { mic.dispatchEvent(key('keydown')) })
  await act(async () => { mic.dispatchEvent(key('keyup')) })
  if (action === 'Run') await act(async () => { getButton('Preview').click() })
  let reply!: () => void
  talk.mockImplementationOnce(() => new Promise(resolve => {
    reply = () => resolve({ ok: true, route: 'instant', mode: 'dry-run', message: 'late',
      steps: [{ verdict: 'allow', action: { action: 'scroll' } }] })
  }))
  await act(async () => { getButton(action).click() })
  expect(input.disabled).toBe(true)
  const path = '../src/renderer/src/components/TalkControlSetting'
  const { TalkControlSetting } = await import(/* @vite-ignore */ path)
  await act(async () => root.render(createElement('dl', null,
    createElement(TalkControlSetting, { host: dashboard, stops: 1 }))))
  expect(input.disabled).toBe(false)
  await act(async () => reply())
  expect(host.textContent).not.toContain('late')
  expect(getButton('Run').disabled).toBe(true)
  await act(async () => { getButton('Preview').click() })
  expect(getButton('Run').disabled).toBe(false)
})

it.each(['finish', 'cancel', 'switch'])('uses the original dashboard’s live corrections once, even with a late read: %s', async action => {
  let resolve!: (result: unknown) => void
  const httpOutcome = vi.fn(() => new Promise(done => { resolve = done }))
  let emit!: (event: unknown) => void
  Object.assign(window.conduit, {
    httpOutcome,
    onLive: (listener: typeof emit) => { emit = listener; return () => undefined },
    talkSttOpen: async () => ({ ok: true, id: 'sample' }),
    liveClose: vi.fn(),
    liveSend: (_id: string, data: unknown) => {
      if (data === '{"eos":true}') emit({ type: 'message', id: 'sample', data: JSON.stringify({ type: 'final', transcript: 'draft' }) })
    }
  })
  await act(async () => { host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
  const mic = getButton('Hold to talk')
  const draft = host.querySelector('textarea')!
  mocks.start.mockImplementationOnce(async (...args: unknown[]) => {
    const send = args[0] as (samples: Float32Array, rate: number) => void
    send(new Float32Array(16000), 16000)
    return true
  })
  await act(async () => { mic.dispatchEvent(key('keydown')) })
  emit({ type: 'open', id: 'sample' })
  emit({ type: 'message', id: 'sample', data: JSON.stringify({ type: 'partial', text: 'unfinished' }) })
  expect(draft.value).toBe('')
  await act(async () => { mic.dispatchEvent(key('keyup')) })
  expect(httpOutcome).toHaveBeenCalledWith('GET', '/api/plugins/conduit_push/dictation/vocabulary', undefined, undefined, dashboard)
  expect(draft.value).toBe('')
  await act(async () => {
    if (action === 'cancel') getButton('Cancel').click()
    if (action === 'switch') status({ url: 'https://other.invalid' })
    resolve({ ok: true, result: { vocabulary: { words: [], corrections: [
      { heard: 'draft', written: 'corrected' }, { heard: 'corrected', written: 'twice' }
    ] } } })
  })
  expect(draft.value).toBe(action === 'finish' ? 'corrected' : '')
  expect(draft.disabled).toBe(false)
  expect(talk).not.toHaveBeenCalled()
})
