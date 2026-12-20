/**
 * An invite an owner's Share with a guest made: `https://hermesconduit.app/join#`
 * (or the older `conduit://guest#`) and base64url JSON (hermes-conduit-notifier guest_handlers.invite_link), good
 * for one join within 24 hours. Kept in the main process: the renderer only
 * sees who is sharing which bots (GuestInviteCard).
 */
import { fromB64u, inboxId } from './pairCrypto'
import { isToken } from './guestMailbox'

import type { GuestAvatar } from '../shared/guestFiles'

export const INVITE_PREFIX = 'conduit://guest#'
/** The link the plugin makes: tappable anywhere, and the invite after `#` never reaches the site. */
export const WEB_INVITE_PREFIX = 'https://hermesconduit.app/join#'
const escape = (prefix: string) => prefix.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const INVITE_PATTERN = new RegExp(`(?:${[WEB_INVITE_PREFIX, INVITE_PREFIX].map(escape).join('|')})([A-Za-z0-9_-]*)`, 'i')
const MAX_LENGTH = 4096

export interface GuestBot {
  id: string
  name: string
  /** The bot's picture, by offer (stage 3 owners). */
  avatar?: GuestAvatar
}

export interface GuestInvite {
  /** The owner's name, or null when the invite has none (the renderer says "Your host"). */
  owner: string | null
  mailbox: string
  inbox: string
  sign: string
  seal: string
  invite: string
  token: string
  secret: string
  exp: number
  bots: GuestBot[]
}

/** The invite inside pasted or opened text, if there is one. */
export function parseGuestInvite(text: string): GuestInvite | null {
  const payload = INVITE_PATTERN.exec(text)?.[1] ?? ''
  if (!payload || payload.length > MAX_LENGTH) return null
  let json: Record<string, unknown>
  try {
    json = JSON.parse(fromB64u(payload).toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
  if (!json || typeof json !== 'object' || json.v !== 1) return null
  const { owner, mailbox, inbox, sign, seal, invite, token, secret, exp, bots } = json
  if (typeof owner !== 'string' || typeof mailbox !== 'string' || typeof inbox !== 'string' || typeof sign !== 'string' ||
      typeof seal !== 'string' || typeof invite !== 'string' || typeof token !== 'string' || typeof secret !== 'string' ||
      typeof exp !== 'number' || !Number.isInteger(exp) || !Array.isArray(bots)) return null
  let url: URL
  try {
    url = new URL(mailbox)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !url.hostname) return null
  if (!/^[A-Za-z0-9_-]{43}$/.test(inbox)) return null
  const signRaw = /^[A-Za-z0-9_-]+$/.test(sign) ? fromB64u(sign) : Buffer.alloc(0)
  const sealRaw = /^[A-Za-z0-9_-]+$/.test(seal) ? fromB64u(seal) : Buffer.alloc(0)
  if (signRaw.length !== 32 || inboxId(signRaw) !== inbox || sealRaw.length !== 32) return null
  if (!/^[A-Za-z0-9_-]{1,45}$/.test(invite) || !isToken(token) || !/^[A-Za-z0-9_-]{16,128}$/.test(secret)) return null
  const list = bots.flatMap((row: unknown) => {
    const r = row as { id?: unknown; name?: unknown }
    return r && typeof r.id === 'string' && typeof r.name === 'string' ? [{ id: r.id, name: r.name }] : []
  })
  const ownerName = owner.trim()
  return { owner: ownerName || null, mailbox, inbox, sign, seal, invite, token, secret, exp, bots: list }
}

export const inviteExpired = (invite: Pick<GuestInvite, 'exp'>, nowSeconds = Date.now() / 1000) => invite.exp <= nowSeconds
