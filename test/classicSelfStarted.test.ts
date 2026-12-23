// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SelfStartedTurns } from '../src/renderer/src/state/selfStartedTurns'
import { applyEvent, emptyTranscript, addPendingUser, type TranscriptState } from '../src/renderer/src/state/transcript'

/** One line the call says, held until the test finishes it. */
const lines = vi.hoisted(() => [] as { words: string; finish: () => void }[])
const mic = vi.hoisted(() => ({
  elapsed: 0,
  words: 'my request',
  level: (_value: number) => {},
  start: vi.fn(async () => true),
  stop: vi.fn(async () => ({ live: Promise.resolve(mic.words), duration: 1 })),
  onLevel: (callback: (level: number) => void) => { mic.level = callback; return () => {} },
  recording: true,
  cancel: vi.fn()
}))
vi.mock('../src/renderer/src/state/useRecorder', () => ({ useRecorder: () => mic }))
vi.mock('../src/renderer/src/state/dictationVocabulary', () => ({ vocabularyReady: async () => {}, applyCorrections: (text: string) => text }))
vi.mock('../src/renderer/src/state/speechOutput', () => ({ speechOutput: () => 'computer' }))
vi.mock('../src/renderer/src/state/speechServerSpeech', async original => ({
  ...await original<object>(),
  speakHere: (words: string) => {
    let finish!: () => void
    const done = new Promise<void>(resolve => { finish = resolve })
    lines.push({ words, finish })
    return { stop: () => {}, done }
  }
}))

/** The chat as the app holds it: real transcript events, and a count of finished turns. */
class Chat {
  state: TranscriptState = emptyTranscript
  done = 0
  start() { this.state = applyEvent(this.state, { type: 'message.start', payload: {} }) }
  send(text: string) { this.state = addPendingUser(this.state, text) }
  interim(text: string) { this.state = applyEvent(this.state, { type: 'message.interim', payload: { text } }) }
  finish(text: string, status = 'complete') {
    this.state = applyEvent(this.state, { type: 'message.complete', payload: { text, status } })
    this.done++
  }
}

describe('which turns Hermes started itself', () => {
  const chat = () => {
    const it = new Chat()
    it.send('look into it')
    it.start()
    it.finish('A helper is on it.')
    return it
  }

  it('answers one with no message, once, by its last words', () => {
    const c = chat()
    const turns = new SelfStartedTurns(c.state.items, false)
    c.start()
    c.interim('Reading what it found.')
    c.finish('The helper found it.')
    expect(turns.end(c.state.items)).toBe('The helper found it.')
    expect(turns.end(c.state.items)).toBeNull()
  })

  it('leaves out an answer to a message, steps on the way included', () => {
    const c = chat()
    const turns = new SelfStartedTurns(c.state.items, false)
    c.send('and the logs?')
    c.start()
    c.interim('Checking.')
    c.finish('Rotated.')
    expect(turns.end(c.state.items)).toBeNull()
  })

  it('tells a message typed meanwhile from the turn it ran in', () => {
    const c = chat()
    const turns = new SelfStartedTurns(c.state.items, false)
    c.start()
    c.send('thanks')
    c.finish('The helper found it.')
    expect(turns.end(c.state.items)).toBe('The helper found it.')
    c.start()
    c.finish('Any time.')
    expect(turns.end(c.state.items)).toBeNull()
  })

  it('leaves out a stopped or failed turn, one that says nothing, and one already running', () => {
    for (const status of ['interrupted', 'error']) {
      const c = chat()
      const turns = new SelfStartedTurns(c.state.items, false)
      c.start()
      c.finish('Half of it', status)
      expect(turns.end(c.state.items)).toBeNull()
    }
    const quiet = chat()
    const turns = new SelfStartedTurns(quiet.state.items, false)
    quiet.start()
    quiet.interim('Looking.')
    quiet.finish('[SILENT]')
    expect(turns.end(quiet.state.items)).toBeNull()
    const joined = chat()
    joined.start()
    const late = new SelfStartedTurns(joined.state.items, true)
    joined.finish('The helper found it.')
    expect(late.end(joined.state.items)).toBeNull()
  })

  it('stays quiet when the rows were read again', () => {
    const c = chat()
    const turns = new SelfStartedTurns(c.state.items, false)
    expect(turns.end(c.state.items.map((item, i) => ({ ...item, key: `again-${i}` })))).toBeNull()
  })
})

describe('a Classic call', () => {
  let root: Root
  let host: HTMLElement
  let chat: Chat
  let home: Chat | null
  const onSay = vi.fn()
  const draw = async () => {
    const path = '../src/renderer/src/components/VoiceCall.tsx'
    const { VoiceCall } = await import(/* @vite-ignore */ path)
    const last = chat.state.items.findLast(item => item.kind === 'assistant')
    await act(async () => {
      root.render(createElement(VoiceCall, {
        running: chat.state.running, turnsDone: chat.done, lastReply: last?.kind === 'assistant' ? last.text : null,
        items: chat.state.items, onStop: vi.fn(), onSay, onEnd: vi.fn(),
        ...(home ? { home: { items: home.state.items, running: home.state.running, turnsDone: home.done } } : {})
      }))
    })
  }
  const said = () => lines.map(line => line.words)
  const talk = (wait: () => void) => act(() => { mic.level(0.5); wait(); mic.level(0.5) })
  const quiet = async () => act(async () => lines.at(-1)!.finish())

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    lines.length = 0
    vi.clearAllMocks()
    chat = new Chat()
    home = null
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })

  it('says a turn Hermes started itself once, then listens again', async () => {
    await draw()
    expect(mic.start).toHaveBeenCalledTimes(1)
    chat.start()
    await draw()
    chat.finish('The **helper** is done.')
    await draw()
    expect(said()).toEqual(['The helper is done.'])
    await quiet()
    await draw()
    expect(said()).toHaveLength(1)
    expect(mic.start).toHaveBeenCalledTimes(2)
    expect(onSay).not.toHaveBeenCalled()
  })

  it('never says it over the user, nor takes it for the answer to what they asked', async () => {
    let now = 1_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    await draw()
    talk(() => { now += 300 })
    chat.start()
    await draw()
    chat.finish('The helper is done.')
    await draw()
    expect(said()).toEqual([])

    await act(async () => { mic.level(0); now += 5_000; mic.level(0) })
    expect(onSay).toHaveBeenCalledWith('my request')
    chat.send('my request')
    chat.start()
    await draw()
    chat.finish('Here is your answer.')
    await draw()
    expect(said()).toEqual(['Here is your answer.'])
    await quiet()
    expect(said()).toEqual(['Here is your answer.', 'The helper is done.'])
  })

  it('waits on for the answer when such a turn ends first', async () => {
    let now = 1_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    await draw()
    talk(() => { now += 300 })
    chat.start()
    await draw()
    await act(async () => { mic.level(0); now += 5_000; mic.level(0) })
    chat.send('my request')
    chat.finish('The helper is done.')
    await draw()
    expect(said()).toEqual([])
    chat.start()
    await draw()
    chat.finish('Here is your answer.')
    await draw()
    expect(said()).toEqual(['Here is your answer.'])
    await quiet()
    expect(said()).toEqual(['Here is your answer.', 'The helper is done.'])
  })

  it('lets a sound pass before it speaks, in case it is the user', async () => {
    await draw()
    act(() => mic.level(0.5))
    chat.start()
    await draw()
    chat.finish('The helper is done.')
    await draw()
    expect(said()).toEqual([])
    await act(async () => mic.level(0))
    expect(said()).toEqual(['The helper is done.'])
  })

  it('says one from the home chat while it talks in a side chat, and waits while muted', async () => {
    home = new Chat()
    await draw()
    const mute = Array.from(host.querySelectorAll('button')).find(b => /mute/i.test(b.getAttribute('aria-label') ?? b.title ?? ''))!
    await act(async () => mute.click())
    home.start()
    await draw()
    home.finish('W3 is done.')
    await draw()
    expect(said()).toEqual([])
    await act(async () => mute.click())
    expect(said()).toEqual(['W3 is done.'])
  })
})
