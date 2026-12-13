// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => {
  class GatewayError extends Error {
    constructor(message: string, readonly code?: number) {
      super(message)
    }
  }
  return { gateway: { http: (...args: unknown[]) => http(...args) }, GatewayError }
})

import { callWantsSideChat, CONTINUE_WINDOW_MS, continuingSideChat, homeLines, isLongChat, rememberedSideChat, rememberSideChat, RESUME_SIDE_CHAT_CAPABILITY, sideChatContextBlock, sideChatWords, SIDE_CHAT_CAPABILITY } from '../src/renderer/src/state/callSideChat'
import { saveBody } from '../src/renderer/src/state/voiceSave'

const ring = (used: number, max: number) => ({ used, max, percent: Math.round((used / max) * 100) })
const pathOf = (args: unknown[]) => String(args[1] ?? '')
const answer = (status: unknown, usage: unknown) =>
  http.mockImplementation((...args: unknown[]) =>
    pathOf(args).includes('usage') ? (usage instanceof Error ? Promise.reject(usage) : Promise.resolve(usage)) : Promise.resolve(status)
  )

describe('isLongChat', () => {
  it('is long once compressed, or past a quarter of its window', () => {
    expect(isLongChat(null, 1)).toBe(true)
    expect(isLongChat(ring(25_000, 100_000), null)).toBe(true)
    expect(isLongChat(ring(24_999, 100_000), 0)).toBe(false)
    expect(isLongChat(null, null)).toBe(false)
    expect(isLongChat(ring(0, 0), null)).toBe(false)
  })
})

describe('callWantsSideChat', () => {
  beforeEach(() => http.mockReset())

  it('never for a new chat, or a host that cannot recap the call', async () => {
    answer({ capabilities: [] }, { compressions: 3 })
    expect(await callWantsSideChat(undefined, null, ring(90, 100))).toBe(false)
    expect(await callWantsSideChat(undefined, 's1', ring(90, 100))).toBe(false)
  })

  it('reads the context ring first, then the chat’s compressions', async () => {
    answer({ capabilities: [SIDE_CHAT_CAPABILITY] }, { compressions: 0 })
    expect(await callWantsSideChat('work', 's1', ring(30, 100))).toBe(true)
    expect(http.mock.calls.some(call => String(call[1]).includes('usage'))).toBe(false)
    // The call's profile's plugin decides, not the dashboard's.
    expect(http.mock.calls.every(call => String(call[1]).includes('work'))).toBe(true)
    expect(await callWantsSideChat('work', 's1', ring(10, 100))).toBe(false)
    answer({ capabilities: [SIDE_CHAT_CAPABILITY] }, { compressions: 2 })
    expect(await callWantsSideChat('work', 's1', ring(10, 100))).toBe(true)
  })

  it('asks a resumed call for the capability that recaps its new turns to its home', async () => {
    answer({ capabilities: [SIDE_CHAT_CAPABILITY] }, { compressions: 2 })
    expect(await callWantsSideChat(undefined, 's1', ring(10, 100), 20, true)).toBe(false)
    answer({ capabilities: [RESUME_SIDE_CHAT_CAPABILITY] }, { compressions: 2 })
    expect(await callWantsSideChat(undefined, 's1', ring(10, 100), 20, true)).toBe(true)
    // A new call keeps asking for the older capability on its own.
    answer({ capabilities: [SIDE_CHAT_CAPABILITY] }, { compressions: 2 })
    expect(await callWantsSideChat(undefined, 's1', ring(10, 100), 20)).toBe(true)
  })

  it('stays in the chat when the usage read fails or is slow', async () => {
    answer({ capabilities: [SIDE_CHAT_CAPABILITY] }, new Error('down'))
    expect(await callWantsSideChat(undefined, 's1', null)).toBe(false)
    http.mockImplementation((...args: unknown[]) =>
      pathOf(args).includes('usage') ? new Promise(() => undefined) : Promise.resolve({ capabilities: [SIDE_CHAT_CAPABILITY] })
    )
    expect(await callWantsSideChat(undefined, 's1', null, 20)).toBe(false)
  })
})

describe('the side chat’s first request', () => {
  it('carries the home’s latest turns after the request, for context only', () => {
    const lines = homeLines([
      { role: 'user', text: 'plan  the\ntrip' },
      { role: 'assistant', text: '' },
      { role: 'assistant', text: 'Sure.' }
    ])
    expect(lines).toBe('User: plan the trip\nAssistant: Sure.')
    const block = sideChatContextBlock(lines, 'Trips')
    expect(block.startsWith('\n\n[This call started in the chat "Trips", which is long')).toBe(true)
    expect(block.endsWith(lines)).toBe(true)
    expect(sideChatContextBlock('', 'Trips')).toBe('')
    expect(sideChatWords('book it')).toBe('(voice) book it')
  })

  it('keeps the newest turns within the budget', () => {
    const turns = Array.from({ length: 40 }, (_, i) => ({ role: 'user' as const, text: `${i} ${'x'.repeat(1500)}` }))
    const lines = homeLines(turns).split('\n')
    expect(lines.length).toBeLessThanOrEqual(24)
    expect(lines.at(-1)?.startsWith('User: 39 ')).toBe(true)
    expect(lines.join('\n').length).toBeLessThanOrEqual(6000)
  })
})

describe("a scheduled run's call's first request", () => {
  it('says the run placed it and takes no messages (hermes-conduit issue 4376)', () => {
    const block = sideChatContextBlock('User: Watch the deploy', 'Deploy watch', true)
    expect(block).toContain('placed by the scheduled job run "Deploy watch", whose chat takes no messages')
    expect(block).toContain('User: Watch the deploy')
    expect(sideChatContextBlock('User: x', '', true)).toContain("placed by a scheduled job's run")
  })
})

describe('saving a side chat call', () => {
  it('names the side chat with the home, so the host recaps the call there', () => {
    const turns = [{ role: 'user' as const, text: 'hi', at: 1 }]
    expect(saveBody('c', 'gpt-live', turns, 'home', 0, null, 'side')?.side_chat_id).toBe('side')
    expect(saveBody('c', 'gpt-live', turns, null, 0, null, 'side')?.side_chat_id).toBeUndefined()
    expect(saveBody('c', 'gpt-live', turns, 'home')?.side_chat_id).toBeUndefined()
  })
})

describe('the last call\'s side chat (Eric, 2026-12-13)', () => {
  beforeEach(() => {
    localStorage.clear()
    http.mockReset()
  })

  it('is the home\'s on its profile within the hour of its call\'s end', () => {
    const now = 1_000_000_000
    rememberSideChat('default', 'home', 'side-1', now - 60_000)
    expect(rememberedSideChat('default', 'home', now)).toBe('side-1')
    expect(rememberedSideChat('work', 'home', now)).toBeNull()
    expect(rememberedSideChat('default', 'other', now)).toBeNull()
    expect(rememberedSideChat('default', 'home', now - 60_000 + CONTINUE_WINDOW_MS + 1)).toBeNull()
    // A newer call's side chat replaces it.
    rememberSideChat('default', 'home', 'side-2', now)
    expect(rememberedSideChat('default', 'home', now)).toBe('side-2')
  })

  it('goes on unless it compressed, and an unread usage doesn\'t count', async () => {
    rememberSideChat('default', 'home', 'side-1')
    http.mockResolvedValueOnce({ compressions: 0 })
    expect(await continuingSideChat('default', 'home', 50)).toBe('side-1')
    http.mockResolvedValueOnce({ compressions: 2 })
    expect(await continuingSideChat('default', 'home', 50)).toBeNull()
    http.mockRejectedValueOnce(new Error('down'))
    expect(await continuingSideChat('default', 'home', 50)).toBe('side-1')
    expect(await continuingSideChat('default', 'nowhere', 50)).toBeNull()
    // Hermes has no row for it: gone, so a new one.
    const { GatewayError } = await import('../src/renderer/src/gateway')
    http.mockRejectedValueOnce(new GatewayError('not found', 404))
    expect(await continuingSideChat('default', 'home', 50)).toBeNull()
  })
})
