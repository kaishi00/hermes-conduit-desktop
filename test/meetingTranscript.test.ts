import { describe, expect, it } from 'vitest'
import { MAX_CUES, MAX_TRANSCRIPT_BYTES, parseMeetingTranscript } from '../src/renderer/src/state/meetingTranscript'
const cue = (text: string, stamp = '00:01.000 --> 00:02.000') => stamp + '\n' + text
const file = (...blocks: string[]) => 'WEBVTT\n\n' + blocks.join('\n\n')
describe('local meeting transcript', () => {
  it('preserves speaker, source times, unguessed ownership and exact words including line breaks', () => {
    const input = '\uFEFF' + file('NOTE private remark omitted', 'label\n' + cue('<v Ada>Decision: <b>use A</b> &amp; B.\nNext line.</v>'), cue('No speaker label.'), cue('<v Jo>[Action item] Ask who owns this.')).replaceAll('\n', '\r\n')
    expect(parseMeetingTranscript(input)).toEqual([
      { id: 1, start: '00:01.000', end: '00:02.000', speaker: 'Ada', quote: 'Decision: use A & B.\nNext line.', suggestion: 'decision' },
      { id: 2, start: '00:01.000', end: '00:02.000', speaker: null, quote: 'No speaker label.', suggestion: null },
      { id: 3, start: '00:01.000', end: '00:02.000', speaker: 'Jo', quote: '[Action item] Ask who owns this.', suggestion: 'action' }
    ])
  })
  it('supports hours, cue settings, class tags, comment blocks and escaped literal angle brackets', () => {
    expect(parseMeetingTranscript(file('STYLE\n::cue {color:red}', 'REGION\nid:test', cue('<v.color A &amp; B><c.hot>3 &lt; 4</c></v>', '10:22:13.001 --> 10:22:14.200 align:start')))?.[0]).toMatchObject({ quote: '3 < 4', start: '10:22:13.001', speaker: 'A & B' })
  })
  it('does not classify speculative or ordinary sentences as confirmed actions', () => {
    expect(parseMeetingTranscript(file(cue('Should we make a decision?'), cue('Maybe I will send it.'), cue('No action: nothing to do.')))?.map(c => c.suggestion)).toEqual([null,null,null])
  })
  it.each([
    ['wrong format','hello'], ['empty',file()], ['missing cue body',file('00:01.000 --> 00:02.000')], ['invalid time', file(cue('words','00:75.000 --> 00:77.000'))],
    ['reversed time',file(cue('words','00:03.001 --> 00:03.000'))], ['zero duration',file(cue('words','00:03.000 --> 00:03.000'))],
    ['mixed speakers',file(cue('<v Ada>Go.</v> <v Bea>Wait.</v>'))], ['blank speaker',file(cue('<v  >Go.'))], ['direction override in speaker',file(cue('<v Jo\u202eAdmin>Go.'))], ['escaped direction marker in speaker',file(cue('<v Jo&rlm;Admin>Go.'))], ['source line separator',file(cue('<v Jo\u2028Admin>Go.'))], ['unsupported markup',file(cue('<ruby>bad attribution</ruby>'))],
    ['too long cue',file(cue('z'.repeat(8193)))], ['oversize file', 'z'.repeat(MAX_TRANSCRIPT_BYTES + 1)], ['too many cues',file(...Array(MAX_CUES+1).fill(cue('x')))],
    ['broken later cue',file(cue('one'), 'broken')], ['reordered times',file(cue('one'),cue('two','00:00.000 --> 00:01.000'))], ['binary',file(cue('x\u0000y'))]
  ])('rejects %s without partial output', (_, value) => expect(parseMeetingTranscript(value!)).toBeNull())
})
