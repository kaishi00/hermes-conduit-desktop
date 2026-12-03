import { describe, expect, it } from 'vitest'
import { cleaned, explainQuestion, isDistinct, isQuestion, lastRun, question, runKey, sideQuestionAnswer, words } from '../src/renderer/src/state/stepSummaries'
import type { TranscriptItem, ToolItem } from '../src/renderer/src/state/transcript'

const tool = (toolId: string, extra: Partial<ToolItem> = {}): ToolItem => ({ kind: 'tool', key: toolId, toolId, name: 'terminal', status: 'done', ...extra })
const user: TranscriptItem = { kind: 'user', key: 'u', text: 'hi' } as TranscriptItem
const reply: TranscriptItem = { kind: 'assistant', key: 'r', text: 'ok', streaming: false } as TranscriptItem

describe('step summaries', () => {
  it('keys a run by its first distinct tool call', () => {
    expect(isDistinct('call_abcdef123456')).toBe(true)
    expect(isDistinct('functions.web_search:0')).toBe(false)
    expect(runKey([tool('call_abcdef123456'), tool('call_x')])).toBe('call_abcdef123456')
    expect(runKey([tool('short')])).toBeNull()
  })
  it('finds the last finished run after your last message', () => {
    expect(lastRun([user, tool('call_aaaaaaaaaaaa'), tool('call_bbbbbbbbbbbb'), reply])).toHaveLength(2)
    expect(lastRun([tool('call_aaaaaaaaaaaa'), tool('call_bbbbbbbbbbbb'), user, reply])).toBeNull()
    expect(lastRun([user, tool('call_aaaaaaaaaaaa'), tool('call_bbbbbbbbbbbb', { status: 'running' })])).toBeNull()
    expect(lastRun([user, tool('call_aaaaaaaaaaaa'), reply])).toBeNull()
  })
  it('asks the phone question word for word', () => {
    const q = question('German', words(3))
    expect(q.startsWith("Look back at the tool calls you made just before your last reply. Only the calls since the user's last message")).toBe(true)
    expect(q).toContain('In German, tell the user, looking back')
    expect(q).toContain('at most 18 words')
    expect(q.endsWith('Reply with the paragraph only.')).toBe(true)
    expect(q).toContain('what those steps did and what each one was for')
    // Anthropic's models read "train of thought" as a request for their hidden reasoning.
    expect(q.toLowerCase()).not.toContain('train of thought')
    expect(q.toLowerCase()).not.toContain('reasoning')
    expect(isQuestion(q)).toBe(true)
    expect(isQuestion(q.replace('first person', 'third person'))).toBe(false)
  })
  it('repeats the language at the end, and still hides the question without it', () => {
    const pin = 'Write it in German only, whatever language the chat, the steps or their results are in. '
    const q = question('German', 18)
    expect(q.endsWith(`${pin}Reply with the paragraph only.`)).toBe(true)
    expect(explainQuestion('German', 36, [tool('call_aaaaaaaaaaaa')]).endsWith(`${pin}Reply with the paragraph only.`)).toBe(true)
    const unpinned = q.replace(pin, '')
    expect(unpinned).not.toBe(q)
    expect(isQuestion(unpinned)).toBe(true)
  })
  it('still hides the question a device before 2.5 asks', () => {
    const before =
      "Look back at the tool calls you made just before your last reply. Only the calls since the user's last message: earlier turns are context, not part of this story. " +
      'In German, tell the user, looking back, the train of thought that led you through them: ' +
      'what you set out to find, why each step came next, and how what you learned changed your course. ' +
      'Tell it as one coherent story of intentions, not a report of outcomes: your reply already gives the results, ' +
      'so mention a result only where it changed what you did next. ' +
      'Name the real things you were after (the question, file, page or command), never the tool names: ' +
      'not "I ran the terminal and used search", but "I first wanted to know whether the sandbox was fresh, so…". ' +
      'One natural, flowing paragraph of at most 18 words, first person, past tense: ' +
      'no list, headings or preamble, and nothing about how many calls there were. ' +
      "It labels those steps, folded, in the user's chat app. " +
      'Reply with the paragraph only.'
    expect(isQuestion(before)).toBe(true)
    expect(isQuestion(before.replace('first person', 'third person'))).toBe(false)
  })
  it('lists the calls it explains', () => {
    const q = explainQuestion('English', 36, [tool('call_aaaaaaaaaaaa', { args: '{"command": "ls"}', result: 'a  b' })])
    expect(q).toContain('1. terminal {"command": "ls"}\n   → a b')
  })
  it('cleans the answer to one paragraph', () => {
    expect(cleaned('- **First** I looked\n- then I read it')).toBe('First I looked then I read it')
    expect(cleaned('"Quoted."')).toBe('Quoted.')
    expect(cleaned('Error: nope')).toBeNull()
    expect(sideQuestionAnswer({ ok: true, text: ' ' })).toBeNull()
    expect(sideQuestionAnswer({ ok: true, text: 'Fine' })).toBe('Fine')
  })
})
