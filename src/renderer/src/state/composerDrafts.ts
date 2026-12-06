import type { StagedAttachment } from './attachments'
import type { ReplyReference } from './quote'
import type { WorkspaceReference } from './workspaceReferences'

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
export const sameDraftTab = (a: string, b: string) => a !== b && a.slice(a.lastIndexOf('\u0000')) === b.slice(b.lastIndexOf('\u0000'))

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
}

/** The phone's ComposerDraftStore: the 12 most recently left drafts, in memory, newest last. */
export class DraftStore {
  private drafts = new Map<string, ComposerDraft>()
  /** The composers showing each draft now, newest last: words on their way back go to the one on screen, not the one they left. */
  private shown = new Map<string, ShownComposer[]>()
  constructor(private capacity = 12) {}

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
    if (moved) this.save(to, joinDrafts(moved, this.drafts.get(to) ?? { text: '', attachments: [], replyTo: null }))
    return this.peek(to)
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
  }

  /** Edit Connection moved a host to a new address: its drafts go with it. */
  moveHost(from: string, to: string): void {
    if (from === to) return
    for (const [key, draft] of [...this.drafts]) {
      if (!key.startsWith(`${from}\u0000`)) continue
      this.drafts.delete(key)
      this.drafts.set(`${to}\u0000${key.slice(from.length + 1)}`, draft)
    }
  }

  get size(): number {
    return this.drafts.size
  }
}

export const composerDrafts = new DraftStore()
