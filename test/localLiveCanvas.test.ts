// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { CanvasWorkspace } from '../src/renderer/src/state/conduitCanvas'
import { settle } from './hookHarness'

const http = vi.hoisted(() => vi.fn())
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http, rpc: async () => ({}) },
  keptGateway: () => ({ http }),
  dashboardHttp: () => http,
  GatewayError: class extends Error {}
}))
vi.mock('../src/renderer/src/state/voiceSave', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/voiceSave')>()),
  saveCall: async () => undefined
}))

it.each(['saved', 'draft', 'first tool', 'unsupported'])('binds the original Canvas chat per socket and hands off edits (%s)', async scenario => {
  http.mockClear()
  const doc = { id: 'sample', rev: 7, nodes: [{ id: 'db', label: 'Store' }] }
  const changed = { ...doc, rev: 8, nodes: [{ id: 'db', label: 'Database' }] }
  http.mockImplementation(async (_method: string, url: string) => {
    if (url.includes('/local-live/status')) return { available: true, omni_direct: true }
    if (url.includes('/canvas?')) return { ok: true, active: doc }
    if (url.includes('/canvas/sample/')) return { ok: true, canvas: changed, path: '/images/sample.png' }
    return {}
  })
  const raster = vi.fn(async () => 'data:image/png;base64,test')
  const initial = scenario === 'draft' || scenario === 'first tool' ? null : 'c1'
  const canvas = new CanvasWorkspace('host', undefined, initial, async () => 'c1', raster)
  canvas.supported = canvas.handoff = scenario !== 'unsupported'
  const track = { stop() {}, getSettings: () => ({}), label: 'mic', enabled: true }
  vi.stubGlobal('AudioContext', class {
    sampleRate = 24000
    currentTime = 0
    destination = {}
    createMediaStreamSource() { return { connect() {} } }
    createScriptProcessor() { return { connect() {}, disconnect() {}, bufferSize: 1024 } }
    async close() {}
  })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] })
  } })
  let opened = 0
  const frames: { socket: string; type: string; session_id?: string }[] = []
  const binds = () => frames.filter(frame => frame.type === 'conduit.canvas.bind')
  type LiveEvent = { id: string; type: string; data?: string }
  let receive!: (event: LiveEvent) => void
  vi.stubGlobal('conduit', {
    liveOpen: async () => ({ ok: true, id: 'live' + ++opened }),
    liveClose: () => {},
    liveSend: (socket: string, data: string) => frames.push({ socket, ...JSON.parse(data) }),
    onLive: (fn: typeof receive) => { receive = fn; return () => {} },
    onEvent: () => () => {},
    httpOutcome: async () => ({ ok: true, result: {} })
  })
  const path = '../src/renderer/src/components/LocalLiveCall.tsx'
  const { LocalLiveCall } = await import(/* @vite-ignore */ path)
  const root = createRoot(document.createElement('div'))
  try {
    const props = { chatId: initial, liveId: 's', requestChatId: 'side', items: [], onSay() {}, running: false, turnsDone: 0, lastReply: '', onEnd() {}, requests: [], canvas }
    act(() => root.render(createElement(LocalLiveCall, props)))
    for (let i = 0; i < 6; i++) await settle()
    await act(async () => receive({ id: 'live1', type: 'open' }))
    if (scenario === 'unsupported') {
      expect(binds()).toEqual([])
      expect(JSON.stringify(frames)).not.toContain('"name":"conduit_canvas"')
      return
    }
    const first = { socket: 'live1', type: 'conduit.canvas.bind', session_id: 'c1' }
    expect(binds()).toEqual(initial ? [first] : [])
    if (initial) expect(JSON.stringify(frames)).toContain('canvas_id=sample')
    expect(JSON.stringify(frames)).toContain('"name":"conduit_canvas"')
    const other = new CanvasWorkspace('host', undefined, 'other', async () => 'other')
    act(() => root.render(createElement(LocalLiveCall, { ...props, chatId: 'other', canvas: other })))
    expect(binds()).toEqual(initial ? [first] : [])
    if (scenario === 'draft') {
      canvas.claimSession('c1')
      expect(binds()).toEqual([first])
    }
    await act(async () => receive({ id: 'live1', type: 'message', data: JSON.stringify({
      type: 'conduit.tool.call', name: 'conduit_canvas', call_id: 'edit',
      arguments: { action: 'commit', ...(initial ? {} : { canvas_id: 'sample' }), ops: [{ op: 'upsert_node', id: 'db', label: 'Database' }] }
    }) }))
    canvas.claimSession('other')
    expect(binds()).toEqual([first])
    expect(frames[0].type).toBe('conduit.agent')
    expect(canvas.state.get()).toMatchObject({ open: true, doc: changed })
    // Complete the readiness check, then simulate a transient disconnect.
    for (const type of ['session.updated', 'error']) {
      await act(async () => receive({ id: 'live1', type: 'message', data: JSON.stringify({ type }) }))
    }
    await act(async () => receive({ id: 'live1', type: 'close' }))
    await act(async () => receive({ id: 'live2', type: 'open' }))
    expect(binds()).toEqual([first, { ...first, socket: 'live2' }])
    expect(frames.some(f => f.type === 'conduit.agent.note')).toBe(false)
    canvas.close()
  } finally {
    act(() => root.unmount())
    await settle()
    vi.unstubAllGlobals()
  }
  expect(raster).toHaveBeenCalledWith(changed)
  expect(http.mock.calls.filter(([, url]) => url.endsWith('/handoff')).map(call => call[2])).toEqual([{ session_id: 'c1', require_selected: true }])
  expect(http.mock.calls.find(([, url]) => url.endsWith('/raster'))?.[2]).toEqual({ rev: 8, png: 'data:image/png;base64,test' })
})

it('scopes keyboard editing, previews a move, and keeps the laser out of exports', async () => {
  const { default: runtime } = await import('../src/renderer/src/canvas/runtime')
  const el = document.body.appendChild(document.createElement('div'))
  const onSelect = vi.fn(), onLaser = vi.fn(), onPin = vi.fn(), onRemove = vi.fn()
  const ctrl = runtime.mount(el, { onSelect, onLaser, onPin, onRemove })
  const doc = { rev: 5, nodes: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }],
    edges: [{ id: 'link', from: 'one', to: 'two' }] }
  const fire = (target: EventTarget, type: string, x = 10) => target.dispatchEvent(
    new PointerEvent(type, { pointerId: 1, bubbles: true, button: 0, clientX: x, clientY: 10 }))
  const click = (target: Element) => { fire(target, 'pointerdown'); fire(window, 'pointerup') }
  const key = (key: string, target = el) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  try {
    // happy-dom stops parsing SVG at the embedded stylesheet. Keep all graphics.
    const stage = el.firstElementChild!
    const html = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!
    Object.defineProperty(stage, 'innerHTML', {
      set(value: string) { html.set!.call(this, value.replace(/<style>.*?<\/style>/s, '')) }
    })
    ctrl.update(doc)
    const first = el.querySelector('.cc-node')!
    const link = el.querySelector('.cc-edge .cc-hit')!
    click(first)
    expect(onSelect).toHaveBeenLastCalledWith('one', ['one'])
    ctrl.setMultiple(true)
    const second = el.querySelectorAll('.cc-node')[1]!
    click(second)
    expect(onSelect).toHaveBeenLastCalledWith('two', ['one', 'two'])
    expect(el.querySelectorAll('.cc-selected')).toHaveLength(2)
    expect(ctrl.exportSvg()).not.toContain('cc-selected')
    key('Delete')
    expect(onRemove).not.toHaveBeenCalled()
    const nudge = (target: HTMLElement = el, repeat = false) => target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, repeat }))
    nudge()
    expect(onPin).not.toHaveBeenCalled()
    click(second)
    ctrl.setMultiple(false)
    expect(onSelect).toHaveBeenLastCalledWith('one', ['one'])
    expect(el.querySelector('.cc-selected')).toBeTruthy()
    const input = el.appendChild(document.createElement('input'))
    nudge(input)
    nudge(el, true)
    expect(onPin).not.toHaveBeenCalled()
    key('Backspace', input)
    expect(onRemove).not.toHaveBeenCalled()
    key('Backspace')
    expect(onRemove).toHaveBeenCalledWith('one', 5)
    click(el)
    key('Delete')
    expect(onRemove).toHaveBeenCalledTimes(1)
    click(link)
    nudge()
    expect(onPin).not.toHaveBeenCalled()
    key('Delete')
    expect(onRemove).toHaveBeenLastCalledWith('link', 5)
    fire(first, 'pointerdown')
    fire(window, 'pointermove', 48)
    expect(first.getAttribute('transform')).toContain('translate')
    fire(window, 'pointercancel')
    expect(onPin).not.toHaveBeenCalled()
    fire(first, 'pointerdown')
    fire(window, 'pointermove', 48)
    fire(window, 'pointerup', 48)
    expect(onPin).toHaveBeenCalledTimes(1)
    key('Escape')
    key(']')
    const box = runtime.computeLayout(doc).nodes.one
    nudge()
    expect(onPin).toHaveBeenLastCalledWith('one', Math.round(box.x - 10), Math.round(box.y), doc.rev)
    expect(onPin).toHaveBeenCalledTimes(2)
    ctrl.setTool('laser')
    key('[')
    expect(onLaser).toHaveBeenLastCalledWith({ kind: 'edge', id: 'link' })
    key(']')
    expect(onLaser).toHaveBeenLastCalledWith({ kind: 'node', id: 'one' })
    key('Escape')
    click(first)
    expect(onLaser).toHaveBeenLastCalledWith({ kind: 'node', id: 'one' })
    click(link)
    expect(onLaser).toHaveBeenLastCalledWith({ kind: 'edge', id: 'link' })
    expect(el.querySelector('.cc-edge .cc-laser-target')).toBeTruthy()
    expect(ctrl.exportSvg()).not.toMatch(/cc-laser|cc-selected|cc-hit/)
    key('Escape')
    expect(onLaser).toHaveBeenLastCalledWith(null)
  } finally {
    ctrl.destroy()
    el.remove()
  }
})
