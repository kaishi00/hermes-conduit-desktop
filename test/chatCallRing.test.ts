// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))
// The live call's props as it was last drawn: the ring it saves with (notifier#1205).
let drawn: { ringId?: string | null; chatId?: string | null } | null = null
vi.mock('../src/renderer/src/components/GptLiveCall', () => ({
  GptLiveCall: (props: { ringId?: string | null; chatId?: string | null }) => {
    drawn = props
    return null
  }
}))

import { consentKey } from '../src/renderer/src/state/consent'
import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface ChatCallState {
  calling: boolean
  start: (ringId?: string) => void
  toggle: () => void
  end: () => void
  resume: (callId: string, call: { turns: never[]; count: number }) => void
  view: (late: { requests: unknown[]; onSend: (text: string) => Promise<boolean | string> }) => unknown
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = (await import(/* @vite-ignore */ component)) as { useChatCall: typeof useChatCall })
})

function mount() {
  const store = new TranscriptStore(emptyTranscript)
  let call: ChatCallState
  const root = createRoot(document.createElement('div'))
  const Probe = () => {
    call = useChatCall({
      profile: 'work', chatId: 'chat-1', liveId: 'chat-1', connected: true, store, running: false, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell: () => undefined
    })
    return call.view({ requests: [], onSend: async () => true }) as null
  }
  act(() => root.render(createElement(Probe)))
  return { call: () => call, unmount: () => act(() => root.unmount()) }
}

afterEach(() => {
  localStorage.clear()
  drawn = null
})

describe("a call from Hermes answered here saves with its ring (notifier#1205)", () => {
  it('passes the ring to the live call, and no other call gets one', () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    localStorage.setItem(consentKey('gpt'), 'true')
    const view = mount()
    act(() => view.call().start('ring-1'))
    expect(drawn).toMatchObject({ ringId: 'ring-1', chatId: 'chat-1' })
    act(() => view.call().end())
    act(() => view.call().start())
    expect(drawn?.ringId).toBeNull()
    act(() => view.call().end())
    act(() => view.call().toggle())
    expect(view.call().calling).toBe(true)
    expect(drawn?.ringId).toBeNull()
    act(() => view.call().end())
    act(() => view.call().resume('desktop-1', { turns: [], count: 2 }))
    expect(drawn?.ringId ?? null).toBeNull()
    view.unmount()
  })
})
