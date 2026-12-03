// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

const now = Date.now()
const writer = { id: '20261203_101500_ab12cd', title: 'Writer chat', activeAt: now, pinned: false, profile: 'writer' }
const plain = { id: '20261203_090000_ef34ab', title: 'Plain chat', activeAt: now, pinned: false }
let host: HTMLDivElement
let root: Root | undefined
let copies: string[]
let refuse: boolean

beforeEach(() => {
  copies = []
  refuse = false
  const testWindow = window as unknown as { conduit: unknown }
  testWindow.conduit = { platform: 'linux', httpOutcome: async () => ({ ok: true, result: {} }) }
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => (refuse ? Promise.reject(new Error('denied')) : void copies.push(text)) }
  })
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = undefined
  host.remove()
})

const menuItem = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(el => el.textContent?.trim() === label)
const settle = () => act(async () => void (await Promise.resolve()))

async function openMenu(row: typeof writer | typeof plain) {
  const path = '../src/renderer/src/components/ChatList.tsx'
  const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
  root = createRoot(host)
  act(() => root!.render(createElement(ChatList as never, {
    rows: [row], error: null, selectedId: null, runningIds: new Set(), onSelect: () => {}, onNewChat: () => {}, onPin: async () => true
  } as never)))
  act(() => host.querySelector<HTMLButtonElement>('.row-more')!.click())
}

describe('Copy Session ID and Copy Session Reference (desktop issue 1175)', () => {
  it("copies the row's exact session id from its menu and says so", async () => {
    await openMenu(writer)
    act(() => menuItem('Copy Session ID')!.click())
    await settle()
    expect(copies).toEqual([writer.id])
    expect(menuItem('Copied')).toBeDefined()
  })

  it('copies the profile-qualified @session reference Hermes Desktop reads', async () => {
    await openMenu(writer)
    act(() => menuItem('Copy Session Reference')!.click())
    await settle()
    expect(copies).toEqual([`@session:writer/${writer.id}`])
  })

  it("qualifies a chat with no profile as the default profile's", async () => {
    const path = '../src/renderer/src/state/sessionRef.ts'
    const { sessionReference } = (await import(/* @vite-ignore */ path)) as { sessionReference: (row: { id: string; profile?: string }) => string }
    expect(sessionReference(plain)).toBe(`@session:default/${plain.id}`)
  })

  it('says when the clipboard refuses', async () => {
    refuse = true
    await openMenu(writer)
    act(() => menuItem('Copy Session ID')!.click())
    await settle()
    expect(menuItem("Couldn't copy")).toBeDefined()
  })
})
