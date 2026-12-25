// @vitest-environment happy-dom
/**
 * A file staged in the composer, opened from its chip in the viewer (desktop#611): the copy the viewer is shown from
 * is held while the viewer is open, and let go when the viewer closes (desktop#2546).
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Keep the component imports out of the Node typecheck, as other renderer tests do.
const components = '../src/renderer/src/components/'
const load = async (name: string) => (await import(/* @vite-ignore */ `${components}${name}.tsx`)) as Record<string, unknown>

let host: HTMLElement
let root: Root
let staged: { name: string; mime: string; base64: string; ticket?: string }[]
let cancelled: string[]

beforeEach(() => {
  setLanguage('en')
  staged = []
  cancelled = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    viewStagedFile: async (name: string, mime: string, base64: string, ticket?: string) => {
      staged.push({ name, mime, base64, ticket })
      return { url: 'conduit-file://shot/file.png' }
    },
    cancelViewHostFile: (ticket: string) => cancelled.push(ticket)
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const draw = async (file: { name: string; mime: string; base64: string }) => {
  const { FileViewer } = await load('FileViewer')
  await act(async () => {
    root.render(createElement(FileViewer as never, { file: { staged: file }, name: file.name, onClose: () => {} }))
    for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0))
  })
}

describe('a staged file in the viewer', () => {
  it('holds the copy it is shown from while the viewer is open, and lets it go when the viewer closes', async () => {
    await draw({ name: 'shot.png', mime: 'image/png', base64: 'AAAA' })

    expect(staged.length).toBe(1)
    expect(typeof staged[0]!.ticket).toBe('string')
    expect(document.querySelector('.file-viewer img')?.getAttribute('src')).toBe('conduit-file://shot/file.png')
    expect(cancelled).toEqual([])

    act(() => root.unmount())

    expect(cancelled).toEqual([staged[0]!.ticket])
    root = createRoot(host)
  })
})
