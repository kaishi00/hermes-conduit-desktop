import { describe, expect, it } from 'vitest'
import type { ChatMarks } from '../src/renderer/src/state/chatMarks'
import { isUnread } from '../src/renderer/src/state/chatMarks'
import type { ChatRow } from '../src/renderer/src/state/chats'
import { hiddenRowCandidates, lastVisiblePath, parseLastVisible, readHiddenOnly } from '../src/renderer/src/state/hiddenRows'

const row = (id: string, activeAt: number, extra: Partial<ChatRow> = {}): ChatRow => ({ id, title: id, activeAt, pinned: false, ...extra })
const marks = (seen: Record<string, number>, unread: string[] = []): ChatMarks => ({ stars: [], seen, baseline: 0, unread })

describe('hidden rows (hermes-conduit#3594)', () => {
  it('reads a chat that only got rows it does not show since it was seen', () => {
    const bot = row('bot', 200_000)
    const before = marks({ 'default\tbot': 100_000 })
    expect(isUnread(before, bot)).toBe(true)
    expect(hiddenRowCandidates(before, [bot])).toEqual([bot])
    // The newest shown row landed at 90 s, before the chat was seen at 100 s.
    const after = readHiddenOnly(before, [bot], { bot: 90 })
    expect(after.seen['default\tbot']).toBe(200_000)
    expect(isUnread(after, bot)).toBe(false)
    // Hermes' own flag moved with the activity too: still read here.
    expect(isUnread(after, { ...bot, unread: true, readAt: 50_000 })).toBe(false)
  })

  it('keeps a chat unread when a shown row is newer, and leaves marks alone', () => {
    const bot = row('bot', 200_000)
    const before = marks({ 'default\tbot': 100_000 })
    expect(readHiddenOnly(before, [bot], { bot: 150 })).toBe(before)
    const marked = marks({ 'default\tbot': 100_000 }, ['default\tbot'])
    expect(hiddenRowCandidates(marked, [bot])).toEqual([])
    expect(readHiddenOnly(marked, [bot], { bot: null })).toBe(marked)
    // Marked unread on another device: Hermes' watermark 0.
    const elsewhere = { ...bot, unread: true, readAt: 0 }
    expect(hiddenRowCandidates(before, [elsewhere])).toEqual([])
    expect(readHiddenOnly(before, [elsewhere], { bot: null })).toBe(before)
  })

  it('reads a chat that shows no row at all, and skips chats it was not told about', () => {
    const before = marks({ 'work\tquiet': 10_000 })
    const quiet = row('quiet', 20_000, { profile: 'work' })
    const after = readHiddenOnly(before, [quiet, row('other', 30_000)], { quiet: null })
    expect(after.seen).toEqual({ 'work\tquiet': 20_000 })
  })

  it('parses the reply and names the profile', () => {
    expect(parseLastVisible({ ok: true, sessions: { a: 12.5, b: null, c: 'x' } })).toEqual({ a: 12.5, b: null })
    expect(parseLastVisible({ ok: false })).toBeNull()
    expect(lastVisiblePath('default')).toBe('/api/plugins/conduit_push/sessions/last-visible')
    expect(lastVisiblePath('work bot')).toBe('/api/plugins/conduit_push/sessions/last-visible?profile=work%20bot')
  })

  it("counts a read on another device as the last look", () => {
    const bot = row('bot', 200_000, { readAt: 150_000 })
    const before = marks({ 'default\tbot': 100_000 })
    // Shown at 120 s: after the look here, before the read on the phone.
    expect(readHiddenOnly(before, [bot], { bot: 120 }).seen['default\tbot']).toBe(200_000)
  })
})
