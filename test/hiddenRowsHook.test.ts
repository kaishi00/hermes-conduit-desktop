// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { renderHook, settle } from './hookHarness'
import type { ChatMarks } from '../src/renderer/src/state/chatMarks'
import type { ChatRow } from '../src/renderer/src/state/chats'
import { useHiddenRowReads } from '../src/renderer/src/state/hiddenRows'

const row = (id: string, activeAt: number): ChatRow => ({ id, title: id, activeAt, pinned: false })
const marks: ChatMarks = { stars: [], seen: { 'default\tbot': 100_000 }, baseline: 0, unread: [] }

type Props = { http: (method: 'POST', path: string, body?: unknown) => Promise<unknown>; rows: ChatRow[]; host: string; update: (change: (m: ChatMarks) => ChatMarks) => void }
const hook = (p: Props) => useHiddenRowReads(p.http, true, p.rows, marks, p.update, p.host)

describe('useHiddenRowReads (hermes-conduit#3594)', () => {
  it('asks once per activity and reads a chat that only got hidden rows', async () => {
    const http = vi.fn(async () => ({ ok: true, sessions: { bot: 90 } }))
    const changes: ChatMarks[] = []
    const update = (change: (m: ChatMarks) => ChatMarks) => changes.push(change(marks))
    const props = { http, rows: [row('bot', 200_000)], host: 'a', update }
    const rendered = renderHook(hook, props)
    await settle()
    rendered.rerender({ ...props, rows: [row('bot', 200_000)] })
    await settle()
    expect(http).toHaveBeenCalledTimes(1)
    expect(changes[0].seen['default\tbot']).toBe(200_000)
    rendered.rerender({ ...props, rows: [row('bot', 300_000)] })
    await settle()
    expect(http).toHaveBeenCalledTimes(2)
  })

  it('stops asking a host without the route until it reconnects, and retries other failures', async () => {
    const http = vi.fn(async () => {
      throw Object.assign(new Error('not found'), { code: 404 })
    })
    const props = { http, rows: [row('bot', 200_000)], host: 'a', update: () => undefined }
    const rendered = renderHook(hook, props)
    await settle()
    rendered.rerender({ ...props, rows: [row('bot', 300_000)] })
    await settle()
    expect(http).toHaveBeenCalledTimes(1)

    const flaky = vi.fn(async () => {
      throw Object.assign(new Error('timeout'), { code: 504 })
    })
    const again = renderHook(hook, { ...props, http: flaky })
    await settle()
    again.rerender({ ...props, http: flaky, rows: [row('bot', 200_000)] })
    await settle()
    expect(flaky).toHaveBeenCalledTimes(2)
  })

  it("drops an answer that lands after a switch to another dashboard", async () => {
    let answer: (body: unknown) => void = () => undefined
    const http = vi.fn(() => new Promise<unknown>(resolve => (answer = resolve)))
    const update = vi.fn()
    const props = { http, rows: [row('bot', 200_000)], host: 'a', update }
    const rendered = renderHook(hook, props)
    await settle()
    rendered.rerender({ ...props, rows: [], host: 'b' })
    answer({ ok: true, sessions: { bot: 90 } })
    await settle()
    expect(update).not.toHaveBeenCalled()
  })
})
