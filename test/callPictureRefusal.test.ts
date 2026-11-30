// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEND_REFUSED } from '../src/renderer/src/state/slash'

vi.mock('../src/renderer/src/state/voiceList', () => ({
  tagVoiceSession: async () => undefined,
  archiveClassicChat: async () => undefined
}))
vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))
vi.mock('../src/renderer/src/state/picture', () => ({
  stageFile: async (file: File, id: string) => ({ kind: 'image', id, name: file.name }),
  modelFrame: async () => 'frame'
}))
let say: ((words: string) => void) | null = null
let pick: ((file: File) => void) | null = null
vi.mock('../src/renderer/src/components/VoiceCall', () => ({
  VoiceCall: (props: { onSay: (words: string) => void; pictureControls: ReactElement<{ onPick: (file: File) => void }> }) => {
    say = props.onSay
    pick = props.pictureControls.props.onPick
    return null
  }
}))

import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The node tsconfig has no JSX, so ChatCall.tsx's own type can't be imported here: the fields these tests use.
interface ChatCallState {
  calling: boolean
  start: () => void
  end: () => void
  view: (late: { requests: unknown[]; onSend: (text: string, attachments: unknown[]) => Promise<boolean | string> }) => unknown
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = (await import(/* @vite-ignore */ component)) as { useChatCall: typeof useChatCall })
})

type Send = (text: string, attachments: unknown[]) => Promise<boolean | string>
// Every mounted root, unmounted after each test, a failing one included (test/voiceModeSync.test.ts).
const roots: ReturnType<typeof createRoot>[] = []
function mount(send: Send, tell: (line: string) => void) {
  const store = new TranscriptStore(emptyTranscript)
  let call: ChatCallState
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  const Probe = () => {
    call = useChatCall({
      profile: 'work', chatId: 'chat-a', liveId: 'chat-a', connected: true, store, running: false, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell
    } as never)
    return call.view({ requests: [], onSend: send }) as null
  }
  act(() => root.render(createElement(Probe)))
  return { call: () => call }
}

const picture = () => new File(['x'], 'Picture.png', { type: 'image/png' })

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  localStorage.clear()
  say = null
  pick = null
})

describe('a call’s picture on a send that didn’t go (issue 806)', () => {
  it('puts the picture back and says nothing more when the send refused', async () => {
    const sent: unknown[][] = []
    let outcome: boolean | string = SEND_REFUSED
    const tell = vi.fn()
    const view = mount(async (_text, attachments) => (sent.push(attachments), outcome), tell)
    act(() => view.call().start())
    await act(async () => pick!(picture()))
    await act(async () => say!('/new'))
    expect(sent[0]).toHaveLength(1)
    expect(tell).not.toHaveBeenCalled()
    outcome = true
    await act(async () => say!('What is this?'))
    expect(sent[1]).toHaveLength(1)
  })

  it('puts the picture back and says the words didn’t go when the send failed', async () => {
    const sent: unknown[][] = []
    let outcome: boolean | string = false
    const tell = vi.fn()
    const view = mount(async (_text, attachments) => (sent.push(attachments), outcome), tell)
    act(() => view.call().start())
    await act(async () => pick!(picture()))
    await act(async () => say!('What is this?'))
    expect(tell).toHaveBeenCalledWith('That didn’t reach the chat. Try again.')
    outcome = true
    await act(async () => say!('What is this?'))
    expect(sent[1]).toHaveLength(1)
  })

  it('never carries an old picture into the next call when the send fails after hang-up', async () => {
    const sent: unknown[][] = []
    let resolve: (outcome: boolean | string) => void = () => undefined
    let late = true
    const view = mount((_text, attachments) => {
      sent.push(attachments)
      return late ? new Promise(done => (resolve = done)) : Promise.resolve(true)
    }, () => undefined)
    act(() => view.call().start())
    await act(async () => pick!(picture()))
    act(() => say!('What is this?'))
    act(() => view.call().end())
    await act(async () => resolve(false))
    late = false
    act(() => view.call().start())
    await act(async () => say!('Hello again'))
    expect(sent[1]).toHaveLength(0)
  })

  it('never hands the first call’s picture to a second call started before its send failed (desktop#888)', async () => {
    const sent: unknown[][] = []
    let resolve: (outcome: boolean | string) => void = () => undefined
    let late = true
    const view = mount((_text, attachments) => {
      sent.push(attachments)
      return late ? new Promise(done => (resolve = done)) : Promise.resolve(true)
    }, () => undefined)
    act(() => view.call().start())
    await act(async () => pick!(picture()))
    act(() => say!('What is this?'))
    act(() => view.call().end())
    late = false
    // The second call is running, and has no picture of its own waiting, when the first send fails.
    act(() => view.call().start())
    await act(async () => resolve(false))
    await act(async () => say!('Hello again'))
    expect(sent[1]).toHaveLength(0)
  })

  it('keeps a picture picked while the failing send was in flight', async () => {
    const sent: unknown[][] = []
    let resolve: (outcome: boolean | string) => void = () => undefined
    let late = true
    const view = mount((_text, attachments) => {
      sent.push(attachments)
      return late ? new Promise(done => (resolve = done)) : Promise.resolve(true)
    }, () => undefined)
    act(() => view.call().start())
    await act(async () => pick!(new File(['old'], 'Old.png', { type: 'image/png' })))
    act(() => say!('What is this?'))
    await act(async () => pick!(new File(['new'], 'New.png', { type: 'image/png' })))
    await act(async () => resolve(false))
    late = false
    await act(async () => say!('And this?'))
    expect(sent[1]).toEqual([expect.objectContaining({ name: 'New.png' })])
  })
})
