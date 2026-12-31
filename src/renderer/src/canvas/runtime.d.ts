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

export interface CanvasController {
  update: (doc: unknown) => void
  applyCamera: (camera: Record<string, unknown>) => void
  exportSvg: () => string
  exportPng: (scale?: number) => Promise<string>
  destroy: () => void
}

export interface ConduitCanvasRuntimeAPI {
  measureNode: (node: unknown) => { w: number; h: number; shape: string }
  toElkGraph: (doc: unknown) => Record<string, unknown>
  computeLayout: (doc: unknown) => CanvasLayoutResult
  renderSvg: (doc: unknown, options?: { light?: boolean; layoutResult?: CanvasLayoutResult; width?: number; height?: number }) => string
  mount: (
    container: HTMLElement,
    options?: {
      light?: boolean
      onPin?: (id: string, x: number, y: number) => void
      onSelect?: (id: string) => void
    }
  ) => CanvasController
}

declare const ConduitCanvasRuntime: ConduitCanvasRuntimeAPI
export default ConduitCanvasRuntime
