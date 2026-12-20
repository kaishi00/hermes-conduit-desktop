// @vitest-environment happy-dom
/**
 * Guest access stage 3 in the guest chat: Attach and the mic only for owners whose plugin takes
 * files, a reply's pictures and cards, a placeholder per missing picture, and a card's follow-up
 * sent as a message.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

const sends: unknown[][] = []
const stages: unknown[][] = []
const saves: unknown[][] = []
let page: unknown = { messages: [], more: false }
let sendAnswer: () => Promise<unknown> = async () => ({ ok: true, value: { turn: 't1', chat: 'c_1' } })
let stageAnswer: (name: string) => Promise<unknown> = async (name) => ({ ok: true, value: { upload: '20261219-' + 'a'.repeat(32), name, size: 4, mime: 'image/png', kind: 'image' } })

;(window as unknown as { conduit: unknown }).conduit = {
  guest: {
    onTurn: () => () => undefined,
    onOwners: () => () => undefined,
    owners: async () => [],
    turns: async () => [],
    page: async () => ({ ok: true, value: page }),
    send: (...args: unknown[]) => { sends.push(args); return sendAnswer() },
    stage: (...args: unknown[]) => { stages.push(args); return stageAnswer(args[1] as string) },
    unstage: async () => undefined,
    file: async () => ({ kind: 'ready', url: 'conduit-file://gabc/file.png' }),
    avatar: async (_owner: string, bot: string) => (bot === 'furina' ? 'conduit-file://gface/avatar.png' : null),
    saveFile: async (...args: unknown[]) => { saves.push(args); return 'saved' },
    stop: async () => ({ ok: true, value: null }),
    answer: async () => ({ ok: true, value: null }),
    sync: async () => undefined,
  },
}

const ownerWith = (features: string[]) => ({ inbox: 'i_eric', ownerName: 'Eric', guestName: 'Mei', guestId: 'g_mei', bots: [{ id: 'furina', name: 'Furina' }], joined: true, features, notify: true })
const bot = { id: 'furina', name: 'Furina' }
const chatPath = '../src/renderer/src/components/guest/GuestChat.tsx'

async function mount(features: string[], chat: string | null = 'c_1') {
  const { GuestChat } = await import(/* @vite-ignore */ chatPath) as { GuestChat: never }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(createElement(GuestChat, { owner: ownerWith(features), bot, chat, shared: false } as never)))
  await settle()
  return { host, unmount: () => act(() => root.unmount()) }
}

const label = (host: HTMLElement, name: string) => host.querySelector(`[aria-label="${name}"]`)

describe('guest chat media', () => {
  it('keeps the text composer without features', async () => {
    const { host, unmount } = await mount([])
    expect(label(host, 'Attach files')).toBeNull()
    expect(label(host, 'Record a voice message')).toBeNull()
    unmount()
  })

  it('shows attach and mic with files', async () => {
    const { host, unmount } = await mount(['files', 'push'])
    expect(label(host, 'Attach files')).not.toBeNull()
    expect(label(host, 'Record a voice message')).not.toBeNull()
    unmount()
  })

  it('draws a reply picture and a placeholder per missing picture', async () => {
    page = { messages: [{ id: 1, role: 'assistant', text: 'Here', at: 1, author: null, truncated: false,
      files: [{ file: 'f.' + '1'.repeat(32), name: 'chart.png', size: 10, mime: 'image/png', kind: 'image' }], cards: null, missingPictures: 2 }], more: false }
    const { host, unmount } = await mount(['files'])
    await settle()
    expect(host.querySelector('.guest-picture img')?.getAttribute('src')).toBe('conduit-file://gabc/file.png')
    expect(host.querySelectorAll('.guest-picture.missing')).toHaveLength(2)
    unmount()
    page = { messages: [], more: false }
  })

  it("opens a bot's file in Conduit's viewer and never runs it", async () => {
    const opened: unknown[] = []
    ;(window.conduit as unknown as { guest: Record<string, unknown> }).guest.openFile = async (...args: unknown[]) => { opened.push(args); return true }
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response(new Uint8Array([104, 105]))) as typeof fetch
    page = { messages: [{ id: 1, role: 'assistant', text: 'Here', at: 1, author: null, truncated: false,
      files: [{ file: 'f.' + '3'.repeat(32), name: 'setup.exe', size: 10, mime: 'application/octet-stream', kind: 'file' }], cards: null, missingPictures: 0 }], more: false }
    const { host, unmount } = await mount(['files'])
    await settle()
    await act(async () => (host.querySelector('button.guest-file') as HTMLButtonElement).click())
    await settle()
    expect(opened).toHaveLength(0)
    expect(document.querySelector('.file-viewer[role="dialog"]')).not.toBeNull()
    saves.length = 0
    const save = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Download') as HTMLButtonElement
    await act(async () => save.click())
    expect(saves[0]?.[1]).toMatchObject({ name: 'setup.exe' })
    unmount()
    document.querySelectorAll('.file-viewer').forEach((n) => n.closest('[data-over-window]')?.remove() ?? n.remove())
    globalThis.fetch = realFetch
    page = { messages: [], more: false }
  })

  it('sends a card follow-up as a message', async () => {
    sends.length = 0
    page = { messages: [{ id: 1, role: 'assistant', text: '', at: 1, author: null, truncated: false, files: [],
      cards: { markdown: 'Steps: 9,000', next: ['Show me more'] }, missingPictures: 0 }], more: false }
    const { host, unmount } = await mount(['files'])
    const chip = [...host.querySelectorAll('button.chip')].find((b) => b.textContent === 'Show me more') as HTMLButtonElement | undefined
    // A markdown-only board still offers its follow-ups.
    expect(chip).toBeTruthy()
    await act(async () => chip!.click())
    await settle()
    expect(sends[0]?.[3]).toBe('Show me more')
    unmount()
    page = { messages: [], more: false }
  })

  it('holds send while a file is still staging, then sends it', async () => {
    sends.length = 0
    let release: (() => void) | null = null
    stageAnswer = (name) => new Promise((resolve) => { release = () => resolve({ ok: true, value: { upload: '20261219-' + 'b'.repeat(32), name, size: 4, mime: 'image/png', kind: 'image' } }) })
    const { host, unmount } = await mount(['files'])
    const input = host.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'menu.png', { type: 'image/png' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await settle()
    const send = host.querySelector('button.guest-send') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    await act(async () => release!())
    await settle()
    expect((host.querySelector('button.guest-send') as HTMLButtonElement).disabled).toBe(false)
    await act(async () => (host.querySelector('button.guest-send') as HTMLButtonElement).click())
    await settle()
    expect(sends[0]?.[5]).toEqual(['20261219-' + 'b'.repeat(32)])
    unmount()
  })

  it('refuses an eleventh file', async () => {
    stageAnswer = async (name) => ({ ok: true, value: { upload: '20261219-' + 'c'.repeat(32), name, size: 4, mime: 'image/png', kind: 'image' } })
    stages.length = 0
    const { host, unmount } = await mount(['files'])
    const input = host.querySelector('input[type="file"]') as HTMLInputElement
    const files = Array.from({ length: 11 }, (_, i) => new File([new Uint8Array([i])], `p${i}.png`, { type: 'image/png' }))
    Object.defineProperty(input, 'files', { value: files, configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await settle()
    expect(stages).toHaveLength(0)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('10')
    unmount()
  })

  it('a refused send puts its files back first, and they count against the cap while it runs', async () => {
    sends.length = 0
    let n = 0
    stageAnswer = async (name) => ({ ok: true, value: { upload: '20261219-' + String(n++).padStart(32, '0'), name, size: 4, mime: 'image/png', kind: 'image' } })
    let refuse: (() => void) | null = null
    sendAnswer = () => new Promise((resolve) => { refuse = () => resolve({ ok: false, code: 'busy' }) })
    const { host, unmount } = await mount(['files'])
    const input = host.querySelector('input[type="file"]') as HTMLInputElement
    const pick = async (names: string[]) => {
      Object.defineProperty(input, 'files', { value: names.map((name) => new File([new Uint8Array([1])], name, { type: 'image/png' })), configurable: true })
      await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
      await settle()
    }
    await pick(['first.png', 'second.png'])
    await act(async () => (host.querySelector('button.guest-send') as HTMLButtonElement).click())
    await settle()
    expect(sends).toHaveLength(1)
    // Nine more while the two are out would make eleven once they come back.
    await pick(Array.from({ length: 9 }, (_, i) => `more${i}.png`))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('10')
    expect(host.querySelectorAll('.guest-staged-file')).toHaveLength(0)
    await pick(['meanwhile.png'])
    await act(async () => refuse!())
    await settle()
    const names = [...host.querySelectorAll('.guest-staged-file')].map((chip) => chip.textContent)
    expect(names).toHaveLength(3)
    expect(names[0]).toContain('first.png')
    expect(names[1]).toContain('second.png')
    expect(names[2]).toContain('meanwhile.png')
    unmount()
    sendAnswer = async () => ({ ok: true, value: { turn: 't1', chat: 'c_1' } })
  })

  it('shows a bot picture once fetched and the starter face before', async () => {
    const facesPath = '../src/renderer/src/components/guest/GuestBotFaces.tsx'
    const { GuestBotFaces } = await import(/* @vite-ignore */ facesPath) as { GuestBotFaces: never }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const bots = [{ id: 'furina', name: 'Furina', avatar: { file: 'f.' + '2'.repeat(32), revision: 'png:1:2' } }, { id: 'zhongli', name: 'Zhongli' }]
    await act(async () => root.render(createElement(GuestBotFaces, { bots, owner: 'i_eric' } as never)))
    await settle()
    expect(host.querySelector('img.guest-face')?.getAttribute('src')).toBe('conduit-file://gface/avatar.png')
    expect(host.querySelectorAll('span.guest-face')).toHaveLength(1)
    act(() => root.unmount())
  })
})
