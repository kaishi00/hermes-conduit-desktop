// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { renderHook, settle } from './hookHarness'
import type { Bot } from '../src/renderer/src/state/bots'
import type { ChatRow } from '../src/renderer/src/state/chats'
import {
  botsWithLatestPreviews,
  latestPreviewPath,
  parseLatestPreviews,
  previewAsks,
  previewKey,
  useLatestPreviews,
  withLatestPreviews,
  type PreviewAsk
} from '../src/renderer/src/state/latestPreviews'

const row = (id: string, extra: Partial<ChatRow> = {}): ChatRow => ({ id, title: id, preview: 'the first prompt', pinned: false, ...extra })
const bot = (name: string, botChatId?: string): Bot =>
  ({ name, title: name, pinned: false, hidden: false, isDefault: false, hasAvatar: false, face: 0, botChatId, lastLine: 'the first prompt', meta: {} }) as Bot

describe('chat list previews (hermes-conduit#3717)', () => {
  it('parses the answer per chat and leaves out what it cannot read', () => {
    expect(parseLatestPreviews({ ok: true, sessions: {
      a: { role: 'assistant', text: 'Here is the plan.', at: 9 },
      b: { role: 'user', text: 'what about Friday?' },
      c: null,
      d: 'odd'
    } })).toEqual({ a: { fromUser: false, text: 'Here is the plan.' }, b: { fromUser: true, text: 'what about Friday?' }, c: null })
    expect(parseLatestPreviews({ ok: false })).toBeNull()
    expect(latestPreviewPath('work')).toBe('/api/plugins/conduit_push/sessions/latest-preview?profile=work')
    expect(latestPreviewPath('default')).toBe('/api/plugins/conduit_push/sessions/latest-preview')
  })

  it('shows the newest message under the title, yours as "You:", and keeps the first prompt without one', () => {
    const rows = [row('a'), row('b', { profile: 'work' }), row('c'), row('d')]
    const latest = {
      [previewKey(undefined, 'a')]: { fromUser: false, text: '**Done**, the build is green.' },
      [previewKey('work', 'b')]: { fromUser: true, text: 'what about\nFriday?' },
      [previewKey(undefined, 'c')]: null
    }
    expect(withLatestPreviews(rows, latest).map(r => r.preview)).toEqual([
      'Done, the build is green.', 'You: what about Friday?', 'the first prompt', 'the first prompt'])
    // Nothing to change: the same rows, so nothing downstream redraws.
    expect(withLatestPreviews(rows, {})).toBe(rows)
  })

  it("gives a bot's line its Bot Chat's newest message", () => {
    const bots = [bot('furina', 'chat-tip'), bot('nahida')]
    const shown = botsWithLatestPreviews(bots, { [previewKey('furina', 'chat-tip')]: { fromUser: false, text: 'The seedlings are labeled.' } })
    expect(shown.map(b => b.lastLine)).toEqual(['The seedlings are labeled.', 'the first prompt'])
  })

  it("keeps a voice call's or job's own line and doesn't ask about it", () => {
    const call = row('call', { sourceKind: 'voice', preview: 'Gemini Live', voiceLine: true })
    const job = row('job', { sourceKind: 'voice_job', preview: 'From Morning call', voiceLine: true })
    const latest = { [previewKey(undefined, 'call')]: { fromUser: false, text: 'Bye!' }, [previewKey(undefined, 'job')]: { fromUser: false, text: 'Done.' } }
    expect(withLatestPreviews([call, job], latest).map(r => r.preview)).toEqual(['Gemini Live', 'From Morning call'])
    // A Classic voice chat has no line of voice's: it shows its newest message too.
    expect(previewAsks([call, job, row('chat'), row('classic', { sourceKind: 'voice' })], []).map(a => a.id)).toEqual(['chat', 'classic'])
  })

  it('asks about every listed chat and each Bot Chat once', () => {
    const asks = previewAsks([row('a', { messageCount: 3, activeAt: 10 }), row('chat-tip', { profile: 'furina' })], [bot('furina', 'chat-tip'), bot('nahida', 'n1')])
    expect(asks.map(a => [a.profile ?? 'default', a.id])).toEqual([['default', 'a'], ['furina', 'chat-tip'], ['nahida', 'n1']])
  })
})

type Props = { http: (method: 'POST', path: string, body?: unknown) => Promise<unknown>; asks: PreviewAsk[]; host: string }
const hook = (p: Props) => useLatestPreviews(p.http, true, p.asks, p.host)

describe('useLatestPreviews', () => {
  it('asks again only when a chat moves, by profile', async () => {
    const http = vi.fn(async (_method: 'POST', path: string) =>
      path.includes('profile=work') ? { ok: true, sessions: { b: { role: 'user', text: 'hi' } } } : { ok: true, sessions: { a: { role: 'assistant', text: 'Done.' } } })
    const asks = [{ id: 'a', stamp: '1' }, { id: 'b', profile: 'work', stamp: '1' }]
    const rendered = renderHook(hook, { http, asks, host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(2)
    expect(rendered.result()[previewKey(undefined, 'a')]).toEqual({ fromUser: false, text: 'Done.' })
    expect(rendered.result()[previewKey('work', 'b')]).toEqual({ fromUser: true, text: 'hi' })
    rendered.rerender({ http, asks: [...asks], host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(2)
    rendered.rerender({ http, asks: [{ id: 'a', stamp: '2' }, asks[1]!], host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(3)
  })

  it("lets an older ask's late answer give way to the newer one's", async () => {
    const answers: Array<(body: unknown) => void> = []
    const http = vi.fn(() => new Promise<unknown>(resolve => answers.push(resolve)))
    const rendered = renderHook(hook, { http, asks: [{ id: 'a', stamp: '1' }], host: 'h' })
    await settle()
    rendered.rerender({ http, asks: [{ id: 'a', stamp: '2' }], host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(2)
    answers[1]!({ ok: true, sessions: { a: { role: 'assistant', text: 'Newer.' } } })
    await settle()
    answers[0]!({ ok: true, sessions: { a: { role: 'assistant', text: 'Older.' } } })
    await settle()
    expect(rendered.result()[previewKey(undefined, 'a')]).toEqual({ fromUser: false, text: 'Newer.' })
  })

  it("keeps a newer ask's answer when an older one fails", async () => {
    const calls: Array<{ resolve: (body: unknown) => void; reject: (error: unknown) => void }> = []
    const http = vi.fn(() => new Promise<unknown>((resolve, reject) => calls.push({ resolve, reject })))
    const rendered = renderHook(hook, { http, asks: [{ id: 'a', stamp: '1' }], host: 'h' })
    await settle()
    rendered.rerender({ http, asks: [{ id: 'a', stamp: '2' }], host: 'h' })
    await settle()
    calls[0]!.reject(Object.assign(new Error('timeout'), { code: 504 }))
    await settle()
    calls[1]!.resolve({ ok: true, sessions: { a: { role: 'assistant', text: 'Newer.' } } })
    await settle()
    expect(rendered.result()[previewKey(undefined, 'a')]).toEqual({ fromUser: false, text: 'Newer.' })
  })

  it('stops asking a host without the route, and drops an answer from a dashboard left behind', async () => {
    const missing = vi.fn(async () => {
      throw Object.assign(new Error('not found'), { code: 404 })
    })
    const rendered = renderHook(hook, { http: missing, asks: [{ id: 'a', stamp: '1' }], host: 'h' })
    await settle()
    rendered.rerender({ http: missing, asks: [{ id: 'a', stamp: '2' }], host: 'h' })
    await settle()
    expect(missing).toHaveBeenCalledTimes(1)

    let answer: (body: unknown) => void = () => undefined
    const slow = vi.fn(() => new Promise<unknown>(resolve => (answer = resolve)))
    const other = renderHook(hook, { http: slow, asks: [{ id: 'a', stamp: '1' }], host: 'h' })
    await settle()
    other.rerender({ http: slow, asks: [], host: 'other' })
    answer({ ok: true, sessions: { a: { role: 'assistant', text: 'Done.' } } })
    await settle()
    expect(other.result()).toEqual({})
  })

  it("one profile's 404 stops only that profile's asks; the others keep asking", async () => {
    const http = vi.fn(async (_method: 'POST', path: string) => {
      if (path.includes('profile=sleepy')) throw Object.assign(new Error('Plugin not found'), { code: 404 })
      return { ok: true, sessions: { a: { role: 'assistant', text: 'First answer.' } } }
    })
    const asks = (stamp: string, sleepyStamp: string): PreviewAsk[] => [
      { id: 'a', stamp },
      { id: 's', profile: 'sleepy', stamp: sleepyStamp }
    ]
    const rendered = renderHook(hook, { http, asks: asks('1', '1'), host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(2)

    rendered.rerender({ http, asks: asks('2', '2'), host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(3)
    expect(http.mock.calls[2]![1]).not.toContain('profile=sleepy')

    http.mockImplementation(async () => ({ ok: true, sessions: { a: { role: 'assistant', text: 'Newer.' } } }))
    rendered.rerender({ http, asks: asks('3', '3'), host: 'h' })
    await settle()
    expect(http).toHaveBeenCalledTimes(4)
    expect(rendered.result()[previewKey(undefined, 'a')]).toEqual({ fromUser: false, text: 'Newer.' })
  })
})
