// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The host's file: its text and date move on as a scheduled job rewrites it.
let version = 1
const reads: string[] = []
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string) => {
      const url = new URL(path, 'http://x')
      if (url.pathname.endsWith('/list')) return { entries: [{ name: 'notes.md', path: '/r/notes.md', mtime: version }] }
      if (url.pathname.endsWith('/read-text')) {
        reads.push(url.searchParams.get('path')!)
        return { path: '/r/notes.md', text: `version ${version}` }
      }
      return {}
    }
  },
  GatewayError: class extends Error {}
}))

beforeEach(() => {
  version = 1
  reads.length = 0
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

const settle = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0))
})

// PocketManey, Reddit 2026-11-30: a file open in the Folder kept its old text
// after a scheduled job rewrote it, and Refresh didn't read it again.
describe('a file open in the Folder shows what the host has now', () => {
  it('Refresh and the window coming back read the file on screen again, and a draft with changes is kept and told', async () => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.md')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    const shown = () => host.querySelector('.ws-code')?.textContent ?? ''
    expect(shown()).toContain('version 1')

    // Refresh reads it again in place.
    version = 2
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect(shown()).toContain('version 2')

    // Back to the window: read again, once for focus that comes and goes at once.
    version = 3
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(shown()).toContain('version 3')
    const readsAfterFocus = reads.length
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(reads.length).toBe(readsAfterFocus)

    // Being edited with changes: the draft stays, the editor says the file moved on.
    const edit = [...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === 'Edit') as HTMLButtonElement
    act(() => edit.click())
    await settle()
    const editor = host.querySelector('.ws-editor') as HTMLTextAreaElement
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(editor, 'my words')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    version = 4
    const readsBeforeEdit = reads.length
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect((host.querySelector('.ws-editor') as HTMLTextAreaElement).value).toBe('my words')
    expect(host.querySelector('.ws-viewer [role="status"]')?.textContent).toContain('changed on your Hermes host')
    expect(reads.length).toBe(readsBeforeEdit)
    act(() => root.unmount())
  })
})
