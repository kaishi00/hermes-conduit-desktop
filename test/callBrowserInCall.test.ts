// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: async () => ({}) },
  keptGateway: () => ({ http: async () => ({}) }),
  dashboardHttp: () => async () => ({}),
  GatewayError: class extends Error {}
}))
vi.mock('../src/renderer/src/state/voiceSave', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/voiceSave')>()),
  saveCall: async () => undefined
}))

type Live = { type: string; id: string; data?: string }
let listener: ((event: Live) => void) | null = null
let sent: string[] = []
const voice = vi.fn()

beforeEach(() => {
  listener = null
  sent = []
  voice.mockReset()
  localStorage.clear()
  const track = { stop() {}, getSettings: () => ({}), label: 'mic' }
  ;(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) }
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
    close() {
      return Promise.resolve()
    }
  }
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = Context
  ;(window as unknown as { conduit: unknown }).conduit = {
    liveOpen: async () => ({ ok: true, id: 'live-1' }),
    liveOpenMinted: async () => ({ ok: true, id: 'live-1' }),
    liveClose: () => {},
    liveSend: (_id: string, frame: string) => void sent.push(frame),
    onLive: (heard: (event: Live) => void) => {
      listener = heard
      return () => {}
    },
    onEvent: () => () => {},
    httpOutcome: async () => ({ ok: true, result: {} }),
    browser: { voice: (...args: unknown[]) => voice(...args) }
  }
})

const mount = async (name: string) => {
  const path = `../src/renderer/src/components/${name}.tsx`
  const mod = (await import(/* @vite-ignore */ path)) as Record<string, (props: unknown) => null>
  const root = createRoot(document.createElement('div'))
  const props = { chatId: 'c1', items: [], onSay: () => {}, running: false, turnsDone: 0, lastReply: '', onEnd: () => {} }
  act(() => root.render(createElement(mod[name] as never, props)))
  for (let i = 0; i < 6; i++) await settle()
  return root
}
const hear = async (event: Live) => {
  act(() => listener?.(event))
  for (let i = 0; i < 3; i++) await settle()
}

// Eric, 2026-12-01: the shared browser in a voice call, "quick tools with a switch".
describe('a call beside a chat with a browser', () => {
  const look = { success: true, showing: true, page: { title: 'The Verge', address: 'https://www.theverge.com/' } }
  const scrolled = { success: true, did: 'scrolled the page 700 px down', now: 'about 20% of the way down' }
  const answering = () => voice.mockImplementation(async (ask: { action: string }) => (ask.action === 'look' ? look : scrolled))

  it('gives a Gemini call the browser’s tool and the page, and answers a scroll itself', async () => {
    answering()
    const root = await mount('GeminiLiveCall')
    expect(voice).toHaveBeenCalledWith({ action: 'look' })
    await hear({ type: 'open', id: 'live-1' })
    const setup = sent.find(frame => frame.includes('"setup"')) ?? ''
    expect(setup).toContain('"name":"conduit_browser"')
    expect(setup).toContain('The browser beside this chat')
    expect(setup).toContain('The Verge — https://www.theverge.com/')
    // Reading is off until the user switches it on: the tool has no read.
    expect(JSON.parse(setup).setup.tools[0].functionDeclarations.find((tool: { name: string }) => tool.name === 'conduit_browser').parameters.properties.action.enum).not.toContain('read')
    await hear({ type: 'message', id: 'live-1', data: JSON.stringify({ setupComplete: {} }) })
    await hear({ type: 'message', id: 'live-1', data: JSON.stringify({ toolCall: { functionCalls: [{ id: 'call-1', name: 'conduit_browser', args: { action: 'scroll', to: 'down' } }] } }) })
    expect(voice).toHaveBeenLastCalledWith({ action: 'scroll', to: 'down', reads: false })
    const answered = sent.find(frame => frame.includes('"toolResponse"') && frame.includes('call-1')) ?? ''
    expect(answered).toContain('scrolled the page 700 px down')
    act(() => root.unmount())
  })

  it('offers read once the user lets calls read pages', async () => {
    localStorage.setItem('conduit.callsReadPages', 'true')
    answering()
    const root = await mount('GeminiLiveCall')
    await hear({ type: 'open', id: 'live-1' })
    const setup = JSON.parse(sent.find(frame => frame.includes('"setup"')) ?? '{}')
    expect(setup.setup.tools[0].functionDeclarations.find((tool: { name: string }) => tool.name === 'conduit_browser').parameters.properties.action.enum).toContain('read')
    act(() => root.unmount())
  })

  it('gives a Grok call the same, and a call beside no browser neither', async () => {
    answering()
    const root = await mount('GrokLiveCall')
    await hear({ type: 'open', id: 'live-1' })
    const session = sent.find(frame => frame.includes('session.update')) ?? ''
    expect(session).toContain('conduit_browser')
    expect(session).toContain('The browser beside this chat')
    act(() => root.unmount())
    sent = []
    voice.mockResolvedValue({ success: false, error: 'This chat has no browser beside it.' })
    const bare = await mount('GrokLiveCall')
    await hear({ type: 'open', id: 'live-1' })
    const without = sent.find(frame => frame.includes('session.update')) ?? ''
    expect(without).not.toBe('')
    expect(without).not.toContain('conduit_browser')
    expect(without).not.toContain('The browser beside this chat')
    act(() => bare.unmount())
  })
})
