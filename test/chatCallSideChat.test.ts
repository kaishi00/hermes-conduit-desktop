// @vitest-environment happy-dom
import { act, createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))
vi.mock('../src/renderer/src/state/voiceList', () => ({
  archiveClassicChat: async () => undefined,
  tagVoiceSession: async () => undefined
}))
// Whether the chat a call starts from is long, as the host would answer it; the chats asked about.
let long = true
const asked: (string | null | undefined)[] = []
vi.mock('../src/renderer/src/state/callSideChat', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/callSideChat')>()),
  callWantsSideChat: async (_profile: string | undefined, chatId: string | null | undefined) => {
    asked.push(chatId)
    return long
  }
}))
// The live call's props as it was last drawn.
type Drawn = { chatId?: string | null; requestChatId?: string | null; sideChatId?: string | null; onSay: (words: string) => void; onLeft?: (requests: string[]) => void }
let drawn: Drawn | null = null
// What the call still holds for the chat when it ends: handed over as it unmounts, as a live call does.
const pending: string[] = []
vi.mock('../src/renderer/src/components/GptLiveCall', async () => {
  const { useEffect } = await import('react')
  return {
    GptLiveCall: (props: Drawn) => {
      drawn = props
      useEffect(() => () => {
        if (pending.length) props.onLeft?.(pending.splice(0))
      }, [])
      return null
    }
  }
})
// The side chat: its sends, and the chat they make.
const sideSends: string[] = []
let bridgeOn = false
let bridgeMounts = 0
vi.mock('../src/renderer/src/components/CallChatBridge', async () => {
  const { TranscriptStore } = await import('../src/renderer/src/state/transcriptStore')
  const { emptyTranscript } = await import('../src/renderer/src/state/transcript')
  const store = new TranscriptStore(emptyTranscript)
  return {
    CallChatBridge: ({ onData, onCreated }: { onData: (data: unknown) => void; onCreated?: (id: string) => void }) => {
      useEffect(() => {
        bridgeOn = true
        bridgeMounts++
        onData({
          store, liveId: 'side-live', storedId: null, running: false, stop: () => undefined, noteCorrection: () => undefined,
          send: async (text: string) => {
            sideSends.push(text)
            onCreated?.('side-1')
            return 'side-1'
          }
        })
        return () => {
          bridgeOn = false
          onData(null)
        }
      }, [])
      return null
    }
  }
})

import { consentKey } from '../src/renderer/src/state/consent'
import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface ChatCallState {
  calling: boolean
  start: (ringId?: string) => void
  end: () => void
  view: (late: { requests: unknown[]; onSend: (text: string) => Promise<boolean | string> }) => unknown
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = (await import(/* @vite-ignore */ component)) as { useChatCall: typeof useChatCall })
})

const homeSends: string[] = []
function mount() {
  const store = new TranscriptStore(emptyTranscript)
  let call: ChatCallState
  let setChat: (id: string) => void = () => undefined
  const root = createRoot(document.createElement('div'))
  const Probe = () => {
    const [chatId, setChatId] = useState('chat-1')
    setChat = setChatId
    call = useChatCall({
      profile: 'work', chatId, liveId: chatId, connected: true, store, running: false, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell: () => undefined
    })
    return call.view({
      requests: [],
      onSend: async (text: string) => {
        homeSends.push(text)
        return true
      }
    }) as null
  }
  act(() => root.render(createElement(Probe)))
  return { call: () => call, setChat: (id: string) => setChat(id), unmount: () => act(() => root.unmount()) }
}
const settle = () => act(async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
})

afterEach(() => {
  localStorage.clear()
  drawn = null
  long = true
  asked.length = 0
  sideSends.length = 0
  homeSends.length = 0
  bridgeMounts = 0
})

describe("a long chat's call runs its requests in a side chat (notifier issue 1247)", () => {
  it('asks about the chat the call starts in, even when that chat was picked in the same click', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => {
      view.setChat('chat-2')
      view.call().start()
    })
    await settle()
    expect(asked).toEqual(['chat-2'])
    view.unmount()
  })

  it("has no request chat while it decides, then the side chat's once made; a short chat's is the chat", async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    expect(drawn?.requestChatId).toBeNull()
    await settle()
    expect(drawn?.requestChatId).toBeNull()
    act(() => drawn?.onSay('Check the build'))
    await settle()
    expect(sideSends[0]).toContain('Check the build')
    expect(homeSends).toEqual([])
    expect(drawn).toMatchObject({ requestChatId: 'side-1', sideChatId: 'side-1', chatId: 'chat-1' })
    act(() => view.call().end())
    long = false
    act(() => view.call().start())
    await settle()
    expect(drawn?.requestChatId).toBe('chat-1')
    view.unmount()
  })

  it('sends what the call left at hang-up into its side chat, not the chat', async () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start())
    await settle()
    act(() => drawn?.onSay('First'))
    await settle()
    pending.push('Then this')
    act(() => view.call().end())
    await settle()
    expect(sideSends.at(-1)).toContain('Then this')
    expect(homeSends).toEqual([])
    // The same side chat, kept through the hang-up: a remount would forget a reply still running.
    expect(bridgeMounts).toBe(1)
    await settle()
    expect(bridgeOn).toBe(false)
    view.unmount()
  })
})
