// @vitest-environment happy-dom
/**
 * Classic once path owns recovery in VoiceCall. ChatCall.sayToChat must not
 * toast "Try again" on sent===false when once is set (blind resend / second row).
 */
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEND_REFUSED } from '../src/renderer/src/state/slash'
import type { DeliveryReceipt } from '../src/renderer/src/state/classicDelivery'

vi.mock('../src/renderer/src/state/voiceList', () => ({
  tagVoiceSession: async () => undefined,
  archiveClassicChat: async () => undefined
}))
vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))
vi.mock('../src/renderer/src/state/picture', () => ({
  stageFile: async (file: File, id: string) => ({ kind: 'image', id, name: file.name }),
  modelFrame: async () => 'frame'
}))

type BeginOnce = () => (words: string) => Promise<DeliveryReceipt>
let beginOnce: BeginOnce | null = null
let say: ((words: string) => void) | null = null
vi.mock('../src/renderer/src/components/VoiceCall', () => ({
  VoiceCall: (props: {
    onSay: (words: string) => void
    onBeginSayOnce?: BeginOnce
    pictureControls: ReactElement
  }) => {
    say = props.onSay
    beginOnce = props.onBeginSayOnce ?? null
    return null
  }
}))

import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface ChatCallState {
  calling: boolean
  start: () => void
  end: () => void
  view: (late: {
    requests: unknown[]
    onSend: (
      text: string,
      attachments: unknown[],
      opts?: { once?: { id: string; stillBound: () => boolean; onReceipt: (r: DeliveryReceipt) => void } }
    ) => Promise<boolean | string | typeof SEND_REFUSED>
  }) => unknown
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = (await import(/* @vite-ignore */ component)) as { useChatCall: typeof useChatCall })
})

type Send = (
  text: string,
  attachments: unknown[],
  opts?: { once?: { id: string; stillBound: () => boolean; onReceipt: (r: DeliveryReceipt) => void } }
) => Promise<boolean | string | typeof SEND_REFUSED>

const roots: ReturnType<typeof createRoot>[] = []
function mount(send: Send, tell: (line: string) => void) {
  const store = new TranscriptStore(emptyTranscript)
  let call: ChatCallState
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  const Probe = () => {
    call = useChatCall({
      profile: 'work',
      chatId: 'chat-a',
      liveId: 'chat-a',
      connected: true,
      store,
      running: false,
      turnsDone: 0,
      onStop: () => undefined,
      onCorrected: () => undefined,
      tell
    } as never)
    return call.view({ requests: [], onSend: send }) as null
  }
  act(() => root.render(createElement(Probe)))
  return { call: () => call }
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  try {
    localStorage?.clear?.()
  } catch {
    /* happy-dom/node without storage */
  }
  say = null
  beginOnce = null
})

const tryAgain = 'That didn’t reach the chat. Try again.'

describe('Classic once: no blind “Try again” toast', () => {
  it('once + send false (unknown/refused transport) restores picture only; never tell()', async () => {
    const tell = vi.fn()
    const onceOpts: unknown[] = []
    const view = mount(async (_text, _att, opts) => {
      onceOpts.push(opts?.once ?? null)
      // Simulate useChat once path: transport loss / plain false; onReceipt may already have fired.
      opts?.once?.onReceipt({ kind: 'unknown', id: opts.once.id })
      return false
    }, tell)
    act(() => view.call().start())
    expect(beginOnce).toBeTypeOf('function')
    let receipt: DeliveryReceipt | undefined
    await act(async () => {
      const sendOnce = beginOnce!()
      receipt = await sendOnce('next')
    })
    expect(onceOpts[0]).toMatchObject({ id: expect.stringMatching(/^cv-/) })
    expect(receipt).toMatchObject({ kind: 'unknown' })
    expect(tell).not.toHaveBeenCalled()
    expect(tell).not.toHaveBeenCalledWith(tryAgain)
  })

  it('once + SEND_REFUSED also never tell()s Try again', async () => {
    const tell = vi.fn()
    const view = mount(async (_text, _att, opts) => {
      opts?.once?.onReceipt({ kind: 'refused', id: opts.once.id, reason: 'send_refused' })
      return SEND_REFUSED
    }, tell)
    act(() => view.call().start())
    await act(async () => {
      await beginOnce!()('yes')
    })
    expect(tell).not.toHaveBeenCalled()
  })

  it('non-once callSay still tell()s Try again on plain false (legacy path unchanged)', async () => {
    const tell = vi.fn()
    const view = mount(async () => false, tell)
    act(() => view.call().start())
    await act(async () => say!('What is this?'))
    expect(tell).toHaveBeenCalledWith(tryAgain)
  })
})
