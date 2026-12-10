// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

// A voice message goes to the chat Send was clicked in (Darren Mitchell's report, 2026-12-10): it was handed to the
// composer's chat only once Hermes had transcribed it, by when another chat could be shown in the same composer.
const recording = { blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' }), mime: 'audio/webm', duration: 3 }
vi.mock('../src/renderer/src/state/useRecorder', () => ({
  useRecorder: () => ({
    recording: true,
    elapsed: 0,
    onLevel: () => () => undefined,
    error: null,
    start: async () => undefined,
    stop: async () => recording,
    cancel: () => undefined,
    clearError: () => undefined
  })
}))
let hear: (words: string) => void = () => undefined
vi.mock('../src/renderer/src/state/voice', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/voice')>()),
  transcribe: () => new Promise<string>(resolve => (hear = resolve))
}))

let roots: Root[] = []
beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = { platform: 'linux' }
})
afterEach(() => {
  act(() => roots.forEach(root => root.unmount()))
  roots = []
  document.body.innerHTML = ''
  delete (window as unknown as { conduit?: unknown }).conduit
})

describe('a voice message sent', () => {
  it('is handed to its chat as Send is clicked, with its words following, never to a chat shown after', async () => {
    const path = '../src/renderer/src/components/Composer'
    const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    const sendA = vi.fn((..._args: unknown[]) => undefined)
    const sendB = vi.fn((..._args: unknown[]) => undefined)
    const draw = (chat: string, onSend: typeof sendA) =>
      act(() =>
        root.render(
          createElement(Composer as never, {
            placeholder: 'Message',
            running: false,
            disabled: false,
            onSend,
            onStop: () => undefined,
            focusKey: chat,
            canAttach: true,
            voice: {}
          } as never)
        )
      )
    draw('chat-a', sendA)
    await settle()

    act(() => {
      host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    await settle()
    await new Promise(resolve => setTimeout(resolve, 20))
    await settle()

    // Handed to chat A before Hermes has heard it.
    expect(sendA).toHaveBeenCalledTimes(1)
    const [text, files, extras] = sendA.mock.calls[0] as [string, { kind: string }[], { voiceWords?: { seconds: number; words: Promise<string> } }]
    expect(text).toMatch(/^\[Voice message, 0:03\./)
    expect(files[0]?.kind).toBe('file')
    expect(extras.voiceWords?.seconds).toBe(3)

    // Chat B shown in the same composer, then the words come: they belong to chat A's send.
    draw('chat-b', sendB)
    await settle()
    hear('meet at noon')
    await expect(extras.voiceWords!.words).resolves.toBe('meet at noon')
    await settle()
    expect(sendB).not.toHaveBeenCalled()
    expect(sendA).toHaveBeenCalledTimes(1)
  })
})
