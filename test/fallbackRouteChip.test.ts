// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useChat } from '../src/renderer/src/state/useChat'
import { forgetTranscripts } from '../src/renderer/src/state/transcriptCache'
import { forgetChatLengths } from '../src/renderer/src/state/chatLength'
import { forgetChatNotes } from '../src/renderer/src/state/chatNotes'

/** The open chat's model chip follows Hermes' fallback route (hermes-conduit 4432). */
type Event = { type: string; session_id?: string; payload?: unknown }
let listeners: ((event: Event) => void)[] = []
let infoReads = 0
/** Answers the fallback's session.info; held until released when set. */
let holdInfo: Promise<void> | null = null
/** What the fallback's session.info names; swapped by the tests that need a half route. */
let infoAnswer: Record<string, unknown> = { model: 'glm-5', provider: 'zai' }

beforeEach(() => {
  forgetTranscripts()
  forgetChatLengths()
  forgetChatNotes()
  listeners = []
  infoReads = 0
  holdInfo = null
  infoAnswer = { model: 'glm-5', provider: 'zai' }
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: async (method: string, params: Record<string, unknown>) => {
      if (method === 'session.resume') {
        const id = String(params.session_id)
        return { ok: true, result: { session_id: `live-${id}`, stored_session_id: id, messages: [], info: { model: 'main-model', provider: 'main' } } }
      }
      if (method === 'session.info') {
        infoReads += 1
        if (holdInfo) await holdInfo
        return { ok: true, result: infoAnswer }
      }
      return { ok: true, result: {} }
    },
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 }),
    onEvent: (listener: (event: Event) => void) => {
      listeners.push(listener)
      return () => (listeners = listeners.filter(l => l !== listener))
    }
  }
})

let mounted: { unmount: () => void }[] = []
afterEach(() => {
  mounted.forEach(hook => hook.unmount())
  mounted = []
})

const mount = () => {
  const rendered = renderHook(() => useChat('a', undefined, false, true, false, undefined, 'h1'), {})
  mounted.push(rendered)
  return rendered
}
const emit = async (event: Event) => {
  await act(async () => listeners.forEach(listener => listener(event)))
  await settle()
}

describe('model chip on a fallback (hermes-conduit 4432)', () => {
  it("takes the fallback's route for the chat's own event", async () => {
    const hook = mount()
    await settle()
    await emit({ type: 'status.update', session_id: 'live-a', payload: { kind: 'fallback', text: 'Switching to glm-5' } })
    expect(hook.result().chat.model).toBe('glm-5')
    expect(hook.result().chat.provider).toBe('zai')
  })

  it("reads nothing for another session's fallback or another kind", async () => {
    const hook = mount()
    await settle()
    const before = hook.result().chat.model
    await emit({ type: 'status.update', session_id: 'live-b', payload: { kind: 'fallback' } })
    await emit({ type: 'status.update', session_id: 'live-a', payload: { kind: 'lifecycle', text: 'fallback' } })
    expect(infoReads).toBe(0)
    expect(hook.result().chat.model).toBe(before)
  })

  it('leaves a route that changed while the read was out', async () => {
    let release = () => {}
    holdInfo = new Promise<void>(resolve => (release = resolve))
    const hook = mount()
    await settle()
    await emit({ type: 'status.update', session_id: 'live-a', payload: { kind: 'fallback' } })
    // Hermes' own info names a newer route before the read answers.
    await emit({ type: 'session.info', session_id: 'live-a', payload: { model: 'picked-model', provider: 'other' } })
    await act(async () => release())
    await settle()
    expect(hook.result().chat.model).toBe('picked-model')
  })

  it("leaves a route whose provider alone changed while the read was out (desktop#1705)", async () => {
    let release = () => {}
    holdInfo = new Promise<void>(resolve => (release = resolve))
    const hook = mount()
    await settle()
    await emit({ type: 'status.update', session_id: 'live-a', payload: { kind: 'fallback' } })
    // Same model, another provider: still a newer route than the one asked for.
    await emit({ type: 'session.info', session_id: 'live-a', payload: { model: 'main-model', provider: 'other' } })
    await act(async () => release())
    await settle()
    expect(hook.result().chat.model).toBe('main-model')
    expect(hook.result().chat.provider).toBe('other')
  })

  it("clears the main provider when the fallback's route names none (desktop#1705)", async () => {
    infoAnswer = { model: 'glm-5' }
    const hook = mount()
    await settle()
    expect(hook.result().chat.provider).toBe('main')
    await emit({ type: 'status.update', session_id: 'live-a', payload: { kind: 'fallback' } })
    expect(hook.result().chat.model).toBe('glm-5')
    expect(hook.result().chat.provider).toBeUndefined()
  })
})
