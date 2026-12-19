/**
 * What this computer keeps for each owner who shares bots with it, in the
 * app's data folder, encrypted with the system keychain through Electron's
 * safeStorage (one file, one record per owner inbox). Where safeStorage
 * isn't available nothing is kept and guest access is refused
 * (GuestJoinError no_safe_storage): the keys are never written in the clear.
 * Conduit on iPhone keeps the same record in its Keychain (GuestAccessStore.swift).
 */
import type { GuestKeys } from './roomEnvelope'
import type { GuestBot } from './guestInvite'

/** A turn this computer sent that hasn't closed yet, kept so a relaunch asks after it (sync) instead of sending it again. */
export interface GuestOpenTurn {
  turn: string
  chat: string
  bot: string
  text: string
  lastContiguous: number
  sentAt: number
  retryOf: string | null
}

export interface PendingJoin {
  req: string
  envelopeId: string
  invite: string
  secret: string
  inviteToken: string
  deviceName: string
  exp: number
}

export interface GuestAccess {
  /** The owner's guest inbox: one record per owner. */
  ownerInbox: string
  ownerName: string | null
  mailbox: string
  ownerSign: string
  ownerSeal: string
  keys: GuestKeys
  deviceId: string
  laneToken: string
  /** The join this record was made for, until its welcome arrives. */
  pendingJoin: PendingJoin | null
  /** The token the owner gave this computer to send with (from the welcome). */
  sendToken: string | null
  guestId: string | null
  guestName: string | null
  bots: GuestBot[]
  /** The inbox seq read through. */
  cursor: number
  openTurns: GuestOpenTurn[]
}

export const isJoined = (a: GuestAccess) => a.sendToken !== null && a.guestId !== null

/** Where the encrypted text lives: the app's file in production, memory in tests. */
export interface GuestVault {
  available(): boolean
  read(): string | null
  write(text: string): boolean
  clear(): void
}

export class GuestAccessStore {
  private records: GuestAccess[]

  constructor(private readonly vault: GuestVault) {
    this.records = []
    if (!vault.available()) return
    try {
      const parsed = JSON.parse(vault.read() ?? '[]') as unknown
      if (Array.isArray(parsed)) this.records = parsed.filter((r): r is GuestAccess => !!r && typeof (r as GuestAccess).ownerInbox === 'string')
    } catch {
      this.records = []
    }
  }

  get available(): boolean {
    return this.vault.available()
  }

  list(): GuestAccess[] {
    return this.records.map((r) => structuredClone(r))
  }

  joined(): GuestAccess[] {
    return this.list().filter(isJoined)
  }

  access(ownerInbox: string): GuestAccess | null {
    const found = this.records.find((r) => r.ownerInbox === ownerInbox)
    return found ? structuredClone(found) : null
  }

  save(access: GuestAccess): boolean {
    const next = this.records.filter((r) => r.ownerInbox !== access.ownerInbox)
    const index = this.records.findIndex((r) => r.ownerInbox === access.ownerInbox)
    next.splice(index < 0 ? next.length : index, 0, structuredClone(access))
    return this.persist(next)
  }

  remove(ownerInbox: string): void {
    this.persist(this.records.filter((r) => r.ownerInbox !== ownerInbox))
  }

  private persist(next: GuestAccess[]): boolean {
    if (!next.length) {
      this.vault.clear()
      this.records = []
      return true
    }
    if (!this.vault.available() || !this.vault.write(JSON.stringify(next))) return false
    this.records = next
    return true
  }
}

/** A vault in memory, for tests. */
export function memoryVault(available = true): GuestVault & { text: string | null } {
  return {
    text: null,
    available: () => available,
    read() { return this.text },
    write(text) { this.text = text; return true },
    clear() { this.text = null },
  }
}
