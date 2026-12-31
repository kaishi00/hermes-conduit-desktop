import { describe, expect, it, vi, beforeEach } from 'vitest'
import ConduitCanvasRuntime from '../src/renderer/src/canvas/runtime'
import {
  $activeCanvasDoc,
  $activeCanvasId,
  $canvasOpen,
  CONDUIT_CANVAS_TOOL_NAME,
  callCanvasBlock,
  parseCanvasDirectives,
  withCallCanvas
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
