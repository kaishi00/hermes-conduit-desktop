// @vitest-environment happy-dom
/**
 * The Folder's and the file viewer's confirmations across a shown-dashboard switch (issue 1646).
 *
 * `DialogHost` mounts outside the keyed `Shell`, so a question the Folder or a file card's viewer drew
 * outlived the page that asked it, and the workspace verbs it guarded are sent unpinned: a late Delete
 * or Replace went to the Hermes shown by then and acted on its file at the same path. The panels now
 * ask through `usePageDialogs`, so the question dies with the page, as #1458's fix did for Scheduled
 * and the board. The stand-in for main routes an unpinned call to whichever dashboard is shown, as
 * `test/confirmAcrossDashboardSwitch.test.ts` does.
 */
import { StrictMode, act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { settle } from './hookHarness'

const A = 'https://a.example'
const B = 'https://b.example'

type Call = { method: string; path: string; host: string; body?: unknown }

let shown = A
let calls: Call[] = []
let filesByHost: Record<string, Map<string, string>> = {}
let refuseNextSave = false

function answer(host: string, method: string, path: string, body: unknown): { ok: true; result: unknown } | { ok: false; error: string; code?: number } {
  const url = new URL(path, 'http://x')
  const files = filesByHost[host]
  if (url.pathname === '/api/plugins/conduit_push/capabilities')
    return { ok: true, result: { version: '0.9.0', loaded_version: '0.9.0', restart_needed: false, capabilities: ['workspace-files'], managed_by: null, degraded: [] } }
  if (url.pathname === '/api/plugins/conduit_push/workspace/list')
    return { ok: true, result: { entries: [...files.keys()].map(file => ({ name: file.split('/').pop(), path: file, mtime: 1 })) } }
  if (url.pathname === '/api/fs/read-text') {
    const file = url.searchParams.get('path') ?? ''
    return files.has(file) ? { ok: true, result: { path: file, text: files.get(file) } } : { ok: false, error: 'Not Found', code: 404 }
  }
  const sent = (body ?? {}) as { path?: string; content?: string }
  if (method === 'POST' && url.pathname === '/api/plugins/conduit_push/workspace/delete') {
    if (!sent.path || !files.delete(sent.path)) return { ok: false, error: 'That file is no longer there', code: 404 }
    return { ok: true, result: {} }
  }
  if (method === 'POST' && url.pathname === '/api/plugins/conduit_push/workspace/save') {
    if (refuseNextSave) {
      refuseNextSave = false
      return { ok: false, error: 'This file changed on your Hermes host.', code: 409 }
    }
    files.set(sent.path ?? '', sent.content ?? '')
    return { ok: true, result: { entry: { mtime: 2 } } }
  }
  return { ok: true, result: {} }
}

beforeEach(() => {
  setLanguage('en')
  localStorage.clear()
  shown = A
  calls = []
  refuseNextSave = false
  filesByHost = { [A]: new Map([['/r/notes.txt', 'A notes']]), [B]: new Map([['/r/notes.txt', 'B notes']]) }
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    {
      platform: 'linux',
      httpOutcome: async (method: string, path: string, body?: unknown, _timeout?: unknown, pinnedHost?: string) => {
        if (pinnedHost !== undefined && pinnedHost !== shown) return { ok: false, error: 'That Hermes is no longer shown.' }
        calls.push({ method, path, host: shown, body })
        return answer(shown, method, path, body)
      },
      rpcOutcome: async () => ({ ok: true, result: {} })
    } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

afterEach(() => {
  document.body.replaceChildren()
})

const text = (node: ParentNode) => node.textContent ?? ''
const posts = (verb: string) => calls.filter(call => call.method === 'POST' && call.path.includes(`/workspace/${verb}`))
const settleMore = async () => {
  for (let i = 0; i < 6; i++) await settle()
}

async function importFresh() {
  vi.resetModules()
  // Paths in variables: a literal .tsx import fails typecheck in this node project (TS6142).
  const dialogsPath = '../src/renderer/src/components/Dialogs.tsx'
  const filesPath = '../src/renderer/src/components/FilesPanel.tsx'
  const viewerPath = '../src/renderer/src/components/FileViewer.tsx'
  const dg = (await import(/* @vite-ignore */ dialogsPath)) as { DialogHost: unknown }
  const fp = (await import(/* @vite-ignore */ filesPath)) as { FilesPanel: unknown }
  const fv = (await import(/* @vite-ignore */ viewerPath)) as { FileViewer: unknown }
  return { DialogHost: dg.DialogHost, FilesPanel: fp.FilesPanel, FileViewer: fv.FileViewer }
}

/** DialogHost outside the Shell, as main.tsx mounts it: it survives the page's unmount. */
function mountDialogs(DialogHost: unknown) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(createElement(DialogHost as never)))
  return { container, unmount: () => act(() => root.unmount()) }
}

/** One page per dashboard, as Shell key={status.url} draws it, under StrictMode as the app runs: a switch is a fresh root. */
function mountPage(component: unknown, props: Record<string, unknown>) {
  let root: ReturnType<typeof createRoot> | null = null
  let container = document.createElement('div')
  const draw = async (next: string) => {
    if (root) await act(async () => root!.unmount())
    shown = next
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root!.render(createElement(StrictMode, null, createElement(component as never, props as never))))
    await settleMore()
  }
  return {
    draw,
    containerOf: () => container,
    unmount: () => {
      if (root) act(() => root!.unmount())
    }
  }
}

function bySelector(host: ParentNode, selector: string, needle?: string): HTMLElement {
  const found = [...host.querySelectorAll(selector)].find(el => !needle || (el.textContent ?? '').includes(needle))
  if (!found) throw new Error(`no ${selector}${needle ? ` "${needle}"` : ''}`)
  return found as HTMLElement
}

const dialogButton = (label: string) => bySelector(document.body.querySelector('.conduit-dialog') ?? document.body, 'button', label)

async function click(element: HTMLElement) {
  await act(async () => {
    element.click()
    await settle()
  })
  await settleMore()
}

/** The row's menu, then Delete, as the Folder asks a file's removal. */
async function openRowDelete(page: { containerOf: () => HTMLElement }) {
  const row = bySelector(page.containerOf(), '.ws-tree .ws-row', 'notes.txt')
  await act(async () => {
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle()
  })
  await click(bySelector(page.containerOf(), '[role="menuitem"]', 'Delete'))
}

/** Edit, change the words, Save: the host answers 409 and the viewer asks to replace. The viewer draws in a portal on the body. */
async function askReplace() {
  await click(bySelector(document.body, 'button', 'Edit'))
  const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(editor, 'A notes, edited')
    editor.dispatchEvent(new Event('input', { bubbles: true }))
  })
  refuseNextSave = true
  await click(bySelector(document.body, 'button', 'Save'))
}

const folderProps = { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} }
const viewerProps = { file: { path: '/r/notes.txt', saving: false, onDownload: () => {} }, name: 'notes.txt', onClose: () => {} }

describe("the Folder's and file viewer's confirmations across a shown-dashboard switch (issue 1646)", () => {
  it("Folder: a Delete asked on A goes with the page, so B's file at the same path is never deleted", async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.FilesPanel, folderProps)

    await page.draw(A)
    await openRowDelete(page)
    expect(text(dialogs.container)).toContain('Delete “notes.txt”?')

    // Main jumps the window to B (pairing.ts:143): the Shell remounts and this page goes with it.
    await page.draw(B)
    expect(text(dialogs.container)).not.toContain('Delete “notes.txt”?')

    await settleMore()
    expect(posts('delete')).toHaveLength(0)
    expect(filesByHost[B].get('/r/notes.txt')).toBe('B notes')
    expect(filesByHost[A].get('/r/notes.txt')).toBe('A notes')
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it('Folder control: with no switch the Delete still removes the file on its own Hermes', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.FilesPanel, folderProps)

    await page.draw(A)
    await openRowDelete(page)
    await click(dialogButton('Delete'))
    expect(posts('delete')).toHaveLength(1)
    expect(posts('delete')[0].host).toBe(A)
    expect(filesByHost[A].has('/r/notes.txt')).toBe(false)
    expect(filesByHost[B].get('/r/notes.txt')).toBe('B notes')
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it("Viewer: a Replace asked after a 409 on A goes with the page, so B's file is never saved over", async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.FileViewer, viewerProps)

    await page.draw(A)
    await askReplace()
    expect(text(dialogs.container)).toContain('Replace it with your changes?')
    expect(posts('save')).toHaveLength(1)

    await page.draw(B)
    expect(text(dialogs.container)).not.toContain('Replace it with your changes?')

    await settleMore()
    expect(posts('save')).toHaveLength(1)
    expect(filesByHost[B].get('/r/notes.txt')).toBe('B notes')
    dialogs.unmount()
    page.unmount()
  }, 20_000)

  it('Viewer control: with no switch the Replace saves over the file on its own Hermes', async () => {
    const m = await importFresh()
    const dialogs = mountDialogs(m.DialogHost)
    const page = mountPage(m.FileViewer, viewerProps)

    await page.draw(A)
    await askReplace()
    await click(dialogButton('OK'))
    expect(posts('save')).toHaveLength(2)
    expect(posts('save')[1].host).toBe(A)
    expect(filesByHost[A].get('/r/notes.txt')).toBe('A notes, edited')
    expect(filesByHost[B].get('/r/notes.txt')).toBe('B notes')
    dialogs.unmount()
    page.unmount()
  }, 20_000)
})
