// @vitest-environment happy-dom
import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useChat } from '../src/renderer/src/state/useChat'
import { dockedChatGone, useKeptWaiting } from '../src/renderer/src/state/keptHosts'
import type { KeptHost } from '../src/shared/ipc'
import { useWaiting } from '../src/renderer/src/state/useNeedsYou'
import { noteChatGone, resetNeedsYou, rowGone, waitingFromResponse } from '../src/renderer/src/state/needsYou'
import { forgetTranscripts } from '../src/renderer/src/state/transcriptCache'
import { forgetChatLengths } from '../src/renderer/src/state/chatLength'
import { forgetReadsAhead } from '../src/renderer/src/state/readAhead'

// An approval Needs you lists for a chat whose runtime ended (a Kanban worker, say) opened a blank chat with Hermes'
// raw "session not found", and the approval stayed listed with no way to answer it.

const NOW = Date.now()
const approval = { id: 'w1', kind: 'approval', session_ids: ['gone-1'], title: 'Tidy the release notes', summary: 'Write to a protected file', questions: 0, at: NOW / 1000 - 60 }
const question = { id: 'q1', kind: 'question', session_ids: ['gone-1'], title: 'Tidy the release notes', summary: 'Ship it?', questions: 1, at: NOW / 1000 - 60 }

// Hermes' 4007 is also "retry resume", so the open asks again twice (400 ms, 1.2 s) before it gives up.
const waitOutRetries = () => act(async () => void (await new Promise(resolve => setTimeout(resolve, 1_800))))

let listed: unknown[] = []
let resumeOutcome: unknown = { ok: false, error: 'session not found', code: 4007 }

beforeEach(() => {
  forgetTranscripts()
  forgetChatLengths()
  forgetReadsAhead()
  resetNeedsYou()
  listed = [approval, question]
  resumeOutcome = { ok: false, error: 'session not found', code: 4007 }
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: async (method: string) => (method === 'session.resume' ? resumeOutcome : { ok: true, result: {} }),
    httpOutcome: async (_method: string, path: string) =>
      path.includes('/waiting') ? { ok: true, result: { waiting: listed } } : { ok: true, result: { messages: [] } },
    onEvent: () => () => undefined,
    onChatGone: () => () => undefined
  }
})

const mount = (id: string | null) =>
  renderHook(({ id }: { id: string | null }) => ({ chat: useChat(id, undefined, false, true, false, undefined, 'https://hermes.example:9119'), waiting: useWaiting(true, ['atlas']) }), { id })

describe('opening a Needs you approval whose chat is gone', () => {
  it('says the chat is gone, and the approval leaves the list while a question in that chat stays', async () => {
    const hook = mount(null)
    await settle()
    expect(hook.result().waiting.rows.map(r => r.id)).toEqual(['w1', 'q1'])
    hook.rerender({ id: 'gone-1' })
    await waitOutRetries()
    await settle()
    expect(hook.result().chat.error).toBe('This chat is no longer on your Hermes host.')
    expect(hook.result().chat.chatGone).toBe(true)
    expect(hook.result().waiting.rows.map(r => r.id)).toEqual(['q1'])
    hook.unmount()
  })

  it('keeps the approval when the open fails for another reason', async () => {
    resumeOutcome = { ok: false, error: 'busy', code: 5000 }
    const hook = mount(null)
    await settle()
    hook.rerender({ id: 'gone-1' })
    await settle()
    await settle()
    expect(hook.result().chat.error).toBe('busy')
    expect(hook.result().chat.chatGone).toBe(false)
    expect(hook.result().waiting.rows.map(r => r.id)).toEqual(['w1', 'q1'])
    hook.unmount()
  })
})

describe('an approval in a chat found gone', () => {
  const [row] = waitingFromResponse({ waiting: [approval] }, 'atlas')
  it('is gone only for a wait that began before the chat was found gone', () => {
    expect(rowGone(row)).toBe(false)
    noteChatGone(['gone-1'], NOW)
    expect(rowGone(row)).toBe(true)
    const [later] = waitingFromResponse({ waiting: [{ ...approval, at: NOW / 1000 + 600 }] }, 'atlas')
    expect(rowGone(later)).toBe(false)
  })
  it('is not another chat’s', () => {
    noteChatGone(['other'], NOW)
    expect(rowGone(row)).toBe(false)
  })
})

describe('another combined host’s approval for a chat found gone', () => {
  const HOST_A = 'https://a.example'
  const HOST_B = 'https://b.example'
  const onHost = (host: string) => waitingFromResponse({ waiting: [approval] }, 'atlas').map(row => ({ ...row, host }))

  it('is keyed by host: the same chat id on another host stays listed', () => {
    const [a] = onHost(HOST_A)
    const [b] = onHost(HOST_B)
    noteChatGone(['gone-1'], NOW, HOST_A)
    expect(rowGone(a)).toBe(true)
    expect(rowGone(b)).toBe(false)
    // This host's own row (no host) is not another host's either.
    expect(rowGone(waitingFromResponse({ waiting: [approval] }, 'atlas')[0])).toBe(false)
  })

  it('leaves useKeptWaiting at once when its docked chat says it is gone, and a question stays', async () => {
    const keptHttp = async (_url: string, path: string) =>
      path.startsWith('/api/profiles') ? { ok: true, result: { profiles: ['default'] } } : { ok: true, result: { waiting: [approval, question] } }
    ;(window as unknown as { conduit: unknown }).conduit = { keptHttp, onEvent: () => () => undefined }
    const hook = renderHook(() => useKeptWaiting([{ url: HOST_A, state: 'live' } as KeptHost]), undefined)
    await settle()
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['w1', 'q1'])
    // The docked chat's page said its chat isn't there (the pane hears it through its frame).
    act(() => dockedChatGone({ host: HOST_A, id: 'gone-1' }))
    await settle()
    expect(hook.result().map(r => r.id)).toEqual(['q1'])
    hook.unmount()
  })

  it('leaves it too when the window was on the shown address of the same Hermes (issue 1300)', async () => {
    // One Hermes at the shown address and a kept one: the shown list's rows carry no host, the kept list's carry
    // theirs. A chat window opened from the shown list names the shown address, so the no-host mark is the only one
    // that reaches the kept address's row for the same chat.
    const keptHttp = async (_url: string, path: string) =>
      path.startsWith('/api/profiles') ? { ok: true, result: { profiles: ['default'] } } : { ok: true, result: { waiting: [approval, question] } }
    let reported: ((gone: { id: string; host?: string }) => void) | null = null
    ;(window as unknown as { conduit: unknown }).conduit = {
      httpOutcome: async (_method: string, path: string) =>
        path.includes('/waiting') ? { ok: true, result: { waiting: [approval, question] } } : { ok: true, result: { messages: [] } },
      keptHttp,
      onEvent: () => () => undefined,
      onChatGone: (listener: (gone: { id: string; host?: string }) => void) => {
        reported = listener
        return () => {
          reported = null
        }
      }
    }
    const hook = renderHook(
      () => ({ shown: useWaiting(true, ['atlas']), kept: useKeptWaiting([{ url: HOST_B, state: 'live' } as KeptHost]) }),
      undefined
    )
    await settle()
    await settle()
    expect(hook.result().shown.rows.map(r => r.id)).toEqual(['w1', 'q1'])
    expect(hook.result().kept.map(r => r.id)).toEqual(['w1', 'q1'])
    // The chat window opened from the shown list found its chat gone and names the shown address.
    act(() => reported!({ id: 'gone-1', host: HOST_A }))
    await settle()
    expect(hook.result().shown.rows.map(r => r.id)).toEqual(['q1'])
    expect(hook.result().kept.map(r => r.id)).toEqual(['q1'])
    hook.unmount()
  })
})
