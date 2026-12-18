/**
 * A bot's reply in its pet's bubble (Eric, 2026-12-18): when a bot whose pet is out on the desktop finishes a
 * reply, the pet says its first words for a while, and a click on them opens the chat. Each pet's bot's registry
 * (`session.active_list`) is read every PET_REPLY_POLL_MS while it's out; once a chat it was answering in is no longer
 * answering, the chat's newest stored rows give the reply. So it works for every chat of the bot's, the one on screen
 * or not, started anywhere, while Conduit's window is hidden too.
 */
import { atom } from 'nanostores'
import { useEffect, useRef, useState } from 'react'
import type { PetSaid } from '../../../shared/petWindows'
import { petOutKey } from '../../../shared/petWindows'
import { lastLineOf } from './bots'
import { answeringIds, unscopedAnswer } from './liveStatus'
import { firstCharacters } from './petSaid'
import { storedRow } from './longChat'
import { fromHistory } from './transcript'
import type { HistoryRow } from './transcript'
import { lastReplyOf } from './transcriptReads'

/** How often a pet's bot's registry is read while its pet is out (a turn shorter than this can go unseen). */
export const PET_REPLY_POLL_MS = 4_000
/** How long a reply shows in the bubble. */
export const PET_REPLY_MS = 15_000
/** The most of a reply the bubble says. */
export const PET_REPLY_CHARS = 140
/** The newest rows read for the reply (a turn's last tool rows come before its words). */
const REPLY_ROWS = 12

const REPLIES_KEY = 'conduit.pets.replies'

/** Whether pets out on the desktop say their bots' replies: on unless turned off (the person who asked for it wants it). */
export const $petReplies = atom<boolean>(
  (() => {
    try {
      return localStorage.getItem(REPLIES_KEY) !== 'off'
    } catch {
      return true
    }
  })()
)

export function letPetsSayReplies(on: boolean) {
  $petReplies.set(on)
  try {
    if (on) localStorage.removeItem(REPLIES_KEY)
    else localStorage.setItem(REPLIES_KEY, 'off')
  } catch {
    // Kept for this run only.
  }
}

type Http = (method: 'GET', path: string) => Promise<unknown>
type Rpc = (method: string, params?: Record<string, unknown>) => Promise<unknown>

export const replyRowsPath = (chatId: string, profile: string) =>
  `/api/sessions/${encodeURIComponent(chatId)}/messages?order=latest&limit=${REPLY_ROWS}&inline_images=false${
    profile && profile.toLowerCase() !== 'default' ? `&profile=${encodeURIComponent(profile)}` : ''
  }`

/**
 * A chat's newest stored rows as its reply's line, or null when the turn ended on no words of the bot's (an error,
 * a silence, a scheduled job's note). The id is the row's, so the same reply read twice is one line.
 */
export function replyLine(answer: unknown, chatId: string, profile: string, now: number): PetSaid | null {
  const rows = (answer as { messages?: unknown } | null)?.messages
  if (!Array.isArray(rows) || !rows.length) return null
  const stored = (rows as HistoryRow[]).map(storedRow)
  const reply = lastReplyOf(fromHistory(stored))
  const text = reply ? lastLineOf(reply) : undefined
  if (!text) return null
  let tip = -1
  for (const row of stored) if (typeof row.row_id === 'number' && row.row_id > tip) tip = row.row_id
  const line: PetSaid = {
    id: `reply\n${chatId}\n${tip >= 0 ? tip : text}`,
    text: firstCharacters(text, PET_REPLY_CHARS) === text ? text : `${firstCharacters(text, PET_REPLY_CHARS - 1).trimEnd()}…`,
    until: now + PET_REPLY_MS,
    chat: { id: chatId, profile }
  }
  return line
}

/**
 * Who stopped answering since the last read: the bots answering then (by name, with their chats' ids) that aren't
 * now. A registry that didn't answer, or answered with rows that can't tell (#647), says nothing about its bot.
 */
export function stoppedAnswering(
  was: ReadonlyMap<string, readonly string[]>,
  answers: readonly [name: string, answer: unknown][]
): { now: Map<string, readonly string[]>; stopped: [name: string, ids: readonly string[]][] } {
  const now = new Map<string, readonly string[]>()
  const stopped: [string, readonly string[]][] = []
  for (const [name, answer] of answers) {
    const before = was.get(name)
    if (answer === null || unscopedAnswer(answer)) {
      if (before) now.set(name, before)
      continue
    }
    const ids = answeringIds(answer)
    if (ids.length) now.set(name, ids)
    else if (before) stopped.push([name, before])
  }
  return { now, stopped }
}

/**
 * The replies the pets out (`out`, their bots' profiles) are saying now, by petOutKey, read while `on`. A chat's ids
 * are the registry's (runtime and stored): the first one the store answers for is the chat's.
 */
export function usePetReplies(rpc: Rpc, http: Http, out: readonly string[], on: boolean): ReadonlyMap<string, PetSaid> {
  const [replies, setReplies] = useState<ReadonlyMap<string, PetSaid>>(() => new Map())
  const calls = useRef({ rpc, http })
  calls.current = { rpc, http }
  const names = on ? [...new Map(out.map(name => [petOutKey(name), name || 'default'])).values()].sort() : []
  const namesKey = names.join('\n')

  // A pet put back in, or the replies turned off: its line goes.
  useEffect(() => {
    const keep = new Set(namesKey ? namesKey.split('\n').map(petOutKey) : [])
    setReplies(current => {
      if (!current.size) return current
      const kept = new Map([...current].filter(([key]) => keep.has(key)))
      return kept.size === current.size ? current : kept
    })
  }, [namesKey])

  // Each line goes when its time is up.
  useEffect(() => {
    if (!replies.size) return
    const next = Math.min(...[...replies.values()].map(line => line.until))
    const timer = window.setTimeout(
      () => setReplies(current => new Map([...current].filter(([, line]) => line.until > Date.now()))),
      Math.max(0, next - Date.now()) + 20
    )
    return () => window.clearTimeout(timer)
  }, [replies])

  useEffect(() => {
    if (!namesKey) return
    const bots = namesKey.split('\n')
    let live = true
    let timer: number | undefined
    let was = new Map<string, readonly string[]>()
    const say = async (name: string, ids: readonly string[]) => {
      for (const id of ids) {
        const answer = await calls.current.http('GET', replyRowsPath(id, name)).catch(() => null)
        const rows = (answer as { messages?: unknown } | null)?.messages
        if (!live) return
        if (!Array.isArray(rows) || !rows.length) continue
        const line = replyLine(answer, id, name, Date.now())
        if (!line) return
        const key = petOutKey(name)
        setReplies(current => (current.get(key)?.id === line.id ? current : new Map(current).set(key, line)))
        return
      }
    }
    const read = async () => {
      const answers = await Promise.all(
        bots.map(async name => {
          const params = name.toLowerCase() !== 'default' ? { profile: name } : {}
          return [name, await calls.current.rpc('session.active_list', params).catch(() => null)] as [string, unknown]
        })
      )
      if (!live) return
      const { now, stopped } = stoppedAnswering(was, answers)
      was = now
      for (const [name, ids] of stopped) void say(name, ids)
      timer = window.setTimeout(() => void read(), PET_REPLY_POLL_MS)
    }
    void read()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [namesKey])

  return replies
}

/** What each pet says: its bot's own line through its pet (conduit_pet_say) first, else its newest reply. */
export function petLines(said: ReadonlyMap<string, PetSaid>, replies: ReadonlyMap<string, PetSaid>): ReadonlyMap<string, PetSaid> {
  if (!replies.size) return said
  const lines = new Map(replies)
  for (const [key, line] of said) lines.set(key, line)
  return lines
}
