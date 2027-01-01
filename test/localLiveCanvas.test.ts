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

it('a direct omni call resumes the graph, edits it and hands off on teardown, even with the pane hidden', async () => {
  const doc = { id: 'sample', rev: 7, nodes: [{ id: 'db', label: 'Store' }] }
  const changed = { ...doc, rev: 8, nodes: [{ id: 'db', label: 'Database' }] }
  http.mockImplementation(async (_method: string, url: string) => {
    if (url.includes('/local-live/status')) return { available: true, omni_direct: true }
    if (url.includes('/canvas?')) return { ok: true, active: doc }
    if (url.includes('/canvas/sample/')) return { ok: true, canvas: changed, path: '/images/sample.png' }
    return {}
  })
  const raster = vi.fn(async () => 'data:image/png;base64,test')
  const canvas = new CanvasWorkspace('host', undefined, 'c1', async () => 'c1', raster)
  canvas.supported = canvas.handoff = true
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
  const frames: string[] = []
  type LiveEvent = { id: string; type: string; data?: string }
  let receive!: (event: LiveEvent) => void
  vi.stubGlobal('conduit', {
    liveOpen: async () => ({ ok: true, id: 'live' }),
    liveClose: () => {},
    liveSend: (_id: string, data: string) => frames.push(data),
    onLive: (fn: typeof receive) => { receive = fn; return () => {} },
    onEvent: () => () => {},
    httpOutcome: async () => ({ ok: true, result: {} })
  })
  const path = '../src/renderer/src/components/LocalLiveCall.tsx'
  const { LocalLiveCall } = await import(/* @vite-ignore */ path)
  const root = createRoot(document.createElement('div'))
  try {
    const props = { chatId: 'c1', liveId: 's', items: [], onSay() {}, running: false, turnsDone: 0, lastReply: '', onEnd() {}, requests: [], canvas }
    act(() => root.render(createElement(LocalLiveCall, props)))
    for (let i = 0; i < 6; i++) await settle()
    await act(async () => receive({ id: 'live', type: 'open' }))
    expect(frames.join('')).toContain('canvas_id=sample')
    expect(frames.join('')).toContain('"name":"conduit_canvas"')
    await act(async () => receive({ id: 'live', type: 'message', data: JSON.stringify({
      type: 'conduit.tool.call', name: 'conduit_canvas', call_id: 'edit',
      arguments: { action: 'commit', ops: [{ op: 'upsert_node', id: 'db', label: 'Database' }] }
    }) }))
    expect(canvas.state.get()).toMatchObject({ open: true, doc: changed })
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
