import { describe, expect, it } from 'vitest'
import { GuestAccessStore, memoryVault } from '../src/main/guestAccess'
import type { GuestInvite } from '../src/main/guestInvite'
import { GuestService, outcome } from '../src/main/guestService'
import type { GuestRevokedNotice, GuestTurnEvent } from '../src/shared/guestTypes'
import { b64u, FakeOwnerMailbox, OWNER, START, TestClock, testInvite, welcomeFor } from './guestFakes'

const until = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

const inviteText = (invite: GuestInvite = testInvite()) => {
  const { owner, ...rest } = invite
  return `Join me on Conduit: conduit://guest#${b64u(Buffer.from(JSON.stringify({ v: 1, owner: owner ?? '', ...rest })))} see you`
}

function fixture(vault = memoryVault()) {
  const clock = new TestClock()
  const store = new GuestAccessStore(vault)
  const mailbox = new FakeOwnerMailbox(clock)
  mailbox.respond = welcomeFor
  const turns: GuestTurnEvent[] = []
  const notices: GuestRevokedNotice[] = []
  let ownersChanged = 0
  const service = new GuestService({
    store, mailboxFor: () => mailbox, deviceName: () => 'Mei’s Mac', clock, requestWait: 0.05,
    onTurn: (e) => turns.push(e), onRevoked: (n) => notices.push(n), onOwners: () => { ownersChanged += 1 },
  })
  return { clock, store, mailbox, service, turns, notices, owners: () => ownersChanged }
}

describe('guest service', () => {
  it('joins from pasted text and lists the owner', async () => {
    const { service, mailbox, owners } = fixture()
    const owner = await service.join(inviteText())
    try {
      expect(owner).toMatchObject({ inbox: OWNER.inbox, ownerName: 'Eric' })
      expect(service.owners().map((o) => o.bots.map((b) => b.name))).toEqual([['Furina', 'Zhongli']])
      expect(owners()).toBe(1)
      expect(mailbox.sent[0].opened!.body.device).toEqual({ name: 'Mei’s Mac' })
    } finally { service.stopAll() }
  })

  it('reads an invite for the join card', async () => {
    const { service, clock } = fixture()
    expect(service.readInvite('no invite here')).toBeNull()
    expect(service.readInvite(inviteText())).toEqual({ ownerName: 'Eric', bots: [{ id: 'furina', name: 'Furina' }], expired: false, alreadyJoined: false })
    clock.advance(86_400)
    expect(service.readInvite(inviteText())!.expired).toBe(true)
    clock.seconds = START
    await service.join(inviteText())
    try {
      expect(service.readInvite(inviteText())!.alreadyJoined).toBe(true)
    } finally { service.stopAll() }
  })

  it('no safe storage refuses join with its code', async () => {
    const { service } = fixture(memoryVault(false))
    expect(service.available).toBe(false)
    expect(await outcome(() => service.join(inviteText()))).toEqual({ ok: false, code: 'no_safe_storage' })
  })

  it('a call for an owner that is gone answers revoked', async () => {
    const { service } = fixture()
    expect(await outcome(() => service.bots(OWNER.inbox))).toEqual({ ok: false, code: 'revoked' })
  })

  it('revoked tells every window once and keeps the notice for a late one', async () => {
    const { service, mailbox, notices } = fixture()
    await service.join(inviteText())
    mailbox.deliver('guest.revoked', {}, 'any')
    await until(() => notices.length > 0)
    expect(notices).toEqual([{ owner: OWNER.inbox, ownerName: 'Eric', bots: ['Furina', 'Zhongli'] }])
    expect(service.owners()).toEqual([])
    expect(service.takeRevoked()).toHaveLength(1)
    expect(service.takeRevoked()).toEqual([])
  })

  it('turns reach the renderer with their chat', async () => {
    const { service, mailbox, turns } = fixture()
    await service.join(inviteText())
    mailbox.respond = (o) => o.kind === 'guest.send'
      ? [['guest.reply', { req: o.body.req, ok: true, data: { turn: o.body.turn, chat: 'c_new' } }], ['guest.done', { turn: o.body.turn, n: 0, part: 0, parts: 1, text: 'Hello', usage: {} }]]
      : []
    try {
      const sent = await service.send(OWNER.inbox, 'new', 'furina', 'Hi')
      expect(sent.chat).toBe('c_new')
      await until(() => turns.some((t) => t.snapshot.text === 'Hello'))
      expect(turns.at(-1)).toMatchObject({ owner: OWNER.inbox, chat: 'c_new' })
      expect(service.turns(OWNER.inbox).map((t) => t.chat)).toEqual(['c_new'])
    } finally { service.stopAll() }
  })

  it('leave forgets the owner', async () => {
    const { service, store, clock, mailbox } = fixture()
    await service.join(inviteText())
    mailbox.advancesOnEmptyPoll = true
    void clock
    await service.leave(OWNER.inbox)
    expect(store.list()).toEqual([])
    expect(service.owners()).toEqual([])
  })

  it('a relaunch finishes a join a quit cut short', async () => {
    const first = fixture()
    first.mailbox.respond = () => []
    first.mailbox.advancesOnEmptyPoll = true
    expect(await outcome(() => first.service.join(inviteText()))).toEqual({ ok: false, code: 'timed_out' })
    expect(first.store.list()[0].pendingJoin).not.toBeNull()
    first.mailbox.respond = welcomeFor
    first.service.start()
    try {
      expect(first.service.owners()[0].joined).toBe(false)
      await until(() => first.service.owners()[0]?.joined === true)
      expect(first.owners()).toBe(1)
    } finally { first.service.stopAll() }
  })
})
