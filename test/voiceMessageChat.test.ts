// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useChat } from '../src/renderer/src/state/useChat'
import { forgetTranscripts } from '../src/renderer/src/state/transcriptCache'
import { forgetChatLengths } from '../src/renderer/src/state/chatLength'
import { useTranscript } from '../src/renderer/src/state/transcriptStore'
import { voicePromptText } from '../src/renderer/src/state/voice'
import type { StagedAttachment } from '../src/renderer/src/state/attachments'
import { setTurnSurfaceHost } from '../src/renderer/src/state/turnSurface'

/**
 * A voice message goes to the chat Send was clicked in. Hermes transcribes it first, and a chat opened in the same
 * window meanwhile once got the message (Darren Mitchell's report, 2026-12-10): the send is bound to its chat's session
 * as it starts, and the words follow it there.
 */

type Event = { type: string; session_id?: string; payload?: unknown }
type Call = { method: string; params: Record<string, unknown> }
let calls: Call[] = []

beforeEach(() => {
  forgetTranscripts()
  forgetChatLengths()
  calls = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'session.resume') {
        const stored = String(params.session_id)
        return { ok: true, result: { session_id: `live-${stored}`, stored_session_id: stored, messages: [] } }
      }
      if (method === 'file.attach') return { ok: true, result: { path: `/tmp/${String(params.name)}` } }
      if (method === 'prompt.submit') return { ok: true, result: { status: 'accepted' } }
      return { ok: true, result: {} }
    },
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 }),
    onEvent: (_listener: (event: Event) => void) => () => undefined
  }
})

let mounted: { unmount: () => void }[] = []
afterEach(() => {
  mounted.forEach(hook => hook.unmount())
  mounted = []
})

const chatShowing = ({ id }: { id: string }) => {
  const chat = useChat(id, undefined, false, true, false, undefined, 'h1')
  return { ...chat, transcript: useTranscript(chat.transcriptStore) }
}

const file: StagedAttachment = { id: 'voice-1', name: 'voice-message.webm', kind: 'file', mime: 'audio/webm', size: 3, base64: 'AAAA' }

describe('a voice message whose words are still being transcribed', () => {
  it('goes to the chat it was sent from when another chat opens before Hermes has heard it', async () => {
    const hook = renderHook(chatShowing, { id: 'a' })
    mounted.push(hook)
    await settle()
    let hear: (words: string) => void = () => undefined
    const words = new Promise<string>(resolve => (hear = resolve))

    let sending: Promise<unknown> = Promise.resolve()
    act(() => {
      sending = hook.result().send(voicePromptText(4, ''), [file], undefined, { voiceWords: { seconds: 4, words } })
    })
    await settle()
    // Its bubble is in chat A at once, before the words.
    expect(hook.result().transcript.items.find(i => i.kind === 'user')).toMatchObject({ pending: true })

    // Chat B opens in the same window, then Hermes has heard it.
    hook.rerender({ id: 'b' })
    await settle()
    await act(async () => {
      hear('book the table for eight')
      await sending
    })

    const prompts = calls.filter(c => c.method === 'prompt.submit')
    expect(prompts).toHaveLength(1)
    expect(prompts[0]!.params.session_id).toBe('live-a')
    expect(String(prompts[0]!.params.text)).toContain('[Voice message, 0:04. Transcript:]\nbook the table for eight')
    expect(calls.filter(c => c.method === 'file.attach').map(c => c.params.session_id)).toEqual(['live-a'])
    // Chat B's transcript never gets it.
    expect(hook.result().transcript.items.filter(i => i.kind === 'user')).toEqual([])
  })

  it('shows its words in its bubble once Hermes has heard them, and goes without them when Hermes heard nothing', async () => {
    const hook = renderHook(chatShowing, { id: 'a' })
    mounted.push(hook)
    await settle()
    let hear: (words: string) => void = () => undefined
    const words = new Promise<string>(resolve => (hear = resolve))
    let sending: Promise<unknown> = Promise.resolve()
    act(() => {
      sending = hook.result().send(voicePromptText(4, ''), [file], undefined, { voiceWords: { seconds: 4, words } })
    })
    await settle()
    await act(async () => {
      hear('see you at eight')
      await sending
    })
    const row = hook.result().transcript.items.find(i => i.kind === 'user')
    expect(row && 'text' in row ? row.text : '').toContain('see you at eight')

    calls = []
    await act(async () => {
      await hook.result().send(voicePromptText(2, ''), [file], undefined, { voiceWords: { seconds: 2, words: Promise.reject(new Error('no words')) } })
    })
    const prompt = calls.find(c => c.method === 'prompt.submit')
    expect(String(prompt?.params.text)).toContain('[Voice message, 0:02. No transcript: listen to the attached audio file if you can.]')
  })
})

describe('a voice message whose dashboard is switched away while Hermes hears it (desktop issue 1589)', () => {
  // Main as it routes a window's calls: an unpinned call runs on whichever dashboard is shown when it's sent, a pinned
  // one only on its own (pinnedHostMatches), and the other Hermes doesn't know this chat's session.
  let shown = 'h1'
  let sent: (Call & { on: string })[] = []
  beforeEach(() => {
    shown = 'h1'
    setTurnSurfaceHost('h1')
    sent = []
    ;(window as unknown as { conduit: unknown }).conduit = {
      rpcOutcome: async (method: string, params: Record<string, unknown>, host?: string) => {
        if (host !== undefined && host !== shown) return { ok: false, error: 'That Hermes is no longer shown.' }
        sent.push({ method, params, on: shown })
        if (method === 'session.resume') {
          const stored = String(params.session_id)
          return { ok: true, result: { session_id: `live-${stored}`, stored_session_id: stored, messages: [] } }
        }
        if (shown !== 'h1' && String(params.session_id ?? '').startsWith('live-')) return { ok: false, error: 'session not found', code: 4001 }
        if (method === 'file.attach') return { ok: true, result: { path: `/tmp/${String(params.name)}` } }
        if (method === 'prompt.submit') return { ok: true, result: { status: 'accepted' } }
        return { ok: true, result: {} }
      },
      httpOutcome: async (method: string, path: string, _body: unknown, _timeout: unknown, host?: string) => {
        if (host !== undefined && host !== shown) return { ok: false, error: 'That Hermes is no longer shown.' }
        sent.push({ method: `${method} ${path}`, params: {}, on: shown })
        return { ok: false, error: 'none', code: 404 }
      },
      onEvent: (_listener: (event: Event) => void) => () => undefined
    }
  })

  it('never reaches the Hermes shown now: the rest of its send is refused, and the send says it did not go', async () => {
    const hook = renderHook(chatShowing, { id: 'a' })
    await settle()
    let hear: (words: string) => void = () => undefined
    const words = new Promise<string>(resolve => (hear = resolve))
    let sending: Promise<unknown> = Promise.resolve()
    act(() => {
      sending = hook.result().send(voicePromptText(4, ''), [file], undefined, { voiceWords: { seconds: 4, words } })
    })
    await settle()
    expect(sent.filter(c => c.method === 'file.attach').map(c => c.on)).toEqual(['h1'])

    // The dashboard switch: main shows h2, and the window's chats are drawn again (the Shell's remount).
    const before = sent.length
    shown = 'h2'
    setTurnSurfaceHost('h2')
    hook.unmount()
    let outcome: unknown
    await act(async () => {
      hear('book the table for eight')
      outcome = await sending
    })

    expect(sent.slice(before)).toEqual([])
    expect(outcome).toBe(false)
  })

  it('still goes when the dashboard it was made on stays shown', async () => {
    const hook = renderHook(chatShowing, { id: 'a' })
    mounted.push(hook)
    await settle()
    let outcome: unknown
    await act(async () => {
      outcome = await hook.result().send(voicePromptText(4, ''), [file], undefined, { voiceWords: { seconds: 4, words: Promise.resolve('hello') } })
    })
    expect(outcome).not.toBe(false)
    expect(sent.filter(c => c.method === 'prompt.submit').map(c => [c.on, c.params.session_id])).toEqual([['h1', 'live-a']])
  })
})
