/** What the renderer and the main process pass about guest access (guestService.ts). Never keys or tokens. */
import type { GuestTurnSnapshot } from './guestTranscript'

export interface GuestBotRow { id: string; name: string }

/** An owner this computer is a guest of. `ownerName` null: the invite had none ("Your host"). `joined` false: its join is still finishing. */
export interface GuestOwner { inbox: string; ownerName: string | null; guestName: string | null; guestId: string | null; bots: GuestBotRow[]; joined: boolean }

export interface GuestInvitePreview { ownerName: string | null; bots: GuestBotRow[]; expired: boolean; alreadyJoined: boolean }

export type GuestStartedByRow = { kind: 'owner' } | { kind: 'guest'; id: string; name: string }
export interface GuestChatEntry { id: string; title: string; updatedAt: number; startedBy: GuestStartedByRow; mine: boolean }
export type GuestAuthorRow = { kind: 'owner' } | { kind: 'guest'; id: string | null; name: string }
export interface GuestMessageRow { id: number; role: string; text: string; at: number; author: GuestAuthorRow | null; truncated: boolean }
export interface GuestPageRows { messages: GuestMessageRow[]; more: boolean }

/** A turn's reply changed. `chat` null until the owner's accept names it. */
/**
 * One of this computer's turns, as every window draws it: the words sent, the chat it runs in
 * (`new` until the owner's accept names a new chat), and its reply so far. `gone`: the send was
 * refused, so no window shows it.
 */
export interface GuestTurnMeta { chat: string; bot: string; text: string; sentAt: number; retryOf: string | null; gone: boolean }
export interface GuestTurnRow extends GuestTurnMeta { snapshot: GuestTurnSnapshot }
export interface GuestTurnEvent extends GuestTurnRow { owner: string }
export interface GuestRevokedNotice { owner: string; ownerName: string | null; bots: string[] }

/** A guest call's answer: the value, or a refusal's code (guestSession's and guestJoin's codes). */
export type GuestOutcome<T> = { ok: true; value: T } | { ok: false; code: string }

export interface GuestApi {
  available(): Promise<boolean>
  owners(): Promise<GuestOwner[]>
  readInvite(text: string): Promise<GuestInvitePreview | null>
  join(text: string): Promise<GuestOutcome<GuestOwner>>
  turns(owner: string): Promise<GuestTurnRow[]>
  bots(owner: string): Promise<GuestOutcome<GuestBotRow[]>>
  chats(owner: string, bot: string): Promise<GuestOutcome<GuestChatEntry[]>>
  page(owner: string, chat: string, before?: number): Promise<GuestOutcome<GuestPageRows>>
  send(owner: string, chat: string, bot: string | null, text: string, retryOf?: string | null): Promise<GuestOutcome<{ turn: string; chat: string }>>
  stop(owner: string, turn: string): Promise<GuestOutcome<void>>
  answer(owner: string, turn: string, prompt: string, choice: string): Promise<GuestOutcome<void>>
  sync(owner: string, turn: string, after: number): Promise<GuestOutcome<void>>
  leave(owner: string): Promise<GuestOutcome<void>>
  /** A `conduit://guest#…` link the OS opened that no window has taken yet. */
  takeInvite(): Promise<string | null>
  takeRevoked(): Promise<GuestRevokedNotice[]>
  onTurn(listener: (event: GuestTurnEvent) => void): () => void
  onRevoked(listener: (notice: GuestRevokedNotice) => void): () => void
  onOwners(listener: () => void): () => void
  onInvite(listener: (text: string) => void): () => void
}
