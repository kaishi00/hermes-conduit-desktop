// @vitest-environment happy-dom
import runtime from '../src/renderer/src/canvas/runtime'
import { act, createElement, StrictMode, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway } from '../src/renderer/src/gateway'
import { CanvasWorkspace, type CanvasDoc } from '../src/renderer/src/state/conduitCanvas'

type PaneProps = { workspace: CanvasWorkspace; onAsk: () => Promise<boolean>; running: boolean; onMessage: (id:number) => void }
let workspace: CanvasWorkspace
const onMessage = vi.fn()
let CanvasPane: ComponentType<PaneProps>

beforeAll(async () => {
  // Loaded by a variable path like the other renderer tests, so the node tsconfig never resolves the .tsx.
  const path = '../src/renderer/src/components/CanvasPane.tsx'
  ;({ CanvasPane } = (await import(/* @vite-ignore */ path)) as { CanvasPane: ComponentType<PaneProps> })
})

const doc: CanvasDoc = {
  id: 'c1',
  title: 'Net',
  rev: 3,
  layout: 'LR',
  theme: 'technical',
  world: { width: 1600, height: 1000 },
  session_id: 's1',
  auto_enrich: false,
  nodes: [{ id: 'gw', label: 'Edge' }],
  edges: [],
  groups: [],
  snapshots: [],
  can_undo: true,
  can_redo: false,
  created_at: 1,
  updated_at: 2
}

let host: HTMLDivElement
let root: Root | null = null

beforeEach(() => {
  vi.restoreAllMocks()
  workspace = new CanvasWorkspace('host', undefined, 's1', async () => 's1')
  workspace.state.set({open:true,doc})
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()

  vi.useRealTimers()
})

const draw = async (onAsk = async () => true) => {
  root = createRoot(host)
  await act(async () => root!.render(createElement(CanvasPane, {workspace, onAsk, running:false, onMessage})))
}

describe('CanvasPane failures', () => {
  it('catches a failed canvas poll, alerts once, and aborts the request when the pane closes', async () => {
    const spy = vi.spyOn(gateway, 'http').mockRejectedValue(new Error('gateway down'))
    vi.useFakeTimers()
    await draw()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Sync paused. Retrying…')
    // The next failing tick keeps the one alert instead of stacking another.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(spy).toHaveBeenCalledTimes(2)
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1)
    const signal = spy.mock.calls[0]?.[4] as AbortSignal
    expect(signal.aborted).toBe(false)
    act(() => root?.unmount())
    root = null
    expect(signal.aborted).toBe(true)
  })

  it('keeps one poll in flight while the first request is still running', async () => {
    let release: (() => void) | null = null
    const spy = vi.spyOn(gateway, 'http').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          release = () => reject(new Error('HTTP 409'))
        })
    )
    vi.useFakeTimers()
    await draw()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3600)
    })
    // The unresolved first poll is still running, so no second one starts.
    expect(spy).toHaveBeenCalledTimes(1)
    await act(async () => {
      release?.()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Sync paused. Retrying…')
  })

  it('shows an alert when a snapshot request fails instead of rejecting unhandled', async () => {
    vi.spyOn(gateway, 'http').mockRejectedValue(new Error('HTTP 409'))
    await draw()
    await act(async () => host.querySelector<HTMLButtonElement>('button.canvas-save')!.click())
    const snapshot = host.querySelector<HTMLButtonElement>('button[type=submit]')!
    await act(async () => {
      snapshot.click()
      await new Promise(done => setTimeout(done, 0))
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Snapshot failed: HTTP 409')
  })

  it('clears a sync failure when the pane closes and does not show it again on reopen', async () => {
    const spy = vi.spyOn(gateway, 'http').mockRejectedValue(new Error('gateway down'))
    vi.useFakeTimers()
    await draw()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Sync paused. Retrying…')
    await act(async () => {
      workspace.close(); root!.render(null)
    })
    expect(host.innerHTML).toBe('')
    spy.mockResolvedValue({ ok: true, canvas: doc })
    await act(async () => {
      workspace.state.set({open:true,doc});root!.render(createElement(CanvasPane, {workspace, onAsk:async () => true, running:false, onMessage}))
    })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows the sync failure again once a transient action error has cleared', async () => {
    vi.spyOn(gateway, 'http').mockRejectedValue(new Error('gateway down'))
    vi.useFakeTimers()
    await draw()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300)
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Sync paused. Retrying…')
    await act(async () => host.querySelector<HTMLButtonElement>('button.canvas-save')!.click())
    const snapshot = host.querySelector<HTMLButtonElement>('button[type=submit]')!
    await act(async () => {
      snapshot.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Snapshot failed: gateway down')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Sync paused. Retrying…')
  })
})

describe('Canvas editing keeps the selected document and chat', () => {
  it.each([false, true])('offers the laser only with view reporting (drawing=%s)', async supported => {
    vi.spyOn(gateway, 'http').mockResolvedValue({ ok: true })
    workspace.drawing = supported
    await draw()
    expect(!!host.querySelector('.canvas-laser')).toBe(supported)
  })

  it.each(['open','read','commit','snapshot','restore'])('does not %s after an ink save fails', async action => {
    const http = vi.spyOn(gateway, 'http').mockRejectedValue(new Error('offline'))
    workspace.stroke([[5,5],[8,9]], 2)
    const result = await workspace.act({action, canvas_id: ['snapshot','restore'].includes(action) ? doc.id : 'other'})
    expect(http).toHaveBeenCalledTimes(1)
    expect(http.mock.calls[0][1]).toContain('/c1/commit')
    expect(result.status).toBe('error')
    expect(workspace.state.get().ink).toHaveLength(1)
    expect(workspace.state.get().doc?.id).toBe('c1')
    expect(workspace.state.get().inkId).toBe('c1')
  })

  it('keeps failed ink available on returning to a chat without a call', async () => {
    const {renderHook} = await import('./hookHarness')
    const path = '../src/renderer/src/components/CanvasPane.tsx'
    const {useCanvas} = await import(/* @vite-ignore */ path)
    const scope = {host:'h',id:'s1',running:false,connected:false,turnsDone:0,ensure:async () => 's1'}
    const hook = renderHook((s: typeof scope) => useCanvas(s).workspace as CanvasWorkspace,scope)
    try {
      const original = hook.result()
      act(() => original.state.set({open:true,doc,inkId:doc.id,ink:[{id:'ink',label:''}]}))
      hook.rerender({...scope,id:'other'})
      expect(hook.result().state.get().ink).toBeUndefined()
      hook.rerender(scope)
      expect(hook.result()).toBe(original)
      expect(original.state.get().ink).toHaveLength(1)
    } finally { hook.unmount() }
  })

  it('drops a snapshot form when the active diagram changes', async () => {
    await draw()
    await act(async () => host.querySelector<HTMLButtonElement>('button.canvas-save')!.click())
    expect(host.querySelector('form')).toBeTruthy()
    await act(async () => workspace.state.set({open:true,doc:{...doc,id:'c2'}}))
    expect(host.querySelector('form')).toBeNull()
  })

  it('keeps a fresh open distinct from resume and forwards the poll signal', async () => {
    const http = vi.spyOn(gateway,'http').mockResolvedValue({ok:true,canvas:doc})
    const abort = new AbortController()
    await workspace.poll(abort.signal)
    expect(http.mock.calls[0][4]).toBe(abort.signal)
    await workspace.act({action:'open'},'live')
    expect(http.mock.calls[1][2]).not.toHaveProperty('canvas_id')
    await workspace.act({action:'open',canvas_id:'c1'},'live')
    expect(http.mock.calls[2][2]).toMatchObject({canvas_id:'c1'})
  })

  it('keeps a late voice result in its own workspace without reopening on hangup', async () => {
    vi.spyOn(gateway,'http').mockResolvedValue({ok:true,canvas:doc,path:'preview'})
    const call = new CanvasWorkspace('host',undefined,'s1',async () => 's1',async () => 'data:image/png;base64,AA==')
    call.beginCall()
    const operation = call.act({action:'open'},'live')
    await call.endCall()
    expect((await operation).status).toBe('ok')
    expect(call.state.get().open).toBe(false)
    expect(call.inCall).toBe(false)
  })

  it('refuses an offscreen draft and retains its workspace after a normal send claims it', async () => {
    const {renderHook} = await import('./hookHarness')
    const path = '../src/renderer/src/components/CanvasPane.tsx'
    const {useCanvas} = await import(/* @vite-ignore */ path)
    const ensure = vi.fn(async () => 'wrong-chat')
    const scope = {host:'h',id:null as string|null,chatKey:'draft-1',draft:1,running:false,connected:false,turnsDone:0,ensure}
    const hook = renderHook((s: typeof scope) => useCanvas(s).workspace as CanvasWorkspace,scope)
    try {
      const original = hook.result()
      original.beginCall()
      hook.rerender({...scope,id:'other',chatKey:'other'})
      expect((await original.act({action:'open'},'live')).status).toBe('error')
      expect(ensure).not.toHaveBeenCalled()
      hook.rerender({...scope,id:'claimed'})
      expect(hook.result()).toBe(original)
      expect(original.sessionId).toBe('claimed')
    } finally { hook.unmount() }
  })

  it('opens sources only on request, resolves message IDs and saves a link without replacing the note', async () => {
    onMessage.mockClear()
    const linked = (link:string) => ({...doc,nodes:[{...doc.nodes[0],info:{note:'existing',link}}]})
    workspace.state.set({open:true,doc:linked('#131')})
    const http = vi.spyOn(gateway,'http').mockResolvedValue({ok:true,canvas:linked('https://en.wikipedia.org/wiki/Justin_Trudeau')})
    await draw()
    const stage = host.querySelector('.canvas-stage')!
    // happy-dom stops parsing SVG at the embedded stylesheet on an update.
    const html = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!
    Object.defineProperty(stage.firstElementChild!, 'innerHTML', {
      set(value: string) { html.set!.call(this, value.replace(/<style>.*?<\/style>/s, '')) }
    })
    await act(async () => { stage.dispatchEvent(new KeyboardEvent('keydown',{key:']',bubbles:true})) })
    const button = (label:string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim()===label)!
    expect(onMessage).not.toHaveBeenCalled()
    await act(async () => button('Message #131').click())
    expect(onMessage).toHaveBeenCalledWith(131)
    await act(async () => button('Link').click())
    const input = host.querySelector<HTMLInputElement>('.canvas-link input')!
    const type = async (value:string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value)
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const submit = host.querySelector<HTMLButtonElement>('.canvas-link button[type=submit]')!
    await type('javascript:bad')
    expect(submit.getAttribute('aria-disabled')).toBe('true')
    await act(async () => submit.click())
    expect(http).not.toHaveBeenCalled()
    await type('https://en.wikipedia.org/wiki/Justin_Trudeau')
    submit.focus()
    await act(async () => submit.click())
    expect(document.activeElement).toBe(stage)
    expect(http.mock.calls[0][2]).toMatchObject({ops:[{op:'patch_info',id:'gw',info:{link:'https://en.wikipedia.org/wiki/Justin_Trudeau'}}]})
    expect(host.querySelector('a')?.href).toBe('https://en.wikipedia.org/wiki/Justin_Trudeau')
    expect(host.querySelector('.canvas-detail')?.textContent).toBe('existing')
  })
})

describe('Canvas keyboard focus', () => {
  it.each(['Link', 'Enrich'])('leaves the %s input focused during StrictMode setup', async name => {
    root = createRoot(host)
    await act(async () => root!.render(createElement(StrictMode, null,
      createElement(CanvasPane, { workspace, onAsk: async () => true, running: false, onMessage }))))
    const stage = await selectNode()
    await press([...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!)
    const input = host.querySelector<HTMLInputElement>('.canvas-selection input')!
    expect(document.activeElement === input).toBe(true)
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.activeElement).toBe(stage)
  })

  async function selectNode() {
    const stage = host.querySelector<HTMLElement>('.canvas-stage')!
    stage.focus()
    await act(async () => { stage.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true })) })
    return stage
  }

  async function press(button: HTMLButtonElement) {
    button.focus()
    await act(async () => button.click())
  }

  it.each([
    ['Link', '.canvas-link input'],
    ['Fill', '.canvas-paint input[type=text]'],
    ['Border', '.canvas-paint input[type=text]'],
    ['Enrich', '.canvas-enrich input']
  ])('returns the keyboard to the diagram on Escape from %s', async (name, selector) => {
    await draw()
    const stage = await selectNode()
    await press([...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!)
    const input = host.querySelector<HTMLInputElement>(selector)!
    input.focus()
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(host.querySelector(selector)).toBeNull()
    expect(document.activeElement).toBe(stage)
  })

  it.each([false, true])('returns focus on Enrich completion unless the user moved on (moved=%s)', async moved => {
    let finish!: (sent: boolean) => void
    await draw(() => new Promise(resolve => { finish = resolve }))
    const stage = await selectNode()
    await press([...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Enrich')!)
    await press(host.querySelector<HTMLButtonElement>('.canvas-enrich button[type=submit]')!)
    const draft = host.appendChild(document.createElement('textarea'))
    draft.setAttribute('aria-label', 'Message')
    if (moved) draft.focus()
    await act(async () => finish(true))
    expect(host.querySelector('.canvas-enrich')).toBeNull()
    expect(document.activeElement).toBe(moved ? draft : stage)
  })

  it.each(['Keep ink', 'Apply changes'])('returns focus after choosing %s', async name => {
    vi.spyOn(gateway, 'http').mockResolvedValue({ ok: true, canvas: doc })
    workspace.state.set({ open: true, doc, review: { id: doc.id, rev: doc.rev,
      plan: { ops: [], summary: ['A box'], retained: 0, review: true } } })
    await draw()
    await press([...host.querySelectorAll<HTMLButtonElement>('.canvas-review button')].find(b => b.textContent === name)!)
    expect(host.querySelector('.canvas-review')).toBeNull()
    expect(document.activeElement).toBe(host.querySelector('.canvas-stage'))
  })
})

it('zooms smoothly from a very wide fitted Canvas', () => {
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 500 } })
  const controller = runtime.mount(host)
  try {
    controller.update({ nodes: [{ id: 'a', pin: { x: 0, y: 0 } }, { id: 'b', pin: { x: 9500, y: 0 } }] })
    const scale = () => Number((host.firstElementChild as HTMLElement).style.transform.match(/scale\(([\d.]+)\)/)?.[1])
    const fitted = scale()
    expect(fitted).toBeGreaterThan(0.01)
    expect(fitted).toBeLessThan(0.15)
    controller.applyCamera({ mode: 'step', factor: 1.2 })
    expect(scale()).toBeCloseTo(fitted * 1.2, 5)
    const x = () => Number((host.firstElementChild as HTMLElement).style.transform.match(/translate\(([-\d.]+)px/)?.[1])
    const before = x()
    host.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }))
    expect(scale()).toBeCloseTo(fitted * 1.2 / 1.15, 5)
    expect(x()).toBeCloseTo(400 - (400 - before) / 1.15, 5)
  } finally {
    controller.destroy()
  }
})

it('keeps a pan or pinch steady across new graph bounds and changes of fingers', () => {
  const controller = runtime.mount(host)
  const update = (x: number) => controller.update({ id: 'a', nodes: [{ id: 'n', pin: { x, y: 0 } }] })
  const transform = () => (host.firstElementChild as HTMLElement).style.transform
  const pointer = (type: string, pointerId: number, clientX: number) =>
    host.dispatchEvent(new PointerEvent(type, { pointerId, clientX, button: 0, bubbles: true }))
  try {
    update(0)
    pointer('pointerdown', 1, 10)
    pointer('pointermove', 1, 40)
    const panned = transform()
    update(-100)
    const shifted = transform()
    expect(shifted).not.toBe(panned)
    pointer('pointermove', 1, 40)
    expect(transform()).toBe(shifted)
    pointer('pointerdown', 2, 140)
    pointer('pointermove', 2, 165)
    const pinched = transform()
    update(-200)
    const adjusted = transform()
    expect(adjusted).not.toBe(pinched)
    pointer('pointermove', 2, 165)
    expect(transform()).toBe(adjusted)
    pointer('pointerdown', 3, 450)
    pointer('pointerup', 1, 40)
    pointer('pointermove', 3, 450)
    expect(transform()).toBe(adjusted)
    pointer('pointerup', 3, 450)
    pointer('pointermove', 2, 195)
    expect(transform()).not.toBe(adjusted)
  } finally {
    controller.destroy()
  }
})
