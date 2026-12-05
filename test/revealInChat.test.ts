// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { revealChatKey, revealInChat } from '../src/renderer/src/state/revealInChat'

/**
 * Desktop issue 1261 (RuanMD): a file opened in one conversation's Folder stayed on screen after switching
 * to another conversation. The panel opens the file a reply named when it mounts, so a reveal that outlived
 * its chat re-opened that chat's file in the next chat's panel. The reveal now belongs to the chat that made it.
 */

const reads: string[] = []
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string) => {
      const url = new URL(path, 'http://x')
      if (url.pathname.endsWith('/list')) {
        return { entries: [{ name: 'a.txt', path: '/talk/a.txt', mtime: 1 }] }
      }
      if (url.pathname.endsWith('/read-text')) {
        const file = url.searchParams.get('path')!
        reads.push(file)
        return { path: file, text: `text of ${file}` }
      }
      return {}
    }
  },
  GatewayError: class extends Error {}
}))

beforeEach(() => {
  reads.length = 0
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

afterEach(() => {
  document.body.innerHTML = ''
})

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0))
  })

const chatA = { id: 'chat-a', profile: 'default' }
const chatB = { id: 'chat-b', profile: 'default' }
const revealA = { path: '/talk/a.txt', id: 1, chat: revealChatKey(chatA) }

async function mountPanel(root: string, reveal: { path: string; id: number } | null) {
  const path = '../src/renderer/src/components/FilesPanel.tsx'
  const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const panel = createRoot(host)
  act(() =>
    panel.render(
      createElement(FilesPanel as never, { root, refreshKey: 0, reveal, onInsertPath: () => {}, onClose: () => {} } as never)
    )
  )
  await settle()
  return { host, unmount: () => act(() => panel.unmount()) }
}

describe('a file a reply named belongs to the chat that named it (issue 1261)', () => {
  it('names a chat by its stored id, else its new chat’s draft, with its bot; bots do not share a name', () => {
    expect(revealChatKey({ id: 'c1', profile: 'default' })).toBe(revealChatKey({ id: 'c1' }))
    expect(revealChatKey({ id: 'c1', profile: 'Atlas' })).toBe(revealChatKey({ id: 'c1', profile: 'atlas' }))
    expect(revealChatKey({ id: 'c1' })).not.toBe(revealChatKey({ id: 'c2' }))
    expect(revealChatKey({ id: 'c1' })).not.toBe(revealChatKey({ id: 'c1', profile: 'atlas' }))
    expect(revealChatKey({ id: 'c1' })).not.toBe(revealChatKey({ draft: 7 }))
    expect(revealChatKey({ draft: 7 })).not.toBe(revealChatKey({ draft: 8 }))
  })

  it('hands a reveal only to its own chat, and to no chat when there is none', () => {
    expect(revealInChat(revealA, chatA)).toBe(revealA)
    expect(revealInChat(revealA, chatB)).toBeNull()
    expect(revealInChat(revealA, { id: 'chat-a', profile: 'atlas' })).toBeNull()
    expect(revealInChat(null, chatA)).toBeNull()
  })

  it('opens no file from another chat when the panel comes back for a different chat, and opens its own again', async () => {
    // The chat-b panel mounts while chat A's reveal is still remembered: it must show the tree, not A's file.
    const other = await mountPanel('/other', revealInChat(revealA, chatB))
    expect(other.host.querySelector('.ws-code')).toBeNull()
    expect(reads).toEqual([])
    other.unmount()

    // Back in chat A, the panel opens the file A named again — the issue asks for that too.
    const own = await mountPanel('/talk', revealInChat(revealA, chatA))
    expect(reads).toEqual(['/talk/a.txt'])
    expect(own.host.querySelector('.ws-code')?.textContent).toContain('text of /talk/a.txt')
  })

  it('wires App’s panels to the scoped reveal, and stores the chat with the reveal (source pin)', () => {
    const app = readFileSync(join(__dirname, '../src/renderer/src/App.tsx'), 'utf8').replace(/\s+/g, ' ')
    expect(app).toContain('const shownReveal = revealInChat(reveal, revealChat)')
    expect(app).toContain('chat: revealChatKey(revealChat) }))')
    expect(app).not.toMatch(/reveal=\{reveal\}/)
    expect(app.match(/reveal=\{shownReveal\}/g)?.length).toBe(2)
  })
})
