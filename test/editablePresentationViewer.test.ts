// @vitest-environment happy-dom
import { act, createElement, Fragment, type FunctionComponent } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { readEditablePresentation, renderEditablePresentation } from '../src/shared/editablePresentation'
import { settle } from './hookHarness'

const API = '/api/plugins/conduit_push/pages/slides'
const original = [{ title: 'Plan', body: 'Start here' }, { title: 'Decision', body: 'Pick one' }]
const originalHTML = renderEditablePresentation(original)
const portal = () => document.querySelector<HTMLElement>('[aria-label="Presentation editor"]')!

let root: ReturnType<typeof createRoot>
let host: HTMLDivElement
let writes: string[]
let save: ReturnType<typeof vi.fn>
let sendPage: ReturnType<typeof vi.fn>
let responseHTML: string

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  writes = []
  responseHTML = originalHTML
  save = vi.fn(async (_name: string, _body: ArrayBuffer) => true)
  sendPage = vi.fn(async (_html: string, _storage: boolean) => 'about:blank')
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (method: string, path: string) => {
      if (method !== 'GET') writes.push(method + ' ' + path)
      const result = path.endsWith('/html') ? responseHTML :
        path.endsWith('/data') ? { data: {} } : { page: { id: 'slides', title: 'Slides', current: 2, versions: [{ n: 1 }, { n: 2 }] } }
      expect(path.startsWith(API)).toBe(true)
      return { ok: true, result }
    },
    pageUrl: sendPage,
    saveBytes: save
  }
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function openLiveDeck() {
  const path = '../src/renderer/src/components/LivePages.tsx'
  const { LivePageFull } = await import(/* @vite-ignore */ path) as {
    LivePageFull: FunctionComponent<{
      id: string; title: string; store: { host: null; profile: string }; onClose: () => void
    }>
  }
  const editor = '../src/renderer/src/components/EditablePresentation.tsx'
  const { PresentationHost } = await import(/* @vite-ignore */ editor) as { PresentationHost: FunctionComponent }
  const dialogs = '../src/renderer/src/components/Dialogs.tsx'
  const { DialogHost } = await import(/* @vite-ignore */ dialogs) as { DialogHost: FunctionComponent }
  const render = (visible: boolean) => act(() => root.render(createElement(Fragment, null,
    createElement(PresentationHost, null, visible ?
    createElement(LivePageFull, { id: 'slides', title: 'Slides', store: { host: null, profile: 'default' }, onClose: () => undefined }) : null),
    createElement(DialogHost)
  )))
  render(true)
  await settle()
  return () => render(false)
}

function click(label: string, within: ParentNode = document) {
  const node = [...within.querySelectorAll('button')].find(button => button.textContent === label)
  if (!node) throw new Error('Button not found: ' + label)
  act(() => node.click())
}

describe('Live Pages presentation editor in the real view', () => {
  it('edits a copy, reorders, undoes, downloads, presents without storage, and leaves the host untouched', async () => {
    await openLiveDeck()
    click('Edit a copy')
    expect(portal()).toBeTruthy()
    const title = portal().querySelector<HTMLInputElement>('input[maxlength]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Revised plan')
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(portal().querySelector('h2')?.textContent).toBe('Revised plan')
    click('Move down', portal())
    click('Undo', portal())
    expect(portal().querySelector('h2')?.textContent).toBe('Revised plan')
    click('Move down', portal())
    click('Download HTML', portal())
    await settle()
    const [name, bytes] = save.mock.calls[0]!
    expect(name).toBe('Decision.html')
    expect(readEditablePresentation(new TextDecoder().decode(bytes))).toEqual([original[1], { title: 'Revised plan', body: 'Start here' }])
    expect(writes).toEqual([])
    click('Present slides', portal())
    await settle()
    expect(sendPage.mock.calls.at(-1)?.[1]).toBe(false)
    click('Done')
    expect(portal()).toBeTruthy()
    click('Done', portal())
    await settle()
    expect(portal()).toBeNull()
    expect(responseHTML).toBe(originalHTML)
  })

  it('warns before discarding a changed copy and keeps the edit when cancelled', async () => {
    await openLiveDeck()
    click('Edit a copy')
    const title = portal().querySelector<HTMLInputElement>('input[maxlength]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Unsaved')
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    click('Done', portal())
    expect(document.querySelector('.conduit-dialog')?.textContent).toContain('Discard changes to this presentation?')
    click('Cancel')
    await settle()
    expect(portal().querySelector('h2')?.textContent).toBe('Unsaved')
    click('Done', portal())
    click('Discard')
    await settle()
    expect(portal()).toBeNull()
    expect(writes).toEqual([])
  })

  it('retains an unsaved copy after the originating section unmounts, including through presentation', async () => {
    const leave = await openLiveDeck()
    click('Edit a copy')
    const title = portal().querySelector<HTMLInputElement>('input[maxlength]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Keep this')
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    leave()
    expect(portal().querySelector('h2')?.textContent).toBe('Keep this')
    click('Done', portal())
    click('Cancel')
    await settle()
    click('Present slides', portal())
    await settle()
    expect(sendPage.mock.calls.at(-1)?.[0]).toContain('Keep this')
    click('Done')
    expect(portal().querySelector('h2')?.textContent).toBe('Keep this')
    expect(writes).toEqual([])
  })

  it('still presents old decks but does not claim they can be edited', async () => {
    responseHTML = '<!doctype html>\n<!-- conduit:slides-v1 -->\n<main data-conduit-deck><section data-conduit-slide>Legacy</section></main>'
    await openLiveDeck()
    expect([...document.querySelectorAll('button')].map(node => node.textContent)).not.toContain('Edit a copy')
    click('Present slides')
    await settle()
    expect(sendPage.mock.calls.at(-1)?.[1]).toBe(false)
  })
})
