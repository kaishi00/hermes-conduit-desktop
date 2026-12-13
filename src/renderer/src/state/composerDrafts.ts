import type { StagedAttachment } from './attachments'
import type { ReplyReference } from './quote'
import type { WorkspaceReference } from './workspaceReferences'
import type { DraftChange, StoredDraft, StoredDraftEntry } from '../../../shared/composerDrafts'

/** Unsent words, files and a quoted reply, kept for the chat they were typed in. */
export interface ComposerDraft {
  text: string
  attachments: StagedAttachment[]
  references?: WorkspaceReference[]
  replyTo: ReplyReference | null
}

export const isEmptyDraft = (draft: ComposerDraft) => !draft.text && draft.attachments.length === 0 && !draft.references?.length && !draft.replyTo

/**
 * Words coming back joined with newer ones already there: the newer words, files and reply stay as they are, and the
 * returning ones follow them, so neither is lost (desktop#1116's review).
 */
export function joinDrafts(newer: ComposerDraft, returning: ComposerDraft): ComposerDraft {
  if (isEmptyDraft(newer)) return returning
  const text = !returning.text ? newer.text : !newer.text ? returning.text : `${newer.text}\n\n${returning.text}`
  const ids = new Set(newer.attachments.map(a => a.id))
  const references = new Map((newer.references ?? []).map(reference => [reference.id, reference]))
  for (const reference of returning.references ?? []) {
    if (!references.has(reference.id)) references.set(reference.id, reference)
  }
  return {
    text,
    attachments: [...newer.attachments, ...returning.attachments.filter(a => !ids.has(a.id))],
    ...(references.size ? { references: [...references.values()] } : {}),
    replyTo: newer.replyTo ?? returning.replyTo
  }
}

/** A draft's key: its host as well as the chat, since two hosts can share profile names and ids. */
export const draftStoreKey = (host: string, chat: string) => `${host}\u0000${chat}`

/** A chat's own draft: its profile and id ('new' before Hermes makes one). */
export const chatDraft = (profile: string | undefined, id: string | null | undefined) => `chat\u0000${profile ?? ''}\u0000${id ?? 'new'}`

/**
 * Two keys naming the same draft under another profile: the tab's New Chat key keeps its draft tab when a roster read
 * names the bot for a New Chat that was sent from while still bot-less, and a chat's id stays its own when a profile is
 * learned late. The words and the sends still out belong to that draft, so they follow the key (desktop#1130's review).
 */
export function sameDraftTab(a: string, b: string): boolean {
  // A roster may learn a previously unknown profile, not rename one known
  // owner to another. Identical session IDs on distinct hosts or profiles
  // are not evidence that their drafts belong together.
  const [host, kind, profile, ...id] = a.split('\u0000')
  const [nextHost, nextKind, nextProfile, ...nextId] = b.split('\u0000')
  return host === nextHost && kind === 'chat' && nextKind === 'chat' && profile === '' &&
    !!nextProfile && id.length > 0 && id.join('\u0000') === nextId.join('\u0000')
}

/**
 * The draft a send from a New Chat just made, for the composer to take over: only while that chat is the one open, so a
 * later chat switch never carries another chat's draft into it (desktop#1130). The profile comes from the open chat, the
 * one the composer keys by, so a claim can never name a key the composer isn't showing.
 */
export const claimedDraftKey = (claim: { id: string } | null, open: { id: string | null; profile?: string }): string | null =>
  claim && open.id === claim.id ? chatDraft(open.profile, claim.id) : null

/** A composer on screen, as the store reaches it. */
export interface ShownComposer {
  /** A failed send's words, put in after anything newer in its field (joinDrafts). */
  putBack: (draft: ComposerDraft) => void
  /** Words added where the caret is, or at the end. */
  typeIn: (words: string) => void
  /** GenUI only: acknowledge an insertion into this still-mounted composer. */
  insertGenuiDraft?: (words: string) => boolean
}

/** The same words, files, references and reply: files and references by identity, as the composer keeps them. */
function sameDraft(kept: ComposerDraft | undefined, draft: ComposerDraft): boolean {
  if (!kept) return isEmptyDraft(draft)
  const same = <T>(a: readonly T[] = [], b: readonly T[] = []) => a.length === b.length && a.every((item, at) => item === b[at])
  return kept.text === draft.text && kept.replyTo === draft.replyTo && same(kept.attachments, draft.attachments) && same(kept.references, draft.references)
}

/** Where drafts outlive a quit: the main process's list (main/composerDrafts.ts). */
export interface DraftDisk {
  read(): StoredDraftEntry[]
  /** Sends the changes; the ids of files whose bytes it couldn't keep come back. */
  send(changes: DraftChange[]): string[] | void
}

/** A second after the last keystroke, as the phone's store writes. */
const DISK_DELAY_MS = 1000

/**
 * The phone's ComposerDraftStore: the 12 most recently left drafts, newest last. With a disk they outlive a quit
 * (issue 4311): the store starts with the drafts kept there, and sends each change a second after the last one, a
 * file's bytes only the first time.
 */
export class DraftStore {
  private drafts = new Map<string, ComposerDraft>()
  /** The composers showing each draft now, newest last: words on their way back go to the one on screen, not the one they left. */
  private shown = new Map<string, ShownComposer[]>()
  /** Drafts changed since the last send to the disk. */
  private unsent = new Set<string>()
  /** Files whose bytes the disk has: a draft names them by id from then on. */
  private onDisk = new WeakSet<StagedAttachment>()
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(
    private capacity = 12,
    private disk: DraftDisk | null = null
  ) {
    let kept: StoredDraftEntry[] = []
    try {
      const read: unknown = disk?.read()
      if (Array.isArray(read)) kept = read
    } catch {
      // Nothing kept to read: the store starts empty.
    }
    for (const { key, draft } of kept.slice(-Math.max(capacity, 0))) {
      const attachments = draft.attachments.flatMap((a): StagedAttachment[] => (a.base64 === undefined ? [] : [{ ...a, base64: a.base64 }]))
      for (const attachment of attachments) this.onDisk.add(attachment)
      const restored: ComposerDraft = { text: draft.text, attachments, ...(draft.references?.length ? { references: draft.references } : {}), replyTo: draft.replyTo }
      if (!isEmptyDraft(restored)) this.drafts.set(key, restored)
    }
  }

  private changed(key: string): void {
    if (!this.disk) return
    this.unsent.add(key)
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), DISK_DELAY_MS)
  }

  private stored(draft: ComposerDraft): StoredDraft {
    return {
      text: draft.text,
      attachments: draft.attachments.map(attachment => {
        const { base64, ...rest } = attachment
        if (this.onDisk.has(attachment)) return rest
        this.onDisk.add(attachment)
        return { ...rest, base64 }
      }),
      ...(draft.references?.length ? { references: draft.references } : {}),
      replyTo: draft.replyTo
    }
  }

  /** Sends what changed now: a window closing, a sign-out, or a second after the last change. */
  flush(then: DraftChange[] = []): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.disk) return
    const changes = [...this.unsent].map((key): DraftChange => {
      const draft = this.drafts.get(key)
      return draft ? { kind: 'set', key, draft: this.stored(draft) } : { kind: 'drop', key }
    })
    this.unsent.clear()
    changes.push(...then)
    if (!changes.length) return
    let unkept: string[] = []
    try {
      unkept = this.disk.send(changes) ?? []
    } catch {
      // The main process is gone (the window is closing): nothing more to keep.
      return
    }
    // A file the main process couldn't write (a full disk) is sent again with the next change, not named by id.
    if (unkept.length) this.forgot(unkept)
  }

  /**
   * The main process couldn't keep these files' bytes: their drafts go back into the queue, so the next flush sends
   * them again. No timer is armed, so a full disk is retried once on the next natural flush (a quit's included) and
   * doesn't spin; before, the ids were only gone from the on-disk set and a quit right after the failed write lost
   * the file for good.
   */
  private forgot(ids: string[]): void {
    const gone = new Set(ids)
    for (const [key, draft] of this.drafts) {
      let missed = false
      for (const attachment of draft.attachments) {
        if (!gone.has(attachment.id)) continue
        this.onDisk.delete(attachment)
        missed = true
      }
      if (missed) this.unsent.add(key)
    }
  }

  /**
   * A composer shows this draft until the returned call. Words coming back to it (a failed send, a dictation's
   * transcript) reach it here, whichever composer they left: that one may have closed or been replaced since (desktop#1112).
   */
  show(key: string, composer: ShownComposer): () => void {
    const list = this.shown.get(key) ?? []
    list.push(composer)
    this.shown.set(key, list)
    return () => {
      const now = this.shown.get(key)
      if (!now) return
      const at = now.lastIndexOf(composer)
      if (at >= 0) now.splice(at, 1)
      if (!now.length) this.shown.delete(key)
    }
  }

  /**
   * A send that didn't go comes back to its chat's draft, never resent: into the composer showing that chat now, or kept
   * for it when none is. Something newer typed or kept there stays as it is, and the words follow it.
   */
  giveBack(key: string, draft: ComposerDraft): void {
    if (isEmptyDraft(draft)) return
    const composer = this.shown.get(key)?.at(-1)
    if (composer) composer.putBack(draft)
    else this.save(key, joinDrafts(this.drafts.get(key) ?? { text: '', attachments: [], replyTo: null }, draft))
  }

  /**
   * A New Chat got its id: its draft belongs to the chat now, and the New Chat's own key stays empty, so the tab's next
   * one starts blank (desktop#1130). Anything already kept for the chat follows the newer words here.
   */
  carry(from: string, to: string): ComposerDraft | null {
    if (from === to) return this.peek(to)
    const moved = this.drafts.get(from)
    this.drafts.delete(from)
    this.changed(from)
    if (moved) this.save(to, joinDrafts(moved, this.drafts.get(to) ?? { text: '', attachments: [], replyTo: null }))
    return this.peek(to)
  }

  /** Never stash a board action in a hidden draft or redirect it to another key. */
  insertGenuiDraft(key: string, words: string): boolean {
    if (!words.trim() || words.length > 256 * 1024) return false
    return this.shown.get(key)?.at(-1)?.insertGenuiDraft?.(words) === true
  }

  /** A dictation's words join its chat's draft: typed into the composer showing it, or added to the kept draft. */
  addWords(key: string, words: string): void {
    if (!words) return
    const composer = this.shown.get(key)?.at(-1)
    if (composer) return composer.typeIn(words)
    const kept = this.drafts.get(key) ?? { text: '', attachments: [], replyTo: null }
    this.save(key, { ...kept, text: kept.text ? `${kept.text} ${words}` : words })
  }

  /** Keeps a draft (an empty one drops what was kept). */
  save(key: string, draft: ComposerDraft): void {
    // A chat opened again puts its kept draft back as it was: nothing for the disk to write.
    if (!sameDraft(this.drafts.get(key), draft)) this.changed(key)
    this.drafts.delete(key)
    if (isEmptyDraft(draft) || this.capacity <= 0) return
    this.drafts.set(key, {
      ...draft,
      attachments: [...draft.attachments],
      ...(draft.references?.length ? { references: [...draft.references] } : {})
    })
    while (this.drafts.size > this.capacity) this.drafts.delete(this.drafts.keys().next().value as string)
  }

  peek(key: string): ComposerDraft | null {
    return this.drafts.get(key) ?? null
  }

  /** A host signed out: its drafts go. */
  dropHost(host: string): void {
    for (const key of [...this.drafts.keys()]) if (key.startsWith(`${host}\u0000`)) this.drafts.delete(key)
    for (const key of [...this.unsent]) if (key.startsWith(`${host}\u0000`)) this.unsent.delete(key)
    // Every window's drafts for it go, the ones only another window kept included.
    this.flush([{ kind: 'dropHost', host }])
  }

  /** Edit Connection moved a host to a new address: its drafts go with it. */
  moveHost(from: string, to: string): void {
    if (from === to) return
    // What this window changed goes under the old address first, so the move carries it.
    this.flush([{ kind: 'moveHost', from, to }])
    for (const [key, draft] of [...this.drafts]) {
      if (!key.startsWith(`${from}\u0000`)) continue
      this.drafts.delete(key)
      this.drafts.set(`${to}\u0000${key.slice(from.length + 1)}`, draft)
    }
    // A draft waiting to be sent again follows the host too, or the retry names the address the move already left and
    // the moved draft's file is lost at the next quit (desktop#1588).
    for (const key of [...this.unsent]) {
      if (!key.startsWith(`${from}\u0000`)) continue
      this.unsent.delete(key)
      this.unsent.add(`${to}\u0000${key.slice(from.length + 1)}`)
    }
  }

  get size(): number {
    return this.drafts.size
  }
}

/** The main process's list, when this window has one (not in tests, not in the website's demo). */
function mainProcessDisk(): DraftDisk | null {
  const api = (
    globalThis as {
      conduit?: { composerDrafts?: () => StoredDraftEntry[]; changeComposerDrafts?: (changes: DraftChange[]) => string[] | void }
    }
  ).conduit
  if (!api?.composerDrafts || !api.changeComposerDrafts) return null
  const read = api.composerDrafts
  const send = api.changeComposerDrafts
  return { read: () => read(), send: changes => send(changes) }
}

export const composerDrafts = new DraftStore(12, mainProcessDisk())

// A window closing or reloading sends its last keystrokes rather than wait out the second.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => composerDrafts.flush())
  window.addEventListener('beforeunload', () => composerDrafts.flush())
}
