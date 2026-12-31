// A local, read-only subset of WebVTT; reject unsupported input rather than inventing a speaker or silently dropping a cue.
export const MAX_TRANSCRIPT_BYTES = 1_000_000
export const MAX_CUES = 2000
// Source metadata must not reorder, conceal or create lines in the attribution shown or copied. The quote itself stays literal.
export const isSourceLabel = (label: string) => !!label.trim() && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u206f]/.test(label)
export type NoteKind = 'decision' | 'action' | 'note'
export type Cue = { id: number; start: string; end: string; speaker: string | null; quote: string; suggestion: NoteKind | null }

const timing = /^((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})[ \t]+-->[ \t]+((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})(?:[ \t]+[^\n]+)?$/
function millis(stamp: string): number {
  const [time, fraction] = stamp.split('.')
  return time!.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000 + Number(fraction)
}
const entities: Record<string,string> = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' }
const decode = (s: string) => s.replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, name: string) => entities[name]!)
export function parseMeetingTranscript(input: string): Cue[] | null {
  if (input.length >= MAX_TRANSCRIPT_BYTES || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input)) return null
  const blocks = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd().split(/\n(?:[ \t]*\n)+/)
  const header = blocks.shift()
  if (!header || !/^WEBVTT(?:[ \t][^\n]*)?(?:\n[^\n]+)*$/.test(header) || header.includes('-->')) return null
  const cues: Cue[] = []
  let previous = -1
  for (const block of blocks) {
    // Neither cue IDs nor non-cue blocks are transcript words.
    if (/^(?:NOTE(?:[ \t\n]|$)|STYLE(?:\n|$)|REGION(?:\n|$))/.test(block)) continue
    const lines = block.split('\n')
    if (!lines[0]?.includes('-->')) lines.shift()
    const times = timing.exec(lines.shift() ?? '')
    if (!times || !lines.length || cues.length >= MAX_CUES) return null
    const start = times[1]!, end = times[2]!
    const at = millis(start)
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(millis(end)) || millis(end) <= at || at < previous) return null
    previous = at
    const payload = lines.join('\n').trim()
    // Multiple speakers in a cue must never be attributed to the first person.
    const voice = /^<v(?:\.[^\s.<>]+)*[ \t]+([^<>\n]+)>([\s\S]*)$/i.exec(payload)
    const speaker = voice ? decode(voice[1]!.trim()) : null
    let words = voice ? voice[2]!.replace(/<\/v>\s*$/i, '') : payload
    // Presentation tags affect neither the words nor the attribution. Other markup (including inline voice changes) isn't supported.
    words = words.replace(/<\/?(?:b|i|u)>|<c(?:\.[^\s.<>]+)*>|<\/c>/gi, '')
    if (/[<>]/.test(words) || (speaker !== null && (!isSourceLabel(speaker) || speaker.length > 160))) return null
    const quote = decode(words.trim())
    if (!quote || quote.length > 8192) return null
    const suggestion = /^(?:decision\s*:|\[decision\])/i.test(quote) ? 'decision'
      : /^(?:action(?: item)?\s*:|\[action(?: item)?\])/i.test(quote) ? 'action' : null
    cues.push({ id: cues.length + 1, start, end, speaker, quote, suggestion })
  }
  return cues.length ? cues : null
}
