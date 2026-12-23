import { t } from '../../../shared/i18n'
import type { TranscriptItem } from './transcript'

/**
 * Follows the turns of a Classic call's chat to tell the ones Hermes starts itself (a background agent finished, a
 * Bot Chat's coordinator reports work): the call says their replies at the next quiet moment, as the phone does
 * (VoiceBackgroundJobs.swift noteChatReport, hermes-conduit issue 5271). By turn, unlike ChatReportTracker: a turn
 * that used tools draws several assistant rows, and only its last one is the reply.
 */
export class SelfStartedTurns {
  /** The newest row of the turns already told apart. */
  private cursor: string | null
  /** The turn already running as the call opened is the call's own to say. */
  private joined: boolean

  constructor(items: readonly TranscriptItem[], running: boolean) {
    this.cursor = newestSettled(items)
    this.joined = running
  }

  /** A turn ended, with the chat's rows as they are now: its reply when nobody asked for it. */
  end(items: readonly TranscriptItem[]): string | null {
    const at = this.cursor === null ? -1 : items.findIndex(item => item.key === this.cursor)
    // The rows were read again meanwhile: which are this turn's can't be told, so it stays quiet.
    const replaced = this.cursor !== null && at < 0
    // A message still waiting for a turn of its own isn't this one's.
    const rows = items.slice(at + 1).filter(item => !(item.kind === 'user' && item.pending))
    const joined = this.joined
    this.joined = false
    this.cursor = newestSettled(items)
    if (replaced || joined || rows.some(item => item.kind === 'user' || cutShort(item))) return null
    // Words said on the way aren't the reply, unless the turn ended on them (transcript.ts gives those its duration).
    const reply = rows.findLast(item => item.kind === 'assistant' && !item.commentaryOf && !item.streaming &&
      (!item.interim || item.turnDuration !== undefined) && !!item.text.trim())
    return reply?.kind === 'assistant' ? reply.text : null
  }
}

/** The notice a stopped or failed turn ends with: what it had written isn't its reply. */
const cutShort = (item: TranscriptItem) => item.kind === 'notice' && (item.tone === 'error' || item.text === t('Stopped'))

const newestSettled = (items: readonly TranscriptItem[]): string | null =>
  items.findLast(item => !(item.kind === 'user' && item.pending))?.key ?? null
