import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GuestTranscript, isClosed } from '../src/shared/guestTranscript'

// The same cases as Conduit on iPhone's ConduitTests/GuestAccessTests+Transcript.swift.
const vectors = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'guest_vectors.json'), 'utf8')) as {
  done_parts: { name: string; text: { pattern: string; count: number }; usage: unknown; first_n: number; text_sha256: string; parts: Record<string, unknown>[] }[]
  envelopes: { kind: string; body: Record<string, unknown> }[]
}
const TURN = 'turn_0000000a'
const stream = (n: number, text: string) => ({ turn: TURN, n, items: [{ t: 'delta', text }] })
const done = (n: number, text: string, part = 0, parts = 1) => ({ turn: TURN, n, part, parts, text })

describe('guest transcript', () => {
  it('batches place in order of n', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.stream', stream(0, 'Luca’s '))
    t.place('guest.stream', stream(1, 'has a table'))
    expect(t.text).toBe('Luca’s has a table')
    expect(t.lastContiguousN).toBe(1)
    expect(t.state).toEqual({ kind: 'arriving' })
  })

  it('a gap holds later text and asks for sync', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.stream', stream(0, 'one '))
    t.place('guest.stream', stream(2, 'three'))
    expect(t.text).toBe('one ')
    expect(t.hasGap).toBe(true)
    expect(t.needsSync(100, 100)).toBe(true)
    t.place('guest.stream', stream(1, 'two '))
    expect(t.text).toBe('one two three')
    expect(t.needsSync(100, 100)).toBe(false)
  })

  it('a duplicate batch is placed once', () => {
    const t = new GuestTranscript(TURN)
    expect(t.place('guest.stream', stream(0, 'Hi'))).toBe(true)
    expect(t.place('guest.stream', stream(0, 'Hi'))).toBe(false)
    expect(t.text).toBe('Hi')
    expect(t.place('guest.stream', { ...stream(1, 'x'), turn: 'turn_other0' })).toBe(false)
  })

  it('done parts out of order replace streamed text', () => {
    expect(vectors.done_parts.length).toBeGreaterThan(1)
    for (const vector of vectors.done_parts) {
      const text = vector.text.pattern.repeat(vector.text.count)
      expect(createHash('sha256').update(text).digest('hex'), vector.name).toBe(vector.text_sha256)
      let bytes = Buffer.from(text, 'utf8')
      const bodies = vector.parts.map((part) => {
        const count = part.text_utf8_bytes as number
        const chunk = bytes.subarray(0, count).toString('utf8')
        bytes = bytes.subarray(count)
        const { text_utf8_bytes: _a, text_sha256: _b, ...rest } = part
        return { ...rest, text: chunk, turn: TURN }
      })
      const t = new GuestTranscript(TURN)
      if (vector.first_n > 0) t.place('guest.stream', stream(0, 'streamed, and different'))
      for (const body of [...bodies].reverse()) {
        expect(isClosed(t.state), vector.name).toBe(false)
        t.place('guest.done', body)
      }
      expect(t.text, vector.name).toBe(text)
      expect(t.state, vector.name).toEqual({ kind: 'done', usage: vector.usage })
    }
  })

  it('a done ahead of arrived shows the done text without sync', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.stream', stream(0, 'Book'))
    t.place('guest.done', done(4, 'Booked for four at 7.'))
    expect(t.text).toBe('Booked for four at 7.')
    expect(t.state).toEqual({ kind: 'done', usage: null })
    expect(t.needsSync(100, 40)).toBe(false)
  })

  it('an unfinished done asks for sync', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.done', done(3, 'second half', 1, 2))
    expect(isClosed(t.state)).toBe(false)
    expect(t.needsSync(100, 100)).toBe(true)
  })

  it('lost lists tools in three states', () => {
    const failed = vectors.envelopes.find((e) => e.kind === 'guest.failed')!.body
    const t = new GuestTranscript(failed.turn as string)
    t.place('guest.failed', failed)
    expect(t.state).toEqual({ kind: 'lost', tools: [{ name: 'web_search', state: 'done' }, { name: 'book_table', state: 'unknown' }, { name: 'send_message', state: 'failed' }] })
  })

  it('failed with tools on any code', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.failed', { turn: TURN, n: 0, code: 'stopped', tools: [{ name: 'book_table', state: 'unknown' }] })
    expect(t.state).toEqual({ kind: 'failed', code: 'stopped', tools: [{ name: 'book_table', state: 'unknown' }] })
    const plain = new GuestTranscript(TURN)
    plain.place('guest.failed', { turn: TURN, n: 0, code: 'turn_failed' })
    expect(plain.state).toEqual({ kind: 'failed', code: 'turn_failed', tools: null })
  })

  it('silence for 20 s asks for sync', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.stream', stream(0, 'Hi'))
    expect(t.needsSync(119, 100)).toBe(false)
    expect(t.needsSync(120, 100)).toBe(true)
  })

  it('prompt is held until answered', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.prompt', { turn: TURN, n: 0, prompt: 'run_1:approval', kind: 'approval', text: 'Book a table?', choices: ['once', 'always', 'deny'] })
    expect(t.openPrompt?.id).toBe('run_1:approval')
    expect(t.openPrompt?.choices).toEqual(['once', 'always', 'deny'])
    expect(t.needsSync(220, 100)).toBe(false)
    t.answered('run_1:approval', 'once')
    expect(t.openPrompt).toBeNull()
  })

  it('tool steps follow their states', () => {
    const t = new GuestTranscript(TURN)
    t.place('guest.stream', { turn: TURN, n: 0, items: [
      { t: 'tool', name: 'web_search', state: 'started' }, { t: 'tool', name: 'web_search', state: 'completed' },
      { t: 'tool', name: 'book_table', state: 'started' },
    ] })
    expect(t.tools).toEqual([{ name: 'web_search', state: 'completed' }, { name: 'book_table', state: 'started' }])
  })
})
