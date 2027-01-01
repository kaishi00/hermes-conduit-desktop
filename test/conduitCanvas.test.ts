import { describe, expect, it, vi, beforeEach } from 'vitest'
import ConduitCanvasRuntime from '../src/renderer/src/canvas/runtime'
import { gateway } from '../src/renderer/src/gateway'
import {
  $activeCanvasDoc,
  $activeCanvasId,
  $canvasOpen,
  CONDUIT_CANVAS_TOOL_NAME,
  callCanvasBlock,
  parseCanvasDirectives,
  withCallCanvas,
  workCallCanvas
} from '../src/renderer/src/state/conduitCanvas'
import { NO_PHONE_READS } from '../src/renderer/src/state/phoneReads'

describe('Conduit Canvas (Desktop)', () => {
  beforeEach(() => {
    $activeCanvasId.set(null)
    $activeCanvasDoc.set(null)
    $canvasOpen.set(false)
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
    $activeCanvasId.set('c1')
    const out = await workCallCanvas(
      {
        action: 'commit',
        base_rev: '1',
        ops: JSON.stringify([{ op: 'upsert_node', id: 'gw', label: 'Edge' }]),
        camera: JSON.stringify({ mode: 'fit' })
      },
      { profile: 'default', sessionId: 's1' }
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
