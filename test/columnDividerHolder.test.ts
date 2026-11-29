// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, expect, it, vi } from 'vitest'
import { PANEL_COLUMN, type ColumnBounds } from '../src/renderer/src/state/columnWidths'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Props = {
  label: string
  bounds: ColumnBounds
  sign: 1 | -1
  width: number | null
  onLive: (width: number | null) => void
  onCommit: (width: number | null) => void
}
let ColumnDivider: ComponentType<Props>
beforeAll(async () => {
  // The node test tsconfig has no JSX; resolve the component the same way as the other render tests.
  const component = '../src/renderer/src/components/ColumnDivider.tsx'
  ;({ ColumnDivider } = (await import(/* @vite-ignore */ component)) as { ColumnDivider: ComponentType<Props> })
})

it("measures the side panel past a closing Workbench's holder", () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onCommit = vi.fn()
  act(() =>
    root.render(
      createElement(
        'div',
        null,
        createElement(ColumnDivider, { label: 'Side panel width', bounds: PANEL_COLUMN, sign: -1, width: null, onLive: () => {}, onCommit }),
        // The Workbench sliding away: its holder is inert until the slide ends.
        createElement('div', { className: 'panel-motion', inert: true }, createElement('aside', { className: 'bench' })),
        createElement('div', { className: 'panel-motion' }, createElement('aside', { className: 'ws-panel' }))
      )
    )
  )
  vi.spyOn(host.querySelector('.bench')!, 'getBoundingClientRect').mockReturnValue({ width: 640 } as DOMRect)
  vi.spyOn(host.querySelector('.ws-panel')!, 'getBoundingClientRect').mockReturnValue({ width: 400 } as DOMRect)
  act(() => host.querySelector('.column-divider')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
  expect(onCommit).toHaveBeenCalledWith(440)
  act(() => root.unmount())
  host.remove()
})

it("measures the side panel past a closed panel's empty slide holder", () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onCommit = vi.fn()
  act(() =>
    root.render(
      createElement(
        'div',
        null,
        createElement(ColumnDivider, { label: 'Side panel width', bounds: PANEL_COLUMN, sign: -1, width: null, onLive: () => {}, onCommit }),
        // The Workbench's holder, empty while it's closed, sits between the line and the side panel's.
        createElement('div', { className: 'panel-motion' }),
        createElement('div', { className: 'panel-motion' }, createElement('aside', { className: 'ws-panel' }))
      )
    )
  )
  const panel = host.querySelector('.ws-panel')!
  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ width: 400 } as DOMRect)
  const line = host.querySelector('.column-divider')!
  // For a trailing column, the left arrow widens it by a step from its measured width.
  act(() => line.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
  expect(onCommit).toHaveBeenCalledWith(440)
  act(() => root.unmount())
  host.remove()
})
