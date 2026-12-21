/**
 * What the guest screens say, worked out apart from drawing them so the tests
 * read it: the join card, refusals, a reply's state, who started a chat, and
 * which screen the window opens on. Conduit on iPhone's twins are
 * GuestJoinModel, GuestChatModel and GuestRootRoute (the same words and rules).
 */
import { sizeText } from './kanban'
import { t } from '../../../shared/i18n'
import type { LostTool, GuestPrompt, GuestTurnSnapshot, GuestTurnState } from '../../../shared/guestTranscript'
import type { GuestBotRow, GuestChatEntry, GuestMessageRow, GuestOwner, GuestRevokedNotice, GuestTurnRow } from '../../../shared/guestTypes'

/** "Furina is taking a moment…" once a reply has said nothing for this long. */
export const MOMENT_AFTER_MS = 4000
/** Page rows use the owner's clock, turns this computer's: a copy this many seconds before a send still matches it. */
export const PAGE_CLOCK_GRACE_S = 5
/** A chat others post in is read again this often while it's open. */
export const SHARED_REFRESH_MS = 30_000

/** The owner's name, or "Your host" for an invite that had none. */
export const ownerLabel = (name: string | null | undefined) => name?.trim() || t('Your host')

/** What the window shows: the full app once there's a Hermes, the guest app with guest access only, else sign-in. */
export function guestRoute(hasHost: boolean, hasGuestAccess: boolean, wantsOwnLogin: boolean): 'full' | 'guest' | 'login' {
  if (hasHost) return 'full'
  if (hasGuestAccess && !wantsOwnLogin) return 'guest'
  return 'login'
}

/** "Eric is sharing Furina with you", or "… 2 bots …". */
export function sharingTitle(owner: string | null, bots: readonly GuestBotRow[]): string {
  const shared = bots.length === 1 ? bots[0]!.name : t('{count} bots', { count: bots.length })
  return t('{owner} is sharing {bots} with you', { owner: ownerLabel(owner), bots: shared })
}

export const privacyNote = (owner: string | null) =>
  t("These bots run on {owner}'s computer, so {owner} can read anything you send them, even in a private chat.", { owner: ownerLabel(owner) })

/** A join that didn't go through, in the person's words. */
export function joinErrorMessage(code: string, owner: string | null): string {
  const name = ownerLabel(owner)
  switch (code) {
    case 'expired': return t('This invite has expired. Ask {owner} for a new one.', { owner: name })
    case 'used': return t('This invite was already used. Ask {owner} for a new one.', { owner: name })
    case 'unknown': return t("This invite isn't valid anymore. Ask {owner} for a new one.", { owner: name })
    case 'already_joined': return t("This computer already joined. Open Settings to see who's sharing with you.")
    case 'no_safe_storage': return t("This computer can't keep your guest sign-in safe, so guest access isn't available here.")
    case 'store_unreadable': return t("This computer's saved guest sign-in can't be read. Reset guest access to join again.")
    case 'storage_unavailable': return t("Couldn't save your guest sign-in on this computer. Try again.")
    case 'joining': return t('This join is already on its way. Wait a moment.')
    default: return t("Couldn't reach {owner}'s Hermes. Check your connection and try again.", { owner: name })
  }
}

/** The words for an owner's refusal, or null for one that has none of its own. */
export function refusal(code: string, bot: string): string | null {
  switch (code) {
    case 'cap_reached': return t("You've reached today's limit for {bot}. Try again tomorrow.", { bot })
    case 'busy': return t('{bot} is still answering. Wait for that reply, then send again.', { bot })
    case 'slash_refused': return t("Commands aren't available to guests.")
    case 'too_large': return t('This message is too long to send.')
    case 'already_retried': return t('This reply was already retried.')
    case 'not_sent': return t("This message didn't reach the bot. Retry to send it again.")
    case 'upload_budget': return t("You've sent a lot of files today. Try again tomorrow.")
    case 'bad_upload': return t("A file didn't arrive whole. Try sending it again.")
    case 'upload_incomplete': return t('A file is still on its way. Try again in a moment.')
    case 'upload_missing': return t('This file is no longer on this computer. Add the file again.')
    case 'cancelled': return t('Sending was cancelled.')
    // The owner's Hermes answered: the bot just has no API server key, not a connection problem.
    case 'api_server_off': case 'api_key_refused':
      return t("{bot} isn't set up for sharing yet. Ask whoever shared it to open Settings > Multiplayer, pick {bot} and click Set up.", { bot })
    default: return null
  }
}

/** Why a file couldn't be added to a message. */
export const stageErrorMessage = (code: string, bot: string, owner: string | null) =>
  code === 'too_large' ? t('This file is over 16 MB.') : requestErrorMessage(code, bot, owner)

/** At most this many files go with one message (guest_protocol.MAX_FILES_PER_SEND). */
export const tooManyFilesMessage = () => t('You can send up to 10 files at a time.')

/** Settings > Notifications' caption for one owner's bots. */
export const notifyCaption = (bots: readonly string[]) =>
  t('Get a notification for replies and questions from {bots}.', { bots: new Intl.ListFormat(undefined, { style: 'long', type: 'conjunction' }).format(bots) })

/** A file's size as its row shows it (as Finder and Explorer say it). */
export const guestFileSize = (bytes: number) => sizeText(bytes)

/** A refusal's words, or "Couldn't reach Eric's Hermes…" for the rest. */
export const requestErrorMessage = (code: string, bot: string, owner: string | null) =>
  refusal(code, bot) ?? t("Couldn't reach {owner}'s Hermes. Check your connection and try again.", { owner: ownerLabel(owner) })

/** What each tool did in a reply that stopped short. */
export const toolLines = (tools: readonly LostTool[], bot: string) => tools.map((tool) =>
  tool.state === 'done' ? t('{bot} {tool}.', { bot, tool: tool.name })
    : tool.state === 'failed' ? t("{bot} tried {tool}, and it didn't work.", { bot, tool: tool.name })
      : t("{bot} started {tool}. We don't know if it went through.", { bot, tool: tool.name }))

/** What one of this computer's replies shows under its message. */
export type GuestReplyView =
  | { kind: 'moment' }
  | { kind: 'arriving'; text: string }
  | { kind: 'checking'; text: string }
  | { kind: 'done'; text: string }
  /** It stopped short: "This reply didn't finish." (or `notice`), its tool lines, with Retry. */
  | { kind: 'didnt-finish'; text: string; tools: string[]; notice?: string }
  /** The owner refused it before it ran. */
  | { kind: 'refused'; words: string }

export function replyView(snapshot: GuestTurnSnapshot | undefined, sentAt: number, now: number, bot: string): GuestReplyView {
  if (!snapshot) return now - sentAt >= MOMENT_AFTER_MS ? { kind: 'moment' } : { kind: 'arriving', text: '' }
  const { text, state } = snapshot
  switch (state.kind) {
    case 'done': return { kind: 'done', text }
    case 'failed': {
      if (state.code === 'already_retried') return { kind: 'refused', words: t('This reply was already retried.') }
      // A message that never reached the bot keeps its own words and Retry, as those words say.
      if (state.code === 'not_sent') return { kind: 'didnt-finish', text, tools: [], notice: refusal('not_sent', bot) ?? undefined }
      const words = refusal(state.code, bot)
      if (words && !(state.tools ?? []).length && !text) return { kind: 'refused', words }
      return { kind: 'didnt-finish', text, tools: toolLines(state.tools ?? [], bot) }
    }
    case 'lost': return { kind: 'didnt-finish', text, tools: toolLines(state.tools, bot) }
    case 'checking': return { kind: 'checking', text }
  }
  if (!text && !snapshot.tools.length && now - sentAt >= MOMENT_AFTER_MS) return { kind: 'moment' }
  return { kind: 'arriving', text }
}

/** A reply the owner refused as not this guest's (any more): its chat closes, as an immediate refusal does. */
export const refusedTurn = (state: GuestTurnState) => state.kind === 'failed' && (state.code === 'not_yours' || state.code === 'revoked')

/** The tool lines Retry asks about first ("Try again anyway?"), none when nothing ran. */
export function retryToolLines(snapshot: GuestTurnSnapshot | undefined, bot: string): string[] {
  const state = snapshot?.state
  if (state?.kind === 'failed') return toolLines(state.tools ?? [], bot)
  if (state?.kind === 'lost') return toolLines(state.tools, bot)
  return []
}

export const offersAlways = (prompt: GuestPrompt) => prompt.choices.includes('always')

/** "Eric started this", "You started this" or "Mei started this". */
export function startedBy(row: GuestChatEntry, owner: string | null): string {
  if (row.mine) return t('You started this')
  return t('{name} started this', { name: row.startedBy.kind === 'owner' ? ownerLabel(owner) : row.startedBy.name })
}

/** A message's author line: the owner, "You", or another guest's name. */
export function authorName(message: GuestMessageRow, owner: GuestOwner): string | null {
  const author = message.author
  if (!author) return null
  if (author.kind === 'owner') return ownerLabel(owner.ownerName)
  return author.id !== null && author.id === owner.guestId ? t('You') : author.name
}

export function revokedTitle(notice: GuestRevokedNotice): string {
  const owner = ownerLabel(notice.ownerName)
  if (notice.bots.length === 1) return t('{owner} stopped sharing {bot}', { owner, bot: notice.bots[0]! })
  return t('{owner} stopped sharing their bots with you', { owner })
}

export const leaveTitle = (owner: string | null) => t("Leave {owner}'s bots", { owner: ownerLabel(owner) })
export const leaveQuestion = (owner: string | null) => t("Leave {owner}'s bots?", { owner: ownerLabel(owner) })
export const leaveNote = (owner: string | null) =>
  t("Leaving signs you out of {owner}'s bots on this computer; your chats stay with {owner}.", { owner: ownerLabel(owner) })

/** The control on the join screen when the saved guest sign-in can't be read. */
export const resetGuestLabel = () => t('Reset guest access')
export const resetGuestTitle = () => t('Reset guest access?')
export const resetGuestNote = () =>
  t("This removes the saved guest sign-in on this computer. You'll need a new invite to join again.")
export const resetGuestFailed = () => t("Couldn't reset guest access. Try again.")

/** A user message the page (or the rows kept from earlier pages) holds, with its time. */
export interface GuestUserText { text: string; at: number; firstSeenAt?: number }

/** The page rows this computer wrote: its own guest id, or a legacy row with no author. */
export const ownUserTexts = (messages: readonly (GuestMessageRow & { firstSeenAt?: number })[], guestId: string | null): GuestUserText[] =>
  messages.flatMap((message) => message.role === 'user' && (message.author == null
    || (message.author.kind === 'guest' && guestId !== null && message.author.id === guestId))
    ? [{ text: message.text, at: message.at, firstSeenAt: message.firstSeenAt }] : [])

/**
 * The turns a chat draws below its page, oldest first: every turn this computer sent to it, from
 * any window or from before a relaunch (a new chat: this bot's turns not yet named by an accept).
 * A finished turn whose message the page now holds (or that is older than the page) is left to the page and its
 * copy consumed, once per copy of its words; one sent in the newest page's second stays drawn until the page
 * holds a copy (main's and the page's clocks are both seconds);
 * a running, failed or lost one stays, with its notice and Retry, and its message isn't drawn twice.
 * A turn sent no later than the newest page also matches retained rows: a busy chat's refresh can move its
 * own message off the newest page. Allow `PAGE_CLOCK_GRACE_S` either way on the owner's clock, but never
 * match a row already seen locally before this send. On a cold load, identical words first seen together
 * have no such ordering evidence; their timestamps and copy counts are the best available match.
 */
/** A turn the chat draws; `wordsOnPage`: the page already shows its message, so only the reply is drawn. */
export type ChatTurnRow = GuestTurnRow & { wordsOnPage: boolean }

export function chatTurns(turns: Map<string, GuestTurnRow>, chat: string | null, bot: string, pageUserTexts: readonly GuestUserText[],
  pageNewestAt = 0, newTurn: string | null = null, retainedUserTexts: readonly GuestUserText[] = []): ChatTurnRow[] {
  const rows = [...turns.values()]
    .filter((row) => !row.gone && (chat && chat !== 'new' ? row.chat === chat
      : (row.chat === 'new' && row.bot === bot && !refusedTurn(row.snapshot.state)) || (newTurn !== null && row.snapshot.turn === newTurn)))
    .sort((a, b) => a.sentAt - b.sentAt)
  const collect = (copies: readonly GuestUserText[]) => {
    const byText = new Map<string, GuestUserText[]>()
    for (const copy of copies) {
      const times = byText.get(copy.text)
      if (times) times.push(copy)
      else byText.set(copy.text, [copy])
    }
    for (const times of byText.values()) times.sort((a, b) => a.at - b.at)
    return byText
  }
  const onPage = collect(pageUserTexts)
  const retained = collect(retainedUserTexts)
  /** Takes the earliest copy of `text` within the clock grace on either side of when the turn was sent. */
  const take = (copies: Map<string, GuestUserText[]>, text: string, sentAt: number, latest = sentAt + PAGE_CLOCK_GRACE_S) => {
    const times = copies.get(text)
    const index = times?.findIndex(({ at, firstSeenAt }) => (firstSeenAt === undefined || sentAt <= firstSeenAt)
      && at >= sentAt - PAGE_CLOCK_GRACE_S && at <= latest) ?? -1
    if (!times || index < 0) return false
    times.splice(index, 1)
    return true
  }
  // An older turn's message is most likely in the retained rows; only if it isn't there does it match the page.
  const takeOlder = (text: string, sentAt: number) => take(retained, text, sentAt) || take(onPage, text, sentAt)
  // A done turn left to the page consumes only a copy at or before its own send: a copy after its send can be a
  // later same-text turn's row, which still owns it within the grace window.
  const takeOlderDone = (text: string, sentAt: number) => take(retained, text, sentAt, sentAt) || take(onPage, text, sentAt, sentAt)
  return rows.flatMap((row) => {
    const older = row.sentAt <= pageNewestAt
    // Only a reply that finished is left to the page: a running, failed or lost one keeps its reply,
    // notice and Retry, and draws its message only while the page doesn't hold it.
    if (row.snapshot.state.kind !== 'done') return [{ ...row, wordsOnPage: older ? takeOlder(row.text, row.sentAt) : take(onPage, row.text, row.sentAt) }]
    // Finished before the page's newest message: the page is its record (in a long chat, past the page's window),
    // and its copy is consumed so a later send of the same words can't take that row as its own.
    if (row.sentAt < pageNewestAt) {
      takeOlderDone(row.text, row.sentAt)
      return []
    }
    // Finished in the newest page's second: left to the page when it holds a copy (on the page or in the
    // retained rows); without one yet (a page read raced the send) it stays drawn until the refresh lands.
    if (row.sentAt === pageNewestAt && (take(onPage, row.text, row.sentAt) || takeOlder(row.text, row.sentAt))) return []
    return take(onPage, row.text, row.sentAt) ? [] : [{ ...row, wordsOnPage: false }]
  })
}
