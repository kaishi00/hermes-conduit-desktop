/**
 * Every owner this computer is a guest of: one GuestSession each, started when
 * the app is ready, paused while the computer sleeps. The IPC handlers in
 * index.ts call it; it never imports Electron, so the tests drive it whole.
 * The renderer gets owners, bots, chats, pages and turn snapshots, never keys.
 */
import type { GuestOutcome, GuestOwner, GuestRevokedNotice, GuestTurnEvent, GuestTurnRow, GuestInvitePreview } from '../shared/guestTypes'
import { isJoined, type GuestAccess, type GuestAccessStore } from './guestAccess'
import { inviteExpired, parseGuestInvite, type GuestBot } from './guestInvite'
import { finishJoin, GuestJoinError, joinAsGuest, realClock, type JoinClock } from './guestJoin'
import type { GuestMailboxing } from './guestMailbox'
import { GuestRequestError, GuestSession, type GuestChatRow, type GuestPage } from './guestSession'

export interface GuestServiceOptions {
  store: GuestAccessStore
  mailboxFor: (url: string) => GuestMailboxing
  deviceName: () => string
  onTurn: (event: GuestTurnEvent) => void
  onRevoked: (notice: GuestRevokedNotice) => void
  /** The owners changed: joined, left or revoked. */
  onOwners: () => void
  clock?: JoinClock
  requestWait?: number
}

const ownerOf = (access: GuestAccess): GuestOwner => ({
  inbox: access.ownerInbox, ownerName: access.ownerName, guestName: access.guestName, guestId: access.guestId, bots: access.bots,
  joined: isJoined(access),
})

/** A thrown refusal as the renderer reads it: its code, never a stack. */
export function codeOf(error: unknown): string {
  if (error instanceof GuestRequestError || error instanceof GuestJoinError) return error.code
  return 'unavailable'
}

export class GuestService {
  private readonly sessions = new Map<string, GuestSession>()
  private readonly joining = new Set<string>()
  /** Revoked notices no window has taken yet (a revoke read while every window was closed). */
  private notices: GuestRevokedNotice[] = []
  private readonly clock: JoinClock

  constructor(private readonly options: GuestServiceOptions) {
    this.clock = options.clock ?? realClock
  }

  /** At launch: a session per joined owner, and a join cut short by a quit finished. */
  start(): void {
    for (const access of this.options.store.list()) {
      if (isJoined(access)) this.startSession(access)
      else if (access.pendingJoin) void this.finish(access).catch(() => undefined)
    }
  }

  stopAll(): void {
    for (const session of this.sessions.values()) session.stop()
    this.sessions.clear()
  }

  pause(): void {
    for (const session of this.sessions.values()) session.pause()
  }

  resume(): void {
    for (const session of this.sessions.values()) session.resume()
  }

  get available(): boolean {
    return this.options.store.available
  }

  /** Every owner, a join still finishing too (its row shows "Finishing your join…"). */
  owners(): GuestOwner[] {
    return this.options.store.list().map(ownerOf)
  }

  /** What the join card shows for pasted or opened text: null when it holds no invite. */
  readInvite(text: string): GuestInvitePreview | null {
    const invite = parseGuestInvite(text)
    if (!invite) return null
    const existing = this.options.store.access(invite.inbox)
    return {
      ownerName: invite.owner, bots: invite.bots, expired: inviteExpired(invite, this.clock.now()),
      alreadyJoined: !!existing && isJoined(existing),
    }
  }

  async join(text: string): Promise<GuestOwner> {
    const invite = parseGuestInvite(text)
    if (!invite) throw new GuestJoinError('unknown')
    if (this.joining.has(invite.inbox)) throw new GuestJoinError('unavailable')
    this.joining.add(invite.inbox)
    try {
      const access = await joinAsGuest(invite, this.options.deviceName(), this.options.store, this.options.mailboxFor(invite.mailbox), this.clock)
      this.startSession(access)
      this.options.onOwners()
      return ownerOf(access)
    } finally {
      this.joining.delete(invite.inbox)
    }
  }

  private async finish(saved: GuestAccess): Promise<void> {
    if (this.joining.has(saved.ownerInbox)) return
    this.joining.add(saved.ownerInbox)
    try {
      const access = await finishJoin(saved, this.options.store, this.options.mailboxFor(saved.mailbox), this.clock)
      if (isJoined(access)) {
        this.startSession(access)
        this.options.onOwners()
      }
    } finally {
      this.joining.delete(saved.ownerInbox)
    }
  }

  private startSession(access: GuestAccess): void {
    this.sessions.get(access.ownerInbox)?.stop()
    const session = new GuestSession(access, this.options.store, this.options.mailboxFor(access.mailbox), {
      now: () => this.clock.now(),
      requestWait: this.options.requestWait,
      onTurn: (owner, snapshot, meta) => this.options.onTurn({ owner, ...meta, snapshot }),
      onRevoked: (revoked) => this.revoked(revoked),
    })
    this.sessions.set(access.ownerInbox, session)
    session.start()
  }

  private revoked(access: GuestAccess): void {
    this.sessions.get(access.ownerInbox)?.stop()
    this.sessions.delete(access.ownerInbox)
    const notice = { owner: access.ownerInbox, ownerName: access.ownerName, bots: access.bots.map((b) => b.name) }
    this.notices.push(notice)
    this.options.onRevoked(notice)
    this.options.onOwners()
  }

  /** The revoked notices waiting for a window; taken once. */
  takeRevoked(): GuestRevokedNotice[] {
    const taken = this.notices
    this.notices = []
    return taken
  }

  private session(owner: string): GuestSession {
    const session = this.sessions.get(owner)
    if (!session || session.revoked) throw new GuestRequestError('revoked')
    return session
  }

  /** Every turn this computer is still placing for an owner, for a window that opens late. */
  turns(owner: string): GuestTurnRow[] {
    return this.sessions.get(owner)?.turnRows() ?? []
  }

  /** The owner's current bots, kept; every window's list is read again when they changed. */
  async bots(owner: string): Promise<GuestBot[]> {
    const session = this.session(owner)
    if (await session.refreshBots()) this.options.onOwners()
    return session.access.bots
  }

  chats(owner: string, bot: string): Promise<GuestChatRow[]> {
    return this.session(owner).chats(bot)
  }

  page(owner: string, chat: string, before?: number): Promise<GuestPage> {
    return this.session(owner).page(chat, before)
  }

  send(owner: string, chat: string, bot: string | null, text: string, retryOf: string | null = null) {
    return this.session(owner).send(chat, bot, text, retryOf)
  }

  stopTurn(owner: string, turn: string) {
    return this.session(owner).stopTurn(turn)
  }

  answer(owner: string, turn: string, prompt: string, choice: string) {
    return this.session(owner).answer(turn, prompt, choice)
  }

  sync(owner: string, turn: string, after: number): void {
    this.session(owner).sync(turn, after)
  }

  async leave(owner: string): Promise<void> {
    const session = this.sessions.get(owner)
    try {
      if (session) {
        this.sessions.delete(owner)
        await session.leave()
      } else if (!this.options.store.remove(owner)) throw new GuestRequestError('storage_unavailable')
    } finally {
      this.options.onOwners()
    }
  }
}

/** Runs a call and gives the renderer its outcome: the value, or the refusal's code. */
export async function outcome<T>(run: () => T | Promise<T>): Promise<GuestOutcome<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    return { ok: false, code: codeOf(error) }
  }
}
