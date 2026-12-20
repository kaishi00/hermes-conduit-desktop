// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

// desktop#2227 follow-up: display progress notes are not automatic speech, while an explicit
// Read Last Reply still sees them (iOS #5109).

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string) => {
      if (String(path).includes('/local-live/status')) return { ok: true, front_model: { configured: true, available: true } }
      return {}
    },
    httpCancel: () => {},
    rpc: async () => ({})
  },
  keptGateway: () => ({ http: async () => ({}) }),
  dashboardHttp: () => async () => ({}),
  GatewayError: class extends Error {}
}))
vi.mock('../src/renderer/src/state/voiceSave', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/voiceSave')>()),
  saveCall: async () => undefined
}))

type Live = { type: string; id: string; data?: string; code?: number; reason?: string }
let listener: ((event: Live) => void) | null = null
let sent: string[] = []
let opens = 0

beforeEach(() => {
  listener = null
  sent = []
  opens = 0
  localStorage.clear()
  const track = { stop() {}, getSettings: () => ({}), label: 'mic', enabled: true }
  ;(navigator as unknown as { mediaDevices: unknown }).mediaDevices = {
    getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] })
  }
  class Context {
    sampleRate = 16000
    currentTime = 0
    destination = {}
    baseLatency = 0
    outputLatency = 0
    createMediaStreamSource() {
      return { connect() {} }
    }
    createScriptProcessor() {
      return { connect() {}, disconnect() {}, bufferSize: 1024 }
    }
    createAnalyser() {
      return { connect() {}, disconnect() {}, fftSize: 256, getFloatTimeDomainData: (out: Float32Array) => out.fill(0.3) }
    }
    createOscillator() {
      return { frequency: {}, connect: () => ({ connect() {} }), start() {}, stop() {} }
    }
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }
    }
    createBufferSource() {
      return { connect() {}, start() {}, stop() {}, buffer: null, onended: null }
    }
    decodeAudioData() {
      return Promise.resolve({ duration: 0.1 })
    }
    close() {
      return Promise.resolve()
    }
  }
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = Context
  ;(window as unknown as { conduit: unknown }).conduit = {
    liveOpen: async () => ({ ok: true, id: `live-${++opens}` }),
    liveClose: () => {},
    liveSend: (_id: string, frame: string) => void sent.push(frame),
    onLive: (heard: (event: Live) => void) => {
      listener = heard
      return () => {}
    },
    onEvent: () => () => {},
    httpOutcome: async () => ({ ok: true, result: {} }),
    httpCancel: () => {},
    browser: { voice: async () => ({ success: false }) }
  }
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

const hear = async (event: Live) => {
  act(() => listener?.(event))
  for (let i = 0; i < 6; i++) await settle()
}
const frame = (body: unknown, id: string): Live => ({ type: 'message', id, data: JSON.stringify(body) })
const frames = () => sent.map(text => JSON.parse(text) as Record<string, unknown>)
const deltaText = () =>
  frames()
    .filter(each => each.type === 'conduit.turn.delta')
    .map(each => String(each.text ?? ''))
    .join('')

/** The marker the call asked the server to say back, from its readiness check. */
const markerOf = (id: string): string => {
  for (const each of sent) {
    const body = JSON.parse(each) as { type?: string; response?: { input?: { content?: { text?: string }[] }[] } }
    const text = body.type === 'response.create' ? body.response?.input?.[0]?.content?.[0]?.text : undefined
    if (text) return text
  }
  throw new Error(`no readiness check was sent to ${id}`)
}

const bringUp = async (id: string) => {
  await hear(frame({ type: 'session.updated' }, id))
  const marker = markerOf(id)
  await hear(frame({ type: 'conduit.turn', turn_id: `t-${id}`, text: marker }, id))
}

const note = (key: string, text: string, of: string) => ({ kind: 'assistant', key, text, commentaryOf: of, streaming: false })
const user = (key: string, text: string) => ({ kind: 'user', key, text })
const answer = (key: string, text: string, streaming = true) => ({ kind: 'assistant', key, text, streaming })

describe('Local Live automatic speech skips display progress notes (#2227)', () => {
  const mount = async (extra: Record<string, unknown> = {}) => {
    const said: string[] = []
    const path = '../src/renderer/src/components/LocalLiveCall.tsx'
    const { LocalLiveCall } = (await import(/* @vite-ignore */ path)) as Record<string, (props: unknown) => null>
    const root = createRoot(document.createElement('div'))
    let props: Record<string, unknown> = {
      profile: 'default',
      chatId: 'c1',
      liveId: 's',
      items: [],
      onSay: (text: string) => void said.push(text),
      running: false,
      turnsDone: 0,
      lastReply: '',
      readableReply: '',
      lastFailure: null,
      onEnd: () => {},
      requestChatId: 'c1',
      ...extra
    }
    const draw = (next: Record<string, unknown>) => {
      props = { ...props, ...next }
      act(() => root.render(createElement(LocalLiveCall as never, props)))
    }
    draw({})
    for (let i = 0; i < 6; i++) await settle()
    return {
      root,
      said,
      redraw: async (next: Record<string, unknown>) => {
        draw(next)
        for (let i = 0; i < 6; i++) await settle()
      }
    }
  }

  it('does not stream a note before an answer or a trailing note, and still streams the answer', async () => {
    const call = await mount({ lastReply: '', readableReply: '' })
    try {
      await hear({ type: 'open', id: 'live-1' })
      await bringUp('live-1')
      await hear(frame({ type: 'conduit.turn', turn_id: 't-chat', text: 'Check the build' }, 'live-1'))
      expect(call.said).toEqual(['Check the build'])
      sent = []
      await call.redraw({
        running: true,
        turnsDone: 0,
        items: [user('u1', 'Check the build'), note('n1', 'Checking the build.', 'row-1')]
      })
      expect(deltaText()).toBe('')
      expect(deltaText()).not.toContain('Checking the build.')

      sent = []
      await call.redraw({
        items: [user('u1', 'Check the build'), note('n1', 'Checking the build.', 'row-1'), answer('a1', 'Done')]
      })
      expect(deltaText()).toContain('Done')
      expect(deltaText()).not.toContain('Checking the build.')

      sent = []
      await call.redraw({
        items: [
          user('u1', 'Check the build'),
          note('n1', 'Checking the build.', 'row-1'),
          answer('a1', 'Done now.'),
          note('n2', 'Still checking.', 'row-2')
        ]
      })
      expect(deltaText()).toContain('now.')
      expect(deltaText()).not.toContain('Checking')
      expect(deltaText()).not.toContain('Still checking.')
    } finally {
      act(() => call.root.unmount())
    }
  })

  it('does not fall back to a note as the spoken reply when the turn ends without an answer', async () => {
    const call = await mount({ lastReply: '', readableReply: 'Checking the path.' })
    try {
      await hear({ type: 'open', id: 'live-1' })
      await bringUp('live-1')
      await hear(frame({ type: 'conduit.turn', turn_id: 't-chat', text: 'Check the path' }, 'live-1'))
      sent = []
      await call.redraw({
        running: true,
        turnsDone: 0,
        items: [user('u1', 'Check the path'), note('n1', 'Checking the path.', 'row-1')]
      })
      await call.redraw({
        running: false,
        turnsDone: 1,
        lastReply: '',
        readableReply: 'Checking the path.',
        items: [user('u1', 'Check the path'), note('n1', 'Checking the path.', 'row-1')]
      })
      expect(deltaText()).toBe('')
      expect(deltaText()).not.toContain('Checking the path.')
    } finally {
      act(() => call.root.unmount())
    }
  })

  it('keeps an explicit read_last_reply reading the display note through readableReply', async () => {
    localStorage.setItem('conduit.localLiveAgent', 'true')
    const items = [user('u1', 'Check the path'), note('n1', 'Checking the path.', 'row-1')]
    const call = await mount({ items, lastReply: null, readableReply: 'Checking the path.' })
    try {
      await hear({ type: 'open', id: 'live-1' })
      await bringUp('live-1')
      sent = []
      await hear(frame({
        type: 'conduit.tool.call', call_id: 'c1', name: 'read_last_reply', arguments: '{}'
      }, 'live-1'))
      const result = frames().find(each => each.type === 'conduit.tool.result' && each.call_id === 'c1') as
        | { output?: string; speak?: boolean }
        | undefined
      expect(result).toBeDefined()
      expect(JSON.parse(result?.output ?? '{}')).toEqual({ reply: 'Checking the path.', status: 'ok' })
    } finally {
      act(() => call.root.unmount())
    }
  })
})
