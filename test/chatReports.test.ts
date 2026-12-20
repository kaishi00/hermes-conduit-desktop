import { describe, expect, it } from 'vitest'
import {
  ChatReportTracker,
  MAX_REPORT_CHARACTERS,
  clipReport,
  reportPrompt,
  type ReportItemLike
} from '../src/renderer/src/state/chatReports'

const user = (key: string, text = 'do it'): ReportItemLike => ({ kind: 'user', key, text })
const assistant = (key: string, text: string, extra: Partial<ReportItemLike> = {}): ReportItemLike => ({
  kind: 'assistant',
  key,
  text,
  streaming: false,
  ...extra
})

describe('a Bot Chat’s hidden-turn reports during a call', () => {
  it('does not speak old history at the call’s start', () => {
    const tracker = new ChatReportTracker([user('u1'), assistant('a1', 'Earlier work report')])
    // The old reply stays out even if the transcript is fed again, and a new hidden reply after the call starts is spoken.
    expect(tracker.push([user('u1'), assistant('a1', 'Earlier work report')])).toEqual([])
    expect(tracker.push([user('u1'), assistant('a1', 'Earlier work report'), assistant('a2', 'W3 finished.')])).toEqual([
      { id: 'a2', text: 'W3 finished.' }
    ])
  })

  it('speaks a hidden-turn report once, waiting until it settles and deduping repeats', () => {
    const tracker = new ChatReportTracker()
    expect(tracker.push([assistant('a1', 'Still coming', { streaming: true })])).toEqual([])
    expect(tracker.push([assistant('a1', 'W3 finished.')])).toEqual([{ id: 'a1', text: 'W3 finished.' }])
    expect(tracker.push([assistant('a1', 'W3 finished.')])).toEqual([])
    expect(tracker.push([assistant('a1', 'W3 finished.'), assistant('a2', 'W3 finished.')])).toEqual([])
  })

  it('skips replies to messages the user typed or the call sent', () => {
    const tracker = new ChatReportTracker()
    expect(tracker.push([user('u1', 'the call request'), assistant('a1', 'Answer to the call')])).toEqual([])
    expect(tracker.push([user('u1', 'the call request'), assistant('a1', 'Answer to the call'), user('u2', 'typed'), assistant('a2', 'Answer to typed')])).toEqual([])
    // The next hidden turn after those replies is still spoken.
    expect(tracker.push([user('u1', 'x'), assistant('a1', 'y'), user('u2', 'typed'), assistant('a2', 'z'), assistant('a3', 'W4 done.')])).toEqual([
      { id: 'a3', text: 'W4 done.' }
    ])
  })

  it('handles a reply that was streaming and then settles after a user turn', () => {
    const tracker = new ChatReportTracker()
    expect(tracker.push([user('u1', 'typed'), assistant('a1', 'partial', { streaming: true })])).toEqual([])
    expect(tracker.push([user('u1', 'typed'), assistant('a1', 'answer')])).toEqual([])
    expect(tracker.push([user('u1', 'typed'), assistant('a1', 'answer'), assistant('a2', 'Hidden done.')])).toEqual([
      { id: 'a2', text: 'Hidden done.' }
    ])
  })

  it('dedupes a report whose key changes after a reconnect', () => {
    const tracker = new ChatReportTracker()
    expect(tracker.push([assistant('a1', 'W5 reported.')])).toEqual([{ id: 'a1', text: 'W5 reported.' }])
    expect(tracker.push([assistant('row-9', 'W5 reported.')])).toEqual([])
  })

  it('clips long reports and builds the relay prompt', () => {
    const long = 'x'.repeat(MAX_REPORT_CHARACTERS + 50)
    expect(clipReport(long)).toHaveLength(MAX_REPORT_CHARACTERS)
    expect(clipReport(long).endsWith('…')).toBe(true)
    const tracker = new ChatReportTracker()
    const reports = tracker.push([assistant('a1', long)])
    expect(reports[0]!.text).toHaveLength(MAX_REPORT_CHARACTERS)
    expect(reportPrompt(reports[0]!)).toContain('Tell the user in a line or two')
    expect(reportPrompt(reports[0]!)).toContain(reports[0]!.text)
  })
})
