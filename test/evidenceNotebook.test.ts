import { describe, expect, it } from 'vitest'
import { appendCitation, emptyNotebook, evidenceText, grouped, disagreement, isNotebookPath, maxCitations, maxText, notebookJson, readNotebook, type Citation } from '../src/renderer/src/state/evidenceNotebook'

const entry: Citation = { claim: 'The beta supports export.', stance: 'supports', source: 'https://source.example/spec', version: 'r3', locator: 'p. 4, §2', capturedAt: '2026-12-31T12:00:00.000Z', quote: 'Export is available.\n  The user chooses a directory.' }
const book = appendCitation(emptyNotebook, 'Review', entry)!
describe('portable evidence notebooks', () => {
  it('groups only identical claims and numbers evidence stably in insertion order', () => {
    const second = appendCitation(book, 'Review', {...entry, claim: 'Other claim', quote: 'Other'})!
    const third = appendCitation(second, 'Review', {...entry, version: 'r4', stance: 'challenges', quote: 'Export was withdrawn.'})!
    expect(readNotebook(notebookJson(third))).toEqual(third)
    const groups = grouped(third)
    expect(groups.size).toBe(2)
    expect(groups.get(entry.claim)!.map(x => x.ref)).toEqual([1,3])
    expect(disagreement(groups.get(entry.claim)!)).toBe(true)
    expect(disagreement(groups.get('Other claim')!)).toBe(false)
    const report = evidenceText(third)
    expect(report).toContain('Sources disagree.')
    for (const [i, e] of third.citations.entries()) {
      expect(report).toContain('[' + (i+1) + '] ' + e.stance + ' — ' + e.source)
      for(const field of [e.locator,e.version,e.capturedAt]) expect(report).toContain(field)
      for(const line of e.quote.split('\n')) expect(report).toContain('> '+line)
    }
  })
  it.each([
    { ...book, format: 'conduit.evidence/v2' }, { ...book, hiddenMetadata: 'unsupported' }, { ...book, citations: [] },
    { ...book, citations: [{...entry, stance: 'proven'}] }, { ...book, citations: [{...entry, extra: 1}] },
    { ...book, citations: [{...entry, capturedAt:'2026-02-31T12:00:00.000Z'}] },
    { ...book, citations: [{...entry, locator:''}] }, { ...book, citations: [{...entry, quote:' '} ] },
    { ...book, citations: [{...entry, source:'origin\nforged header'}] }, { ...book, citations: Array(maxCitations + 1).fill(entry) },
    { ...book, citations: [{...entry, quote:'x'.repeat(8001)}] }
  ])('rejects unsupported, lossy or malformed input', v => expect(readNotebook(JSON.stringify(v))).toBeNull())
  it('rejects metadata spoofing by controls, Unicode separators and bidi formatters without rewriting quotes', () => {
    const forbidden = ['\u0085', '\u2028', '\u2029', '\u061c', '\u200e', '\u200f', '\u202e', '\u2066', '\u2069', '\u200b', '\uFEFF', '\t', '\n']
    for (const char of forbidden) {
      expect(appendCitation(emptyNotebook, `Review${char}Other`, entry)).toBeNull()
      for (const field of ['claim','source','version','locator'] as const) {
        expect(appendCitation(emptyNotebook, 'Review', {...entry,[field]:`Good${char}Forged header`})).toBeNull()
      }
    }
    const quote = 'Original \u202e quoted \u2069 text.\n<img src="https://example.invalid">\n[2] Literal reference'
    const authored = appendCitation(emptyNotebook, 'Research', {...entry, quote})!
    expect(readNotebook(notebookJson(authored))?.citations[0].quote).toBe(quote)
    expect(evidenceText(authored)).toContain('> <img src="https://example.invalid">')
    expect(evidenceText(authored)).toContain('> [2] Literal reference')
    expect(evidenceText(authored)).toContain('> '+quote.split('\n')[0])
  })
  it('refuses plausible but truncated or oversized files and leaves the prior notebook untouched', () => {
    expect(readNotebook(notebookJson(book), true)).toBeNull()
    expect(readNotebook(notebookJson(book) + ' '.repeat(maxText))).toBeNull()
    expect(appendCitation(book,'',entry)).toBeNull()
    expect(book.citations).toHaveLength(1)
    expect(isNotebookPath('Thing.EVIDENCE.JSON')).toBe(true)
    expect(isNotebookPath('Thing.evidence.json.bak')).toBe(false)
  })
})
