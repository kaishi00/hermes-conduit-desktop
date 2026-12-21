// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, expect, it, vi } from 'vitest'

const render = vi.hoisted(() => vi.fn())
vi.mock('../src/renderer/src/state/voice', async original => ({ ...await original<object>(), speak: render }))
vi.mock('../src/renderer/src/state/speechOutput', () => ({ speechOutput: () => 'hermes' }))
vi.mock('../src/renderer/src/state/useRecorder', () => ({
  useRecorder: () => ({ start: async () => false, stop: async () => null, cancel: () => undefined, level: 0 })
}))

let VoiceCall: (props: Record<string, unknown>) => null
beforeAll(async () => {
  const component = '../src/renderer/src/components/VoiceCall.tsx'
  ;({ VoiceCall } = (await import(/* @vite-ignore */ component)) as { VoiceCall: typeof VoiceCall })
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const brief = { kind: 'done', title: 'Nightly backup', reason: 'The nightly backup finished', name: 'Furina' }
const props = (over: Record<string, unknown>) => ({
  onSay: () => undefined,
  running: false,
  turnsDone: 0,
  lastReply: null,
  onStop: () => undefined,
  onEnd: () => undefined,
  brief,
  ...over
})

it.each(['Interrupt', 'Hold to talk', 'Keep playing', 'Unmount', 'Replace'])('handles late Hermes audio after %s', async action => {
  render.mockClear()
  if (action === 'Hold to talk') localStorage.setItem('conduit.voice.pushToTalk', 'on')
  let resolve!: (url: string) => void
  render.mockReturnValue(new Promise<string>(done => { resolve = done }))
  const play = vi.fn()
  vi.stubGlobal('Audio', class { play = play; pause() {} })
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    const call = createElement(VoiceCall, props({}))
    act(() => root.render(action === 'Replace' ? createElement(StrictMode, null, call) : call))
    expect(render).toHaveBeenCalledTimes(action === 'Replace' ? 2 : 1)
    if (action === 'Unmount') act(() => root.render(null))
    const interrupt = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Interrupt')
    if (action === 'Interrupt') await act(async () => interrupt!.click())
    if (action === 'Hold to talk') {
      const hold = container.querySelector<HTMLButtonElement>('[aria-label="Hold to talk"]')!
      await act(async () => { hold.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })) })
    }
    await act(async () => resolve('data:audio/wav;base64,AAAA'))
    expect(play).toHaveBeenCalledTimes(action === 'Keep playing' || action === 'Replace' ? 1 : 0)
  } finally {
    act(() => root.unmount())
    localStorage.removeItem('conduit.voice.pushToTalk')
    vi.unstubAllGlobals()
  }
})
