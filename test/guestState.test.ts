// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

let owners: unknown[] | null = []
;(window as unknown as { conduit: unknown }).conduit = {
  guest: {
    onTurn: () => () => undefined,
    onOwners: () => () => undefined,
    owners: async () => owners,
    turns: async () => [],
  },
}

describe('guest state', () => {
  it("an owner who's gone takes its turns, so joining again starts clean", async () => {
    const { guestState } = await import('../src/renderer/src/state/guestApp')
    const owner = { inbox: 'i_eric', ownerName: 'Eric', guestName: 'Mei', guestId: 'g', bots: [], joined: true }
    owners = [owner]
    await guestState.refresh()
    guestState.take({ owner: 'i_eric', chat: 'c_1', bot: 'furina', text: 'Hi', sentAt: 1, retryOf: null, gone: false,
      snapshot: { turn: 't1', text: '', tools: [], prompts: [], openPrompt: null, lastContiguous: -1, state: { kind: 'arriving' }, files: [], cards: null } })
    expect(guestState.turnsOf('i_eric').size).toBe(1)
    owners = []
    await guestState.refresh()
    expect(guestState.turnsOf('i_eric').size).toBe(0)
  })

  it('a read that answers no list (the website demo) keeps what was known', async () => {
    const { guestState } = await import('../src/renderer/src/state/guestApp')
    owners = []
    await guestState.refresh()
    owners = null
    await expect(guestState.refresh()).resolves.toBeUndefined()
    expect(guestState.owners).toEqual([])
  })
})
