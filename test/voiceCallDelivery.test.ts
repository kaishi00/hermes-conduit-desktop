// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeliveryReceipt } from '../src/renderer/src/state/classicDelivery'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let spoken = ''
let transcribeDelay: Promise<void> | null = null
vi.mock('../src/renderer/src/state/useRecorder', () => ({
  useRecorder: () => ({ recording: true, elapsed: 0, error: null, start: async () => true, stop: async () => ({ blob: new Blob(['x']), mime: 'audio/webm' }), onLevel: () => () => undefined })
}))
vi.mock('../src/renderer/src/state/voice', () => ({
  blobToBase64: async () => 'x',
  transcribe: async () => {
    if (transcribeDelay) await transcribeDelay
    return spoken
  },
  speak: async () => 'blob:x',
  spokenText: (s: string) => s
}))
vi.mock('../src/renderer/src/state/classicVoice', () => ({ afterReply: () => 'ready', continuousConversation: () => false, pushToTalk: () => true }))

// Loaded at run time, as the other component tests do: the node typecheck has no JSX.
let VoiceCall: import('react').FunctionComponent<Record<string, unknown>>
beforeAll(async () => {
  const component = '../src/renderer/src/components/VoiceCall.tsx'
  ;({ VoiceCall } = (await import(/* @vite-ignore */ component)) as { VoiceCall: typeof VoiceCall })
})

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })

async function run(words: string, receipt: DeliveryReceipt, turns = { before: 3, after: 4 }) {
  spoken = words
  transcribeDelay = null
  const send = vi.fn(async () => receipt)
  const onBeginSayOnce = vi.fn(() => send)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const r = createRoot(host)
  const props = (turnsDone: number) => ({ onSay: vi.fn(), onBeginSayOnce, running: false, turnsDone, lastReply: 'ok', onStop: () => undefined, onEnd: () => undefined })
  act(() => r.render(createElement(VoiceCall, props(turns.before))))
  await flush()
  const talk = host.querySelector('button[aria-label="Hold to talk"]') as HTMLButtonElement
  const ptr = (type: string) => new (globalThis as any).MouseEvent(type, { bubbles: true, button: 0, clientX: 0, clientY: 0 })
  await act(async () => { talk.dispatchEvent(ptr('pointerdown')) })
  await flush()
  await act(async () => { talk.dispatchEvent(ptr('pointerup')) })
  await flush()
  await flush()
  return { host, r, onBeginSayOnce, send, props }
}

const phase = (host: HTMLElement) => /phase-(\w+)/.exec(host.querySelector('.voice-call')?.className ?? '')?.[1]

describe('VoiceCall Classic receipts', () => {
  beforeEach(() => { document.body.innerHTML = ''; spoken = ''; transcribeDelay = null })
  for (const words of ['next', 'yes']) {
    it(`"${words}": accepted goes to thinking after exactly one submit`, async () => {
      const { host, onBeginSayOnce, send } = await run(words, { kind: 'accepted', id: 'cv-1', phase: 'running', persisted: false, admissionId: null })
      expect(onBeginSayOnce).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith(words)
      expect(phase(host)).toBe('thinking')
    })
    it(`"${words}": a refused submit does not strand the call in Thinking and says nothing was sent`, async () => {
      const { host, send } = await run(words, { kind: 'refused', id: 'cv-1', reason: 'x' })
      expect(send).toHaveBeenCalledTimes(1)
      expect(phase(host)).not.toBe('thinking')
      expect(host.textContent).toMatch(/Nothing was sent/)
    })
  }
  it('delivery unknown says to check the chat, not Thinking, and offers no resend', async () => {
    const { host, send } = await run('next', { kind: 'unknown', id: 'cv-2' })
    expect(send).toHaveBeenCalledTimes(1)
    expect(phase(host)).not.toBe('thinking')
    expect(host.textContent).toMatch(/Check the chat/)
  })
  it('freezes the attempt before STT (begin called before words are known)', async () => {
    spoken = 'next'
    let release!: () => void
    transcribeDelay = new Promise<void>(r => (release = r))
    const send = vi.fn(async () => ({ kind: 'accepted', id: 'cv-f', phase: 'running', persisted: false, admissionId: null } as DeliveryReceipt))
    const onBeginSayOnce = vi.fn(() => send)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const r = createRoot(host)
    act(() => r.render(createElement(VoiceCall, { onSay: vi.fn(), onBeginSayOnce, running: false, turnsDone: 1, lastReply: null, onStop: () => undefined, onEnd: () => undefined })))
    await flush()
    const talk = host.querySelector('button[aria-label="Hold to talk"]') as HTMLButtonElement
    const ptr = (type: string) => new (globalThis as any).MouseEvent(type, { bubbles: true, button: 0 })
    await act(async () => { talk.dispatchEvent(ptr('pointerdown')) })
    await flush()
    await act(async () => { talk.dispatchEvent(ptr('pointerup')) })
    await flush()
    // End-of-speech freeze happens before STT finishes.
    expect(onBeginSayOnce).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
    await act(async () => { release(); await Promise.resolve() })
    await flush()
    await flush()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('next')
  })
  it('an unrelated turn that finishes before acceptance is not this answer', async () => {
    let accept!: (r: DeliveryReceipt) => void
    spoken = 'next'
    const send = vi.fn(() => new Promise<DeliveryReceipt>(resolve => (accept = resolve)))
    const onBeginSayOnce = vi.fn(() => send)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const r = createRoot(host)
    const props = (turnsDone: number) => ({ onSay: vi.fn(), onBeginSayOnce, running: false, turnsDone, lastReply: 'other', onStop: () => undefined, onEnd: () => undefined })
    act(() => r.render(createElement(VoiceCall, props(3))))
    await flush()
    const talk = host.querySelector('button[aria-label="Hold to talk"]') as HTMLButtonElement
    const ptr = (type: string) => new (globalThis as any).MouseEvent(type, { bubbles: true, button: 0 })
    await act(async () => { talk.dispatchEvent(ptr('pointerdown')) })
    await flush()
    await act(async () => { talk.dispatchEvent(ptr('pointerup')) })
    await flush()
    act(() => r.render(createElement(VoiceCall, props(4)))) // someone else's turn ends while the submit is out
    await flush()
    await act(async () => accept({ kind: 'accepted', id: 'cv-3', phase: 'queued', persisted: false, admissionId: 'a' }))
    await flush()
    expect(phase(host)).toBe('thinking') // not spoken: only a turn after acceptance answers it
  })
})
