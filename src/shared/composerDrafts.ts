/**
 * The composer's drafts as the main process keeps them across a quit (issue 4311, the phone's ComposerDraftStore):
 * every window sends its changes, the main process holds one merged list of the 12 most recently left drafts, and a
 * window that opens takes that list. A file's bytes travel once, the first time a draft holding it is sent; after that
 * the draft names it by id and the main process keeps its copy on disk.
 */

/** How many drafts outlive a quit, as many as the composer keeps (the phone's capacity). */
export const DRAFTS_KEPT = 12

export interface StoredAttachment {
  id: string
  name: string
  kind: 'image' | 'file'
  mime: string
  size: number
  /** The bytes, base64: sent the first time, and given back when a window opens. */
  base64?: string
  pastedText?: string
}

export interface StoredReference {
  id: string
  path: string
  name: string
  kind: 'file' | 'image' | 'folder'
  profile?: string
}

export interface StoredDraft {
  text: string
  attachments: StoredAttachment[]
  references?: StoredReference[]
  replyTo: { author: string; text: string } | null
}

export interface StoredDraftEntry {
  key: string
  draft: StoredDraft
}

export type DraftChange =
  | { kind: 'set'; key: string; draft: StoredDraft }
  | { kind: 'drop'; key: string }
  /** Signing out of a host: its drafts go, the ones another window kept included. */
  | { kind: 'dropHost'; host: string }
  /** Edit Connection moved a host to a new address. */
  | { kind: 'moveHost'; from: string; to: string }

type Row = Record<string, unknown>
const obj = (value: unknown): Row | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null)
const str = (value: unknown): value is string => typeof value === 'string'

function cleanAttachment(raw: unknown): StoredAttachment | null {
  const a = obj(raw)
  if (!a || !str(a.id) || !a.id || !str(a.name) || (a.kind !== 'image' && a.kind !== 'file') || !str(a.mime) || typeof a.size !== 'number') return null
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    mime: a.mime,
    size: a.size,
    ...(str(a.base64) ? { base64: a.base64 } : {}),
    ...(str(a.pastedText) ? { pastedText: a.pastedText } : {})
  }
}

function cleanReference(raw: unknown): StoredReference | null {
  const r = obj(raw)
  if (!r || !str(r.id) || !str(r.path) || !str(r.name) || (r.kind !== 'file' && r.kind !== 'image' && r.kind !== 'folder')) return null
  return { id: r.id, path: r.path, name: r.name, kind: r.kind, ...(str(r.profile) ? { profile: r.profile } : {}) }
}

/** A draft as sent or read back; null when it isn't one. */
export function cleanDraft(raw: unknown): StoredDraft | null {
  const d = obj(raw)
  if (!d || !str(d.text) || !Array.isArray(d.attachments)) return null
  const reply = obj(d.replyTo)
  const references = Array.isArray(d.references) ? d.references.map(cleanReference).filter((r): r is StoredReference => !!r) : []
  return {
    text: d.text,
    attachments: d.attachments.map(cleanAttachment).filter((a): a is StoredAttachment => !!a),
    ...(references.length ? { references } : {}),
    replyTo: reply && str(reply.author) && str(reply.text) ? { author: reply.author, text: reply.text } : null
  }
}

export const isEmptyStoredDraft = (draft: StoredDraft) => !draft.text && !draft.attachments.length && !draft.references?.length && !draft.replyTo

/** A window's changes; anything that isn't one is left out. */
export function cleanChanges(raw: unknown): DraftChange[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((value): DraftChange[] => {
    const c = obj(value)
    if (!c) return []
    // A key is one a draft can be kept under: an empty one names none, so it's refused here as an empty host is.
    if (c.kind === 'set' && str(c.key) && c.key) {
      const draft = cleanDraft(c.draft)
      return draft ? [{ kind: 'set', key: c.key, draft }] : []
    }
    if (c.kind === 'drop' && str(c.key) && c.key) return [{ kind: 'drop', key: c.key }]
    if (c.kind === 'dropHost' && str(c.host) && c.host) return [{ kind: 'dropHost', host: c.host }]
    if (c.kind === 'moveHost' && str(c.from) && str(c.to) && c.from && c.to) return [{ kind: 'moveHost', from: c.from, to: c.to }]
    return []
  })
}
