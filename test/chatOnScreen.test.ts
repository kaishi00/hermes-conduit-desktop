import { describe, expect, it } from 'vitest'
import { ChatOnScreenHolder, HOLD_S, RENEW_MS, body, claimOf, deviceFor, type HolderDeps } from '../src/renderer/src/state/chatOnScreen'

function harness(overrides: Partial<HolderDeps> = {}) {
  const sent: { profile?: string; body: Record<string, unknown> }[] = []
  let clock = 1_000_000
  let tick: (() => void) | null = null
  let settle: (() => void) | null = null
  let engaged = true
  const holder = new ChatOnScreenHolder({
    device: 'mac',
    send: async (profile, b) => {
      sent.push({ profile, body: b })
    },
    takes: async () => true,
    engaged: () => engaged,
    now: () => clock,
    after: (_ms, run) => {
      settle = run
      return () => {
        settle = null
      }
    },
    every: (_ms, t) => {
      tick = t
      return () => {
        tick = null
      }
    },
    ...overrides
  })
  return {
    holder,
    sent,
    advance(ms: number) {
      clock += ms
      tick?.()
    },
    renewing: () => tick !== null,
    settle: () => settle?.(),
    setEngaged(value: boolean) {
      engaged = value
    }
  }
}

const chat = claimOf(undefined, ['rt-1', 'stored-1', null])!
const other = claimOf(undefined, ['rt-2'])!
const botChat = claimOf('atlas', ['rt-atlas'])!

describe('chat on screen', () => {
  it('names the device kind the plugin keeps one hold for', () => {
    expect(deviceFor('darwin')).toBe('mac')
    expect(deviceFor('win32')).toBe('windows')
    expect(deviceFor('linux')).toBe('linux')
    expect(deviceFor('aix')).toBeNull()
  })

  it("claims a chat by its own ids under its profile, the default profile by none", () => {
    expect(chat).toEqual({ profile: undefined, sessionIds: ['rt-1', 'stored-1'] })
    expect(claimOf('default', ['a'])?.profile).toBeUndefined()
    expect(botChat.profile).toBe('atlas')
    expect(claimOf('atlas', [null, '', undefined])).toBeNull()
  })

  it('holds the chat or releases the device', () => {
    expect(body('windows', chat, HOLD_S)).toEqual({ device: 'windows', session_ids: ['rt-1', 'stored-1'], hold_s: 90 })
    expect(body('windows', chat, 0)).toEqual({ device: 'windows', hold_s: 0 })
  })

  it('sends nothing for an idle chat left open', async () => {
    const h = harness()
    h.holder.update(chat, false)
    await h.holder.settled()
    expect(h.sent).toEqual([])
  })

  it('holds a running turn, renews it, and lets the last hold run out after the reply', async () => {
    const h = harness()
    h.holder.update(chat, true)
    h.advance(RENEW_MS)
    await h.holder.settled()
    expect(h.sent.map(s => s.body.hold_s)).toEqual([90, 90])
    h.holder.update(chat, false)
    await h.holder.settled()
    expect(h.renewing()).toBe(false)
    expect(h.sent).toHaveLength(2)
    // Leaving the chat while that hold still runs lets it go.
    h.holder.update(null, false)
    await h.holder.settled()
    expect(h.sent.at(-1)?.body).toEqual({ device: 'mac', hold_s: 0 })
  })

  it('sends the hold once more just after it starts, past a release another window sent as focus left it', async () => {
    const h = harness()
    h.holder.update(chat, true)
    h.settle()
    await h.holder.settled()
    expect(h.sent.map(s => s.body.hold_s)).toEqual([90, 90])
  })

  it('lets a long turn left unattended push', async () => {
    const h = harness()
    h.holder.update(chat, true)
    h.setEngaged(false)
    h.advance(RENEW_MS)
    h.advance(RENEW_MS)
    await h.holder.settled()
    expect(h.sent.map(s => s.body.hold_s)).toEqual([90, 0])
  })

  it('replaces the hold for another chat with its turn running, and releases one under another profile', async () => {
    const h = harness()
    h.holder.update(chat, true)
    h.holder.update(other, true)
    await h.holder.settled()
    expect(h.sent.map(s => s.body.session_ids ?? 'release')).toEqual([['rt-1', 'stored-1'], ['rt-2']])
    h.holder.update(botChat, true)
    await h.holder.settled()
    expect(h.sent.slice(2)).toEqual([
      { profile: undefined, body: { device: 'mac', hold_s: 0 } },
      { profile: 'atlas', body: { device: 'mac', session_ids: ['rt-atlas'], hold_s: 90 } }
    ])
  })

  it('releases on leaving the window, and sends nothing a hold already ran out of', async () => {
    const h = harness()
    h.holder.update(chat, true)
    h.holder.update(null, true)
    await h.holder.settled()
    expect(h.sent.map(s => s.body.hold_s)).toEqual([90, 0])
    h.holder.update(chat, true)
    h.holder.update(chat, false)
    h.advance(HOLD_S * 1000 + 1)
    h.holder.dispose()
    await h.holder.settled()
    expect(h.sent.map(s => s.body.hold_s)).toEqual([90, 0, 90])
  })

  it("never reports to a plugin that doesn't take it", async () => {
    const h = harness({ takes: async () => false })
    h.holder.update(chat, true)
    h.holder.update(null, true)
    await h.holder.settled()
    expect(h.sent).toEqual([])
  })
})
