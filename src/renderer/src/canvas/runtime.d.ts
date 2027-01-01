export interface CanvasLayoutBox {
  x: number
  y: number
  w: number
  h: number
}

export interface CanvasLayoutResult {
  nodes: Record<string, CanvasLayoutBox>
  groups: Record<string, CanvasLayoutBox>
  bounds: CanvasLayoutBox
}

export type CanvasTool = 'select' | 'draw' | 'laser'
export type CanvasTarget = { kind: 'node' | 'edge'; id: string }

export interface CanvasView {
  laser?: CanvasTarget | null
  width: number
  height: number
  x: number
  y: number
  zoom: number
  fit: boolean
}

export interface CanvasController {
  setTool: (tool: CanvasTool) => void
  setMultiple: (enabled: boolean) => void
  clearTarget: () => void
  removeSelection: () => void
  setDrawing: (enabled: boolean) => void
  update: (doc: unknown) => void
  applyCamera: (camera: Record<string, unknown>) => void
  exportSvg: () => string
  exportPng: (scale?: number) => Promise<string>
  destroy: () => void
}

export interface ConduitCanvasRuntimeAPI {
  nodeColors: (node: unknown, light?: boolean) => { fill: string; stroke: string; text: string; muted: string }
  measureNode: (node: unknown) => { w: number; h: number; shape: string }
  toElkGraph: (doc: unknown) => Record<string, unknown>
  computeLayout: (doc: unknown) => CanvasLayoutResult
  renderSvg: (doc: unknown, options?: { light?: boolean; layoutResult?: CanvasLayoutResult; width?: number; height?: number }) => string
  mount: (
    container: HTMLElement,
    options?: {
      light?: boolean
      onPin?: (id: string, x: number, y: number, rev: number) => void
      onView?: (view: CanvasView) => void
      onStrokeStart?: () => void
      onStroke?: (points: [number, number][], width: number) => void
      onSelect?: (id: string | null, selection: string[]) => void
      onLaser?: (target: CanvasTarget | null) => void
      onRemove?: (id: string, rev: number) => void
    }
  ) => CanvasController
}

declare const ConduitCanvasRuntime: ConduitCanvasRuntimeAPI
export default ConduitCanvasRuntime
