// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { drawKeys } from '../src/renderer/src/state/drawKeys'
import { applyEvent, emptyTranscript, type TranscriptItem, type TranscriptState } from '../src/renderer/src/state/transcript'

// Two rows under one key made React lose one: it stayed on the page after the chat's rows went, so a
// New Chat showed the last chat's words with "What can Hermes do for you?" drawn under them.

const transcriptPath = '../src/renderer/src/components/Transcript.tsx'
let Transcript: Parameters<typeof createElement>[0]

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  Transcript ??= ((await import(/* @vite-ignore */ transcriptPath)) as { Transcript: typeof Transcript }).Transcript
})

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
})

function show(state: TranscriptState, chatId?: string) {
  act(() => root!.render(createElement(Transcript as never, { state, loading: false, error: null, chatId })))
}

describe('rows that share a key', () => {
  it('counts a key seen again in one draw', () => {
    const key = drawKeys()
    expect(['a', 'b', 'a', 'a'].map(key)).toEqual(['a', 'b', 'a\u00011', 'a\u00012'])
    // Each draw counts afresh.
    expect(drawKeys()('a')).toBe('a')
  })

  it('leaves none of the last chat on a New Chat’s empty page', () => {
    const el = document.createElement('div')
    document.body.append(el)
    root = createRoot(el)
    const first = [
      { kind: 'user', key: 'row-0', text: 'First question' },
      { kind: 'assistant', key: 'row-1', text: 'The last chat’s answer', streaming: false },
      { kind: 'user', key: 'row-1', text: 'A row under the same key' },
      { kind: 'assistant', key: 'row-3', text: 'Another answer', streaming: false }
    ] as TranscriptItem[]
    show({ ...emptyTranscript, items: first }, 'chat-a')
    // The rows move round their shared keys, as a resumed chat's do.
    const moved = [first[0]!, { kind: 'assistant', key: 'row-3', text: 'A reply in between', streaming: false }, ...first.slice(1), { kind: 'user', key: 'row-0', text: 'And again' }] as TranscriptItem[]
    show({ ...emptyTranscript, items: moved }, 'chat-a')
    show(emptyTranscript)
    const page = el.querySelector('.transcript-inner')!.textContent ?? ''
    expect(page).toContain('What can Hermes do for you?')
    expect(page).not.toContain('answer')
  })
})

describe('a call numbered as an earlier turn’s', () => {
  it('draws a row of its own, and its result goes to it alone', () => {
    let state = applyEvent({ ...emptyTranscript, running: true }, { type: 'tool.start', payload: { tool_id: 'functions.web_search:0', name: 'web_search' } })
    state = applyEvent(state, { type: 'tool.complete', payload: { tool_id: 'functions.web_search:0', result: 'first turn' } })
    state = applyEvent(state, { type: 'message.complete', payload: { text: 'Done.' } })
    state = applyEvent({ ...state, running: true }, { type: 'tool.start', payload: { tool_id: 'functions.web_search:0', name: 'web_search' } })
    const tools = () => state.items.filter((item): item is Extract<TranscriptItem, { kind: 'tool' }> => item.kind === 'tool')
    expect(new Set(tools().map(tool => tool.key)).size).toBe(2)
    expect(tools().map(tool => tool.status)).toEqual(['done', 'running'])
    state = applyEvent(state, { type: 'tool.complete', payload: { tool_id: 'functions.web_search:0', result: 'second turn' } })
    expect(tools().map(tool => tool.result)).toEqual(['first turn', 'second turn'])
  })

  it('keeps one card for a start sent again while the call runs', () => {
    let state = applyEvent({ ...emptyTranscript, running: true }, { type: 'tool.start', payload: { tool_id: 'call_1', name: 'web_search' } })
    state = applyEvent(state, { type: 'tool.start', payload: { tool_id: 'call_1', name: 'web_search', context: 'prices' } })
    const tools = () => state.items.filter((item): item is Extract<TranscriptItem, { kind: 'tool' }> => item.kind === 'tool')
    expect(tools().map(tool => tool.context)).toEqual(['prices'])
    state = applyEvent(state, { type: 'tool.complete', payload: { tool_id: 'call_1', result: 'done' } })
    expect(tools().map(tool => tool.status)).toEqual(['done'])
  })

  it('draws its own card after a stopped turn left a call under the id', () => {
    let state = applyEvent({ ...emptyTranscript, running: true }, { type: 'tool.start', payload: { tool_id: 'functions.web_search:0', name: 'web_search', context: 'first' } })
    state = applyEvent(state, { type: 'message.interrupted' })
    state = applyEvent({ ...state, running: true }, { type: 'tool.start', payload: { tool_id: 'functions.web_search:0', name: 'web_search' } })
    const tools = state.items.filter((item): item is Extract<TranscriptItem, { kind: 'tool' }> => item.kind === 'tool')
    expect(tools.map(tool => tool.status)).toEqual(['done', 'running'])
    expect(tools[1].context).toBeUndefined()
  })

  it('never takes two running calls with an empty id for one', () => {
    let state = applyEvent({ ...emptyTranscript, running: true }, { type: 'tool.start', payload: { tool_id: '', name: 'terminal' } })
    state = applyEvent(state, { type: 'tool.start', payload: { tool_id: '', name: 'read_file' } })
    expect(state.items.filter(item => item.kind === 'tool')).toHaveLength(2)
  })

  it('keys apart the calls Hermes sends with an empty id', () => {
    // Hermes sends `tool_id: ""` for a call the provider gave no id (gateway/run_turn_progress.py).
    let state = applyEvent({ ...emptyTranscript, running: true }, { type: 'tool.start', payload: { tool_id: '', name: 'terminal' } })
    state = applyEvent(state, { type: 'tool.complete', payload: { tool_id: '', result: 'one' } })
    state = applyEvent(state, { type: 'tool.start', payload: { tool_id: '', name: 'terminal' } })
    const tools = state.items.filter(item => item.kind === 'tool')
    expect(new Set(tools.map(tool => tool.key)).size).toBe(2)
  })
})
