import { describe, expect, it, vi, beforeEach } from 'vitest'
import ConduitCanvasRuntime from '../src/renderer/src/canvas/runtime'
import { GatewayError, gateway } from '../src/renderer/src/gateway'
import {
  CanvasWorkspace,
  CONDUIT_CANVAS_TOOL_NAME,
  callCanvasBlock,
  parseCanvasDirectives,
  withCallCanvas,
  workCallCanvas
} from '../src/renderer/src/state/conduitCanvas'
import { NO_PHONE_READS } from '../src/renderer/src/state/phoneReads'

describe('Conduit Canvas (Desktop)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('declares conduit_canvas tool and instructions alongside phone reads', () => {
    const reads = withCallCanvas(NO_PHONE_READS, true)
    expect(reads.tools.some(t => t.name === CONDUIT_CANVAS_TOOL_NAME)).toBe(true)
    expect(callCanvasBlock()).toContain(CONDUIT_CANVAS_TOOL_NAME)
  })

  it('parses ::canvas directives from chat messages', () => {
    const ids = parseCanvasDirectives('Here is the diagram:\n::canvas{id="farm-net-a1b2c3d4"}\nLet me know.')
    expect(ids).toEqual(['farm-net-a1b2c3d4'])
  })

  it('restores stringified ops and camera args from Local Live tool calls', async () => {
    const spy = vi.spyOn(gateway, 'http').mockResolvedValue({
      ok: true,
      rev: 2,
      rebased_from: null,
      digest: '[CANVAS SYNC rev=2 by live: nodes=gw]',
      canvas: { id: 'c1', title: 'Net', rev: 2, layout: 'LR', theme: 'technical', world: { width: 1600, height: 1000 }, session_id: 's1', auto_enrich: false, nodes: [{ id: 'gw', label: 'Edge' }], edges: [], groups: [], snapshots: [], can_undo: true, can_redo: false, created_at: 1, updated_at: 2 }
    })
    const workspace = new CanvasWorkspace('', 'default', 's1', async () => 's1')
    const out = await workCallCanvas(
      {
        action: 'commit', canvas_id: 'c1',
        base_rev: '1',
        ops: JSON.stringify([{ op: 'upsert_node', id: 'gw', label: 'Edge' }]),
        camera: JSON.stringify({ mode: 'fit' })
      },
      workspace
    )
    expect(out.status).toBe('ok')
    const body = spy.mock.calls[0]?.[2] as { ops: unknown[]; base_rev: number; camera: { mode: string } }
    expect(Array.isArray(body.ops)).toBe(true)
    expect(body.ops).toHaveLength(1)
    expect(body.base_rev).toBe(1)
    expect(body.camera).toEqual({ mode: 'fit' })
  })

  it('renders ELK-compatible vector SVG via shared runtime', () => {
    const svg = ConduitCanvasRuntime.renderSvg({
      id: 'desk-test',
      rev: 2,
      layout: 'LR',
      nodes: [
        { id: 'edge', label: 'zumab0', shape: 'diamond', tone: 'amber' },
        { id: 'gpu', label: 'lab-aibeast', shape: 'card', info: { kv: [{ k: 'VRAM', v: '384 GB' }] } }
      ],
      edges: [{ id: 'e1', from: 'edge', to: 'gpu', label: 'BGP', edgeStyle: 'animated' }],
      groups: []
    })
    expect(svg.startsWith('<svg ')).toBe(true)
    expect(svg).toContain('zumab0')
    expect(svg).toContain('384 GB')
  })
})

describe('shared chat and Local Live workspace', () => {
  const graph = { id: 'net', title: 'Request path', rev: 3, nodes: [{ id: 'web', label: 'Browser' }] }
  const png = 'data:image/png;base64,test'
  const raster = vi.fn(async () => png)
  const make = () => {
    const workspace = new CanvasWorkspace('test-host', 'lab', 'test/chat', async () => 'wrong-chat', raster)
    workspace.supported = workspace.handoff = true
    return workspace
  }
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    raster.mockClear()
  })

  it('waits for an outstanding voice edit and hands off once after the pane closes', async () => {
    const http = vi.spyOn(gateway, 'http')
      .mockResolvedValueOnce({ ok: true, active: graph })
      .mockResolvedValueOnce({ ok: true, canvas: { ...graph, rev: 4 } })
      .mockResolvedValueOnce({ ok: true, canvas: { ...graph, rev: 4 } })
      .mockResolvedValueOnce({ ok: true, path: '/host/rev4.png' })
    const workspace = make()
    workspace.beginCall()
    expect(await workspace.instructions()).toContain('canvas_id=net')
    const commit = workCallCanvas({ action: 'commit', ops: [{ op: 'pin', id: 'web', pin: { x: 2, y: 4 } }] }, workspace)
    workspace.close()
    await Promise.all([workspace.endCall(), workspace.endCall(), commit])
    expect(workspace.state.get()).toMatchObject({ open: false, doc: { rev: 4 } })
    expect(http.mock.calls.map(c => c[1].split('/canvas')[1])).toEqual([
      '?session=test%2Fchat&profile=lab', '/net/commit?profile=lab', '/net/handoff?profile=lab', '/net/raster?profile=lab'
    ])
    expect(http.mock.calls[2]?.[2]).toEqual({ session_id: 'test/chat', require_selected: true })
    expect(http.mock.calls[3]?.[2]).toEqual({ png, rev: 4 })
    expect(http.mock.calls.every(c => c[5] === 'test-host')).toBe(true)
    expect(raster).toHaveBeenCalledTimes(1)
  })

  it('keeps a new composition editable when rendering fails on hang-up', async () => {
    const http = vi.spyOn(gateway, 'http').mockResolvedValue({ ok: true, canvas: graph })
    raster.mockRejectedValueOnce(new Error('No image'))
    const workspace = make()
    workspace.beginCall()
    await workCallCanvas({ action: 'open', title: graph.title }, workspace)
    await workspace.endCall()
    expect(http.mock.calls[1]?.[1]).toContain('/net/handoff')
    expect(workspace.state.get().doc?.id).toBe('net')
    expect(workspace.state.get().error).toMatch(/Retry Save/)
  })

  it('refreshes the graph when a concurrent edit wins the race to render a snapshot', async () => {
    const later = { ...graph, rev: 4 }
    const http = vi.spyOn(gateway, 'http')
      .mockResolvedValueOnce({ ok: true, canvas: graph, snapshot: 'baseline' })
      .mockResolvedValueOnce({ ok: true, canvas: graph })
      .mockRejectedValueOnce(new GatewayError('Canvas changed during export', 409))
      .mockResolvedValueOnce({ ok: true, canvas: later })
      .mockResolvedValueOnce({ ok: true, path: '/host/rev4.png' })
    const workspace = make()
    const result = await workspace.act({ action: 'snapshot', canvas_id: graph.id, snapshot_name: 'baseline' })
    expect(result.status).toBe('ok')
    expect(http.mock.calls[2]?.[2]).toEqual({ png, rev: 3 })
    expect(http.mock.calls[4]?.[2]).toEqual({ png, rev: 4 })
    expect(raster).toHaveBeenLastCalledWith(later)
    expect(workspace.state.get().note).toContain('PNG ready for Hermes')
  })

  it('attributes polled edits to the voice and Hermes authors and ignores a stale GET', async () => {
    const workspace = make()
    const signal = new AbortController().signal
    const doc = { ...graph, edges: [], groups: [], updated_at: 3 }
    const remote = (rev: number, actor: string) => ({
      ...doc, rev, nodes: [{ id: 'queue', label: 'Queue', updated_rev: rev, updated_by: actor }]
    })
    vi.spyOn(gateway, 'http')
      .mockResolvedValueOnce({ ok: true, canvas: doc })
      .mockResolvedValueOnce({ ok: true, canvas: remote(4, 'live') })
      .mockResolvedValueOnce({ ok: true, canvas: remote(5, 'hermes') })
      .mockResolvedValueOnce({ ok: true, canvas: { ...doc, updated_at: 100 } })
    await workspace.act({ action: 'read', canvas_id: doc.id })
    await workspace.poll(signal)
    expect(workspace.state.get()).toMatchObject({ actor: 'live', doc: { rev: 4 } })
    await workspace.poll(signal)
    expect(workspace.state.get()).toMatchObject({ actor: 'hermes', doc: { rev: 5 } })
    await workspace.poll(signal)
    expect(workspace.state.get()).toMatchObject({ actor: 'hermes', doc: { rev: 5 } })
  })

  it('reveals each agent presentation once and respects a manual close', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) })
    const signal = new AbortController().signal
    let presentation = 'new'
    vi.spyOn(gateway, 'http').mockImplementation(async (_method, url) => url.includes('present=true')
      ? { ok: true, id: graph.id, presentation } : { ok: true, canvas: graph, path: '/host/rev3.png' })
    const workspace = make()
    await workspace.presentation(signal)
    expect(workspace.state.get()).toMatchObject({ open: true, actor: 'hermes', doc: graph })
    workspace.close()
    await workspace.presentation(signal)
    expect(workspace.state.get().open).toBe(false)
    presentation = 'reopen'
    await workspace.presentation(signal)
    expect(workspace.state.get().open).toBe(true)
    expect(raster).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})

it('keeps image contents out of Local Live reads and shares one fetch between renders', async () => {
  vi.restoreAllMocks()
  const doc = { id: 'sample', rev: 7, nodes: [{ id: 'logo', image_id: 'img_abc' }] }
  const spy = vi.spyOn(gateway, 'http').mockResolvedValueOnce({ ok: true, canvas: doc })
    .mockResolvedValueOnce({ ok: true, data_url: 'data:image/png;base64,AAAA' })
  const workspace = new CanvasWorkspace('', 'default', 's1', async () => 's1')
  const result = await workCallCanvas({ action: 'read', canvas_id: 'sample' }, workspace)
  expect(JSON.parse(result.result)).toEqual(doc)
  const active = workspace.state.get().doc!
  const [display] = await Promise.all([workspace.forDisplay(active), workspace.forDisplay(active)])
  expect(JSON.stringify(display)).toContain('data:image/png')
  expect(spy).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(active)).not.toContain('base64')
})

it('coalesces pen strokes, uploads the saved preview and replaces only that batch when opted in', async () => {
  vi.restoreAllMocks()
  vi.useFakeTimers()
  try {
    let doc = { id: 'sketch', rev: 5, nodes: [{ id: 'web', label: 'Browser' }] }
    const spy = vi.spyOn(gateway, 'http').mockImplementation(async (_method, path, body) => {
      if (path.endsWith('/recognize')) return { ok: true, proposal: { shape: 'rect', label: 'API' } }
      if (path.endsWith('/raster')) return { ok: true, path: 'saved.png' }
      if (path.endsWith('/commit')) {
        const input = body as { ops: { id: string; label: string; op: string }[] }
        const removed = new Set(input.ops.filter(op => op.op === 'remove').map(op => op.id))
        doc = { ...doc, rev: doc.rev + 1, nodes: [...doc.nodes.filter(n => !removed.has(n.id)), ...input.ops.filter(op => op.op === 'upsert_node')] }
      }
      return { ok: true, canvas: doc }
    })
    const ws = new CanvasWorkspace('', undefined, 'chat', async () => 'chat', async () => 'png')
    ws.handoff = true
    await ws.act({action:'open'})
    ws.setTidy(true)
    ws.stroke([[10, 10], [45, 5]], 2)
    await vi.advanceTimersByTimeAsync(800)
    ws.startStroke()
    await vi.advanceTimersByTimeAsync(1200)
    expect(doc.rev).toBe(5)
    ws.stroke([[22, 18], [30, 35]], 2)
    await vi.advanceTimersByTimeAsync(4999)
    expect(doc.rev).toBe(5)
    await vi.advanceTimersByTimeAsync(1)
    expect(doc.rev).toBe(7)
    expect(doc.nodes.map(n => n.label)).toEqual(['Browser', 'API'])
    const writes = spy.mock.calls.filter(([, url]) => url.endsWith('/commit'))
    expect(writes[0][2]).toMatchObject({ actor: 'user', base_rev: 5 })
    expect(writes[1][2]).toMatchObject({ actor: 'hermes', base_rev: 6 })
    expect(spy.mock.calls.filter(([, url]) => url.endsWith('/raster'))).toHaveLength(2)
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

it('reviews ink across saved batches and invalidates the proposal on a newer revision', async () => {
  vi.restoreAllMocks()
  const doc = { id: 'team', rev: 9, nodes: [8, 9].map(rev => ({ id: 's' + rev, label: '', shape: 'path',
    pin: { x: 0, y: 0 }, points: [[0, 0], [5, 5]], created_by: 'user', updated_by: 'user', updated_rev: rev })),
    edges: [], groups: [] }
  const plan = { ops: [{ op: 'remove', id: 's8' }], summary: ['User A'], review: true, retained: 1 }
  const spy = vi.spyOn(gateway, 'http').mockImplementation(async (_method, path) => {
    if (path.endsWith('/recognize')) return { ok: true, plan }
    if (path.endsWith('/raster')) return { ok: true, path: 'saved.png' }
    return { ok: true, canvas: { ...doc } }
  })
  const ws = new CanvasWorkspace('', undefined, 'chat', async () => 'chat', async () => 'png')
  ws.sceneInk = true
  await ws.act({ action: 'open' })
  await ws.tidyInk()
  expect(spy.mock.calls.find(([, path]) => path.endsWith('/recognize'))?.[2])
    .toMatchObject({ ids: ['s8', 's9'], rev: 9, boxes: { s8: expect.any(Array) } })
  expect(ws.state.get().review?.plan.summary).toEqual(['User A'])
  doc.rev++
  await ws.act({ action: 'read' })
  expect(ws.state.get().review).toBeUndefined()
  await ws.reviewInk(true)
  expect(spy.mock.calls.some(([, path]) => path.endsWith('/commit'))).toBe(false)
  await ws.tidyInk()
  await ws.reviewInk(true)
  expect(spy.mock.calls.find(([, path]) => path.endsWith('/commit'))?.[2])
    .toMatchObject({ actor: 'hermes', base_rev: 10, ops: plan.ops })
  vi.restoreAllMocks()
})

it('keeps partners beside the subject, with children below and grandparents above', () => {
  const doc = { layout: 'TB', nodes: ['focus','other','child','partner','parent','grand'].map(id =>
    ({ id: 'p-' + id, label: id, shape: 'card' })),
    edges: [['focus','other','co-parent'], ['focus','child','parent'], ['other','child','parent'],
      ['focus','partner','partner'], ['parent','focus','parent'], ['grand','parent','parent']]
      .map(([from,to,label]) => ({ from: 'p-' + from, to: 'p-' + to, label })) }
  const { nodes } = ConduitCanvasRuntime.computeLayout(doc)
  expect(nodes['p-focus'].y).toBe(nodes['p-partner'].y)
  expect(nodes['p-other'].x).toBeLessThan(nodes['p-focus'].x)
  expect(nodes['p-grand'].y).toBeLessThan(nodes['p-parent'].y)
  expect(nodes['p-child'].y).toBeGreaterThan(nodes['p-focus'].y)
})

it('allows only web sources and positive message IDs as destinations', async () => {
  const {canvasLink, canvasToolDeclaration} = await import('../src/renderer/src/state/conduitCanvas')
  expect(canvasLink('#123')).toEqual({message:123})
  expect(canvasLink('https://en.wikipedia.org/wiki/Sophie_Gr%C3%A9goire_Trudeau')?.web?.hostname).toBe('en.wikipedia.org')
  for (const input of ['#0','#-1','#9999999999999999999','https://user:pass@example.org','file:///foo','data:,x','javascript:void(0)','https://a b','//host','https:///host']) {
    expect(canvasLink(input)).toBeUndefined()
  }
  const schema = canvasToolDeclaration().parameters as { properties: Record<string,unknown> }
  expect(schema.properties).not.toHaveProperty('inspect')
  expect(schema.properties.export_as).toMatchObject({enum:['png']})
})
