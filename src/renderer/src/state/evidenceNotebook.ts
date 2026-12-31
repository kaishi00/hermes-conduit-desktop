/** A portable, local notebook. Evidence is supplied by the author, never fetched or verified by opening a file. */
export type Stance = 'supports' | 'challenges'
export interface Citation {
  claim: string
  stance: Stance
  source: string
  version: string
  locator: string
  capturedAt: string
  quote: string
}
export interface Notebook { format: 'conduit.evidence/v1'; title: string; citations: Citation[] }
export const emptyNotebook: Notebook = { format: 'conduit.evidence/v1', title: '', citations: [] }
export const maxCitations = 160
export const maxText = 256 * 1024
export const isNotebookPath = (path: string) => /\.evidence\.json$/i.test(path)
const fields = ['claim', 'stance', 'source', 'version', 'locator', 'capturedAt', 'quote'] as const
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
// Labels are printed outside the quote prefix in the text report. Reject Unicode
// controls/formatters (including bidi overrides and isolates) and line/paragraph
// separators there so metadata cannot rearrange or impersonate another record.
const metadataControl = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const word = (v: unknown, max: number, multiline = false): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v) && (multiline || !metadataControl.test(v))
function validCitation(v: unknown): v is Citation {
  if (!object(v) || !only(v, fields) || !word(v.claim, 480) || !word(v.source, 2048) || !word(v.version, 240) || !word(v.locator, 480) || !word(v.quote, 8000, true)) return false
  if (v.stance !== 'supports' && v.stance !== 'challenges') return false
  if (typeof v.capturedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.capturedAt)) return false
  const date = new Date(v.capturedAt)
  return Number.isFinite(date.getTime()) && date.toISOString() === v.capturedAt
}
export function readNotebook(text: string, truncated = false): Notebook | null {
  if (truncated || text.length > maxText) return null
  try {
    const v: unknown = JSON.parse(text)
    if (!object(v) || !only(v, ['format', 'title', 'citations']) || v.format !== emptyNotebook.format || !word(v.title, 180) ||
      !Array.isArray(v.citations) || !v.citations.length || v.citations.length > maxCitations || !v.citations.every(validCitation)) return null
    return { format: emptyNotebook.format, title: v.title, citations: v.citations }
  } catch { return null }
}
export const notebookJson = (book: Notebook) => JSON.stringify(book, null, 2) + '\n'
export function appendCitation(book: Notebook, title: string, entry: Citation): Notebook | null {
  const copy = { ...book, title, citations: [...book.citations, entry] }
  return readNotebook(notebookJson(copy))
}
export function grouped(book: Notebook) {
  const claims = new Map<string, { entry: Citation; ref: number }[]>()
  book.citations.forEach((entry, i) => {
    const rows = claims.get(entry.claim) ?? []
    rows.push({ entry, ref: i + 1 })
    claims.set(entry.claim, rows)
  })
  return claims
}
export const disagreement = (rows: { entry: Citation }[]) => rows.some(r => r.entry.stance === 'supports') && rows.some(r => r.entry.stance === 'challenges')
/** Plain .txt by design: none of the authored source material is executable markup or a fetched link. */
export function evidenceText(book: Notebook): string {
  const lines = [book.title, '', 'Evidence recorded by the author; sources have not been fetched or independently verified.', '']
  for (const [claim, rows] of grouped(book)) {
    lines.push(claim, ...(disagreement(rows) ? ['Sources disagree.'] : []))
    for (const { entry, ref } of rows) lines.push('[' + ref + '] ' + entry.stance + ' — ' + entry.source, 'Version: ' + entry.version + ' | Location: ' + entry.locator + ' | Captured: ' + entry.capturedAt, ...entry.quote.split(/\r\n?|\n/).map(s => '> ' + s), '')
  }
  return lines.join('\n')
}
