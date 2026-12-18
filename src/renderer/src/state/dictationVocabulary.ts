/**
 * The person's dictation words and corrections, after the phone's
 * DictationVocabulary.swift (hermes-conduit: Dictation words and corrections,
 * issue 4858): names and terms they use, and what speech to text heard and
 * what they meant. One list per Hermes, kept by the plugin
 * (`/dictation/vocabulary`, capability `dictation-vocabulary`), so the phone,
 * the iPad and this app share it and Hermes' own speech to text expects the
 * words on every recording. This computer keeps a copy for when Hermes is out
 * of reach, and the whole list on a Hermes without the route.
 *
 * Corrections fix what Hermes transcribes, whatever it was for (dictation,
 * Classic voice, a live call's gap), and the lines live calls write down of
 * what the person said; live calls are told both, as the phone's are. A
 * correction is learned only from the person's own edits of a dictation,
 * with their yes.
 */
import { pinnedHttp, type DashboardHttp } from '../gateway'

export const VOCABULARY_PATH = '/api/plugins/conduit_push/dictation/vocabulary'
export const LEARN_PATH = '/api/plugins/conduit_push/dictation/corrections'
export const VOCABULARY_CAPABILITY = 'dictation-vocabulary'
/** Fired on this window when the list changes. */
export const VOCABULARY_EVENT = 'conduit:dictation-vocabulary'

export const MAX_WORDS = 100
export const MAX_CORRECTIONS = 100
export const MAX_LENGTH = 100

export interface DictationCorrection {
  heard: string
  written: string
}

export interface Vocabulary {
  words: string[]
  corrections: DictationCorrection[]
}

/** This computer's own list: for a Hermes that doesn't keep one, and merged into each Hermes' list the first time it keeps one. */
const STORE_KEY = 'conduit.dictation.vocabulary'
/** A copy of each Hermes' list, by host, for when it's out of reach: one Hermes' list never serves or merges into another's. */
const hostKey = (host: string) => `${STORE_KEY}@${host}`
/** Hosts whose Hermes keeps the list, as last read. */
const SHARED_KEY = 'conduit.dictation.vocabularyShared'
/** Hosts this computer's own list has merged into once. */
const MERGED_KEY = 'conduit.dictation.vocabularyMerged'
/** Hosts whose copy here has a change their Hermes didn't take: the next read merges it in. */
const PENDING_KEY = 'conduit.dictation.vocabularyPending'

// MARK: Lists

/** One entry as kept: spaces collapsed, at most MAX_LENGTH characters. */
export function cleanText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return [...value.split(/\s+/).filter(Boolean).join(' ')].slice(0, MAX_LENGTH).join('')
}

/** Words in order, empty ones dropped, a repeat (ignoring case) keeping the first spelling. */
export function cleanWords(words: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of words) {
    const word = cleanText(value)
    const key = word.toLowerCase()
    if (!word || seen.has(key)) continue
    seen.add(key)
    result.push(word)
    if (result.length === MAX_WORDS) break
  }
  return result
}

const correctionId = (pair: DictationCorrection) => pair.heard.toLowerCase()

/** One pair as kept, or null for one that changes nothing. */
export function cleanCorrection(pair: unknown): DictationCorrection | null {
  if (!pair || typeof pair !== 'object') return null
  const heard = cleanText((pair as Record<string, unknown>).heard)
  const written = cleanText((pair as Record<string, unknown>).written)
  return heard && written && heard !== written ? { heard, written } : null
}

/** Pairs in order; a later one for the same heard words (ignoring case) replaces the earlier, the newest kept past the limit. */
export function cleanCorrections(pairs: readonly unknown[]): DictationCorrection[] {
  let result: DictationCorrection[] = []
  for (const value of pairs) {
    const pair = cleanCorrection(value)
    if (!pair) continue
    result = result.filter(each => correctionId(each) !== correctionId(pair))
    result.push(pair)
  }
  return result.slice(-MAX_CORRECTIONS)
}

/** Where `host`'s list is kept here: its Hermes' copy when it keeps one, else this computer's own. */
const keyFor = (host: string | null | undefined) => (host && isShared(host) ? hostKey(host) : STORE_KEY)

/** The list for `host` (this window's Hermes when not given). */
export function readVocabulary(host: string | null | undefined = shownHost): Vocabulary {
  return readKey(keyFor(host))
}

function readKey(key: string): Vocabulary {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Vocabulary> | null
    return { words: cleanWords(kept?.words ?? []), corrections: cleanCorrections(kept?.corrections ?? []) }
  } catch {
    return { words: [], corrections: [] }
  }
}

function keepVocabulary(vocabulary: Vocabulary, key: string): Vocabulary {
  const kept = { words: cleanWords(vocabulary.words), corrections: cleanCorrections(vocabulary.corrections) }
  try {
    if (!kept.words.length && !kept.corrections.length) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(kept))
  } catch {
    // Kept for this session only.
  }
  window.dispatchEvent(new Event(VOCABULARY_EVENT))
  return kept
}

/** The host's lists from its answer, or null for an answer without them. */
export function parseVocabulary(answer: unknown): Vocabulary | null {
  const vocabulary = (answer as { vocabulary?: unknown } | null)?.vocabulary as Partial<Record<'words' | 'corrections', unknown>> | undefined
  if (!vocabulary || typeof vocabulary !== 'object') return null
  return {
    words: cleanWords(Array.isArray(vocabulary.words) ? vocabulary.words : []),
    corrections: cleanCorrections(Array.isArray(vocabulary.corrections) ? vocabulary.corrections : [])
  }
}

/** This computer's lists with the host's: the host's first, then what only this computer had (the host's correction winning). */
export function mergedVocabulary(host: Vocabulary, device: Vocabulary): Vocabulary {
  const hostWords = cleanWords(host.words)
  const spelled = new Set(hostWords.map(word => word.toLowerCase()))
  const deviceOnly = cleanWords(device.words).filter(word => !spelled.has(word.toLowerCase()))
  const hostHeard = new Set(host.corrections.map(correctionId))
  return {
    // At the limit the host's oldest make room, so nothing added only here is lost.
    words: cleanWords([...hostWords.slice(Math.max(0, hostWords.length + deviceOnly.length - MAX_WORDS)), ...deviceOnly]),
    // Newest last: the limit keeps the newest, this computer's among them.
    corrections: cleanCorrections([...host.corrections, ...device.corrections.filter(pair => !hostHeard.has(correctionId(pair)))])
  }
}

// MARK: Fix-ups

const UNSPACED = /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{3FFFF}]/u
const WORD = /[\p{L}\p{N}]/u
const isUnspaced = (c: string) => UNSPACED.test(c)
const isWord = (c: string) => WORD.test(c)
/** A letter or digit of a script written with spaces between its words. */
const isSpaced = (c: string) => isWord(c) && !isUnspaced(c)

/**
 * `text` with every correction made: the heard words found whole (ignoring case), the longest first, each part of
 * the text changed at most once. In scripts written without spaces (Chinese, Japanese, Thai) they match anywhere;
 * others only as whole words, so "con" never changes inside "content".
 */
export function applyCorrections(text: string, corrections: readonly DictationCorrection[] = readVocabulary().corrections): string {
  if (!text || !corrections.length) return text
  const lower = text.toLowerCase()
  // Lowercasing can change a string's length (İ): matched by position only when it didn't.
  if (lower.length !== text.length) return text
  const matches: { start: number; end: number; written: string }[] = []
  for (const pair of [...corrections].sort((a, b) => b.heard.length - a.heard.length)) {
    const heard = pair.heard.toLowerCase()
    if (!heard) continue
    let from = 0
    while (from < text.length) {
      const start = lower.indexOf(heard, from)
      if (start < 0) break
      const end = start + heard.length
      from = end
      const before = text[start - 1]
      const after = text[end]
      if (before !== undefined && isSpaced(text[start]!) && isSpaced(before)) continue
      if (after !== undefined && isSpaced(text[end - 1]!) && isSpaced(after)) continue
      if (matches.some(m => m.start < end && start < m.end)) continue
      if (text.slice(start, end) === pair.written) continue
      matches.push({ start, end, written: pair.written })
    }
  }
  if (!matches.length) return text
  let result = ''
  let cursor = 0
  for (const match of matches.sort((a, b) => a.start - b.start)) {
    result += text.slice(cursor, match.start) + match.written
    cursor = match.end
  }
  return result + text.slice(cursor)
}

/** The words and each correction's written form, as the phone tells its engines. */
export function vocabularyHints(vocabulary: Vocabulary = readVocabulary()): string[] {
  return cleanWords([...vocabulary.words, ...vocabulary.corrections.map(pair => pair.written)])
}

/**
 * The live calls' note, the phone's DictationVocabulary.liveCallNote word for word: the user's own names and terms,
 * and what a transcript of them often gets wrong. Written for the model, not UI copy; "" without any.
 */
export function vocabularyNote(vocabulary: Vocabulary = readVocabulary(), limit = 1200): string {
  const listed = vocabularyHints(vocabulary)
  if (!listed.length) return ''
  let note =
    "\nThe user's own words: names and terms they use, written the way they write them. When you hear something close to one, it's that one: say it that way and write it that way in anything you pass on (a job, a request, a card): " +
    listed.map(word => `"${word}"`).join(', ') +
    '.'
  if (vocabulary.corrections.length)
    note +=
      ' What speech to text often gets wrong in their voice, as heard and as meant: ' +
      vocabulary.corrections.map(pair => `"${pair.heard}" means "${pair.written}"`).join('; ') +
      '.'
  const points = [...note]
  return points.length > limit ? points.slice(0, limit - 1).join('') + '…' : note
}

// MARK: Learning from edits

/** The longest phrase either side of a correction, in words (each Chinese or Japanese character counts as one). */
export const LEARN_MAX_WORDS = 6
/** More separate changes than this is rewriting, not correcting. */
export const LEARN_MAX_CORRECTIONS = 3

interface Token {
  text: string
  start: number
  end: number
}

/** Words, each Chinese or Japanese character on its own; punctuation and spaces left out. A word keeps the hyphens, dots and underscores inside it. */
export function tokens(text: string): Token[] {
  const chars = [...text]
  const offsets: number[] = []
  let at = 0
  for (const c of chars) {
    offsets.push(at)
    at += c.length
  }
  offsets.push(at)
  const result: Token[] = []
  let i = 0
  while (i < chars.length) {
    const c = chars[i]!
    if (isUnspaced(c)) {
      result.push({ text: c, start: offsets[i]!, end: offsets[i + 1]! })
      i += 1
    } else if (isWord(c)) {
      let end = i + 1
      while (end < chars.length) {
        const next = chars[end]!
        if (isSpaced(next)) end += 1
        else if ("-_.'’".includes(next) && end + 1 < chars.length && isSpaced(chars[end + 1]!)) end += 1
        else break
      }
      result.push({ text: text.slice(offsets[i]!, offsets[end]!), start: offsets[i]!, end: offsets[end]! })
      i = end
    } else {
      i += 1
    }
  }
  return result
}

/** "the" made "The" at the start of a sentence: learning it would capitalize every "the". */
const capitalizedOnly = (pair: DictationCorrection) =>
  pair.heard.toLowerCase() === pair.written.toLowerCase() && pair.heard.slice(1) === pair.written.slice(1)

/**
 * The corrections `sent` makes to `dictated`, at most LEARN_MAX_CORRECTIONS, none the person already keeps. Empty when
 * the message doesn't read as the dictation corrected: none of its words kept, or rewritten in more places or longer
 * stretches than a correction would be. Words only added or dropped aren't corrections.
 */
export function correctionCandidates(dictated: string, sent: string, known: readonly DictationCorrection[] = readVocabulary().corrections): DictationCorrection[] {
  const heard = tokens(dictated)
  const typed = tokens(sent)
  if (!heard.length || !typed.length || heard.length > 400 || typed.length > 800) return []
  const n = heard.length
  const m = typed.length
  const table = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i]![j] = heard[i]!.text === typed[j]!.text ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
  if (table[0]![0]! === 0) return []
  const hunks: { heard: [number, number]; typed: [number, number] }[] = []
  let i = 0
  let j = 0
  let hunkI = 0
  let hunkJ = 0
  const close = () => {
    if (i > hunkI || j > hunkJ) hunks.push({ heard: [hunkI, i], typed: [hunkJ, j] })
  }
  while (i < n || j < m) {
    if (i < n && j < m && heard[i]!.text === typed[j]!.text) {
      close()
      i += 1
      j += 1
      hunkI = i
      hunkJ = j
    } else if (j < m && (i === n || table[i]![j + 1]! >= table[i + 1]![j]!)) {
      j += 1
    } else {
      i += 1
    }
  }
  close()
  const replaced = hunks.filter(h => h.heard[1] > h.heard[0] && h.typed[1] > h.typed[0])
  if (!replaced.length || replaced.length > LEARN_MAX_CORRECTIONS) return []
  const found: DictationCorrection[] = []
  for (const hunk of replaced) {
    if (hunk.heard[1] - hunk.heard[0] > LEARN_MAX_WORDS || hunk.typed[1] - hunk.typed[0] > LEARN_MAX_WORDS) return []
    const pair = cleanCorrection({
      heard: dictated.slice(heard[hunk.heard[0]]!.start, heard[hunk.heard[1] - 1]!.end),
      written: sent.slice(typed[hunk.typed[0]]!.start, typed[hunk.typed[1] - 1]!.end)
    })
    if (!pair || capitalizedOnly(pair)) continue
    if (known.some(k => k.heard === pair.heard && k.written === pair.written)) continue
    if (found.some(f => correctionId(f) === correctionId(pair))) continue
    found.push(pair)
  }
  return found
}

/** Each draft (by its key) as dictation last left it, typed words around its words included, read against the sent message. */
const dictatedByDraft = new Map<string, string>()

export function noteDictated(key: string, draft: string): void {
  if (draft.trim()) dictatedByDraft.set(key, draft)
}

export function forgetDictated(key: string): void {
  dictatedByDraft.delete(key)
}

/** The corrections a message sent from `key` made to its dictation, the note then gone. */
export function takeCorrections(key: string, sent: string): DictationCorrection[] {
  const dictated = dictatedByDraft.get(key)
  dictatedByDraft.delete(key)
  return dictated ? correctionCandidates(dictated, sent) : []
}

// MARK: The Hermes keeping it

function hostsIn(key: string): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return new Set(Array.isArray(list) ? list.filter((h): h is string => typeof h === 'string') : [])
  } catch {
    return new Set()
  }
}

function setHost(key: string, host: string, on: boolean): void {
  const hosts = hostsIn(key)
  if (on) hosts.add(host)
  else hosts.delete(host)
  try {
    localStorage.setItem(key, JSON.stringify([...hosts]))
  } catch {
    // Asked again next time.
  }
}

/** Whether `host`'s Hermes kept the list when last asked. */
export const isShared = (host: string | null | undefined) => !!host && hostsIn(SHARED_KEY).has(host)

const errorCode = (error: unknown): number | undefined => {
  const value = (error as { code?: unknown } | null)?.code
  return typeof value === 'number' ? value : undefined
}

/**
 * Reads `host`'s list into its copy here, merging in this computer's own list the first time and a change its Hermes
 * didn't take. 'missing' for a Hermes that doesn't keep one (a plugin without the route), 'failed' when it couldn't be
 * reached: only the first says it isn't shared.
 */
async function readHost(host: string, http: DashboardHttp): Promise<'shared' | 'missing' | 'failed'> {
  const start = editsTouching(host)
  let answer: unknown
  try {
    answer = await http('GET', VOCABULARY_PATH)
  } catch (error) {
    if (errorCode(error) !== 404) return 'failed'
    setHost(SHARED_KEY, host, false)
    // Edits made here from now on go to this computer's own list, merged in again when the route comes back.
    setHost(MERGED_KEY, host, false)
    window.dispatchEvent(new Event(VOCABULARY_EVENT))
    return 'missing'
  }
  const read = parseVocabulary(answer)
  if (!read) return 'missing'
  let acknowledged: Vocabulary = read
  let list: Vocabulary = read
  const wasShared = isShared(host)
  let mergeFailed = false
  // An edit made here while the merge was on its way is merged in too, before the list counts as shared.
  for (let round = 0; ; round++) {
    const before = editsTouching(host)
    const additions: Vocabulary[] = []
    if (!hostsIn(MERGED_KEY).has(host)) additions.push(readKey(STORE_KEY))
    if (hostsIn(PENDING_KEY).has(host)) additions.push(readKey(hostKey(host)))
    // Each round merges into the list the Hermes last answered with, never a merge it refused, so a newer edit here
    // wins over it.
    const merged: Vocabulary = additions.reduce(mergedVocabulary, acknowledged)
    list = merged
    mergeFailed = false
    if (JSON.stringify(merged) !== JSON.stringify(acknowledged)) {
      try {
        acknowledged = parseVocabulary(await http('PUT', VOCABULARY_PATH, merged)) ?? merged
        list = acknowledged
      } catch {
        // Its list was read, so it's shared: the merged list is kept as a change it hasn't taken, sent next time. An
        // edit made while it was on its way merges in below, as after a merge that was taken.
        mergeFailed = true
      }
    }
    if (editsTouching(host) === before) break
    if (round >= 2) return 'failed'
  }
  setHost(MERGED_KEY, host, true)
  setHost(PENDING_KEY, host, mergeFailed)
  setHost(SHARED_KEY, host, true)
  // An edit to this copy since the read has its own write on the way, whose answer is kept instead.
  if (!wasShared || editsTouching(host) === start) keepVocabulary(list, hostKey(host))
  else window.dispatchEvent(new Event(VOCABULARY_EVENT))
  return 'shared'
}

/** Reads `host`'s list into its copy here. False when its Hermes doesn't keep one or couldn't be reached. */
export async function syncVocabulary(host: string, http: DashboardHttp = pinnedHttp(host ?? undefined)): Promise<boolean> {
  return (await readHost(host, http)) === 'shared'
}

const readThisSession = new Set<string>()
const reading = new Map<string, Promise<boolean>>()

/**
 * `host`'s list, read once a session, so a change made on the phone arrives. A Hermes without the route is asked once;
 * a read that failed is tried again next time.
 */
export function syncVocabularyOnce(host: string | null | undefined, http?: DashboardHttp): Promise<boolean> {
  if (!host) return Promise.resolve(false)
  if (readThisSession.has(host)) return Promise.resolve(isShared(host))
  const running = reading.get(host)
  if (running) return running
  const read = readHost(host, http ?? pinnedHttp(host))
    .catch(() => 'failed' as const)
    .then(outcome => {
      reading.delete(host)
      if (outcome !== 'failed') readThisSession.add(host)
      return outcome === 'shared'
    })
  reading.set(host, read)
  return read
}

let shownHost: string | null = null

/** This window's Hermes: its list is read as it opens, so dictation, a voice message or a call there uses its own. */
export function showVocabularyHost(host: string | null | undefined): void {
  const next = host || null
  if (next === shownHost) return
  shownHost = next
  if (shownHost) void syncVocabularyOnce(shownHost)
  window.dispatchEvent(new Event(VOCABULARY_EVENT))
}

/** Every window follows its own dashboard (main.tsx), whichever page it draws. */
export function followVocabularyHost(): void {
  // A window reconnecting still belongs to its Hermes: its copy here is used meanwhile, and read again once it's
  // back, so a change made elsewhere (or a route an update brought back) arrives before Settings sends the list.
  let open = false
  const show = (status: { phase?: string; url?: string } | null | undefined) => {
    const host = status?.url || null
    const reopened = !open && status?.phase === 'open'
    open = status?.phase === 'open'
    showVocabularyHost(host)
    if (host && reopened) {
      readThisSession.delete(host)
      void syncVocabularyOnce(host).then(() => window.dispatchEvent(new Event(VOCABULARY_EVENT)))
    }
  }
  window.conduit.onStatus(show)
  void window.conduit.status().then(show, () => undefined)
}

/** The list for `host` (this window's) before a transcription uses it: read first, waiting at most `waitMs`. */
export async function vocabularyReady(host: string | null | undefined = shownHost, waitMs = 2000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([syncVocabularyOnce(host), new Promise(resolve => (timer = setTimeout(resolve, waitMs)))])
  clearTimeout(timer)
}

/**
 * Edits made here, counted per list (a Hermes' copy, or this computer's own under ''): a reply sent before the newest
 * edit to its list doesn't replace it (that edit's own write follows). An edit to another Hermes' copy doesn't count.
 */
const edits = new Map<string, number>()
const editCount = (host: string | null | undefined) => edits.get(host || '') ?? 0
const noteEdit = (host: string | null | undefined) => edits.set(host && isShared(host) ? host : '', editCount(host && isShared(host) ? host : '') + 1)
/** A read of `host` merges its copy and this computer's own list, so an edit to either counts. */
const editsTouching = (host: string) => editCount(host) + editCount('')
/** Writes go one at a time, in the order they were made. */
let writes: Promise<unknown> = Promise.resolve()

/**
 * `whole`: the write sends the whole list (Settings), so once taken nothing waits. A correction sends its pair alone:
 * after a change that wasn't taken, its answer lacks that change, so the copy here is kept and still waits.
 */
function send(host: string, write: () => Promise<unknown>, whole: boolean): Promise<Vocabulary | null> {
  const edit = editCount(host)
  const sent = writes.then(() => {
    const waiting = !whole && hostsIn(PENDING_KEY).has(host)
    return write().then(answer => {
      const saved = parseVocabulary(answer)
      if (!saved || waiting || edit !== editCount(host)) return null
      setHost(PENDING_KEY, host, false)
      return keepVocabulary(saved, hostKey(host))
    })
  }).catch(() => {
    // The Hermes didn't take it: its next read merges this copy in.
    setHost(PENDING_KEY, host, true)
    return null
  })
  writes = sent
  return sent
}

/** Settings' lists, here at once and on `host`'s Hermes when it keeps them. */
export async function saveVocabulary(vocabulary: Vocabulary, host: string | null, http: DashboardHttp = pinnedHttp(host ?? undefined)): Promise<Vocabulary> {
  noteEdit(host)
  const kept = keepVocabulary(vocabulary, keyFor(host))
  if (!host || !isShared(host)) return kept
  return (await send(host, () => http('PUT', VOCABULARY_PATH, kept), true)) ?? readVocabulary(host)
}

/** A correction the person said yes to. On the Hermes it's added to whatever its list holds by then. */
export async function learnCorrection(pair: DictationCorrection, host: string | null, http: DashboardHttp = pinnedHttp(host ?? undefined)): Promise<void> {
  const clean = cleanCorrection(pair)
  if (!clean) return
  noteEdit(host)
  const now = readVocabulary(host)
  keepVocabulary({ ...now, corrections: [...now.corrections, clean] }, keyFor(host))
  if (!host || !isShared(host)) return
  await send(host, () => http('POST', LEARN_PATH, clean), false)
}
