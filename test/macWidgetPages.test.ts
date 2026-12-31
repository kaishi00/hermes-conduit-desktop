import { describe, expect, it, vi } from 'vitest'
import { macWidgetPageLink, macWidgetTTL } from '../src/shared/macWidgetPages'
import { linkUrl } from '../src/shared/linkUrls'
import { MacWidgetPages } from '../src/main/macWidgetPages'

const a = { host: 'https://hermes-one.example', profile: 'personal' }
const b = { host: 'https://hermes-one.example', profile: 'private' }
const c = { host: 'https://hermes-two.example', profile: 'personal' }

function fixture() {
  let time = 1_800_000_000_000
  const run = vi.fn(async (_operation: 'clear' | 'replace', _body?: string) => true)
  const widget = new MacWidgetPages(run, () => time)
  const rows = { pages: [{ id: 'roadmap-123', title: 'Roadmap', updated_at: time / 1_000, description: 'private detail', token: 'must not be copied' }] }
  const snapshot = () => JSON.parse(run.mock.calls.findLast(([cmd]) => cmd === 'replace')?.[1] ?? '{}')
  return { widget, run, rows, snapshot, advance: (by: number) => { time += by } }
}

describe('native Mac Live Pages widget bridge', () => {
  it('does not read or write any page after cancellation', async () => {
    const { widget, rows, run } = fixture()
    widget.setScope(a)
    const read = vi.fn(async () => rows)
    expect(await widget.publish(async () => false, read)).toBe('cancelled')
    expect(read).not.toHaveBeenCalled()
    expect(run.mock.calls.map(([command]) => command)).not.toContain('replace')
  })

  it('uses only bounded page title and opaque references, and resolves only current live taps', async () => {
    const { widget, rows, snapshot, advance } = fixture()
    widget.setScope(a)
    const fetch = vi.fn(async () => rows)
    expect(await widget.publish(async () => true, fetch)).toBe('published')
    expect(fetch).toHaveBeenCalledWith(a)
    const wire = snapshot()
    expect(Object.keys(wire.pages[0]).sort()).toEqual(['id', 'title', 'updatedAt'])
    expect(JSON.stringify(wire)).not.toMatch(/roadmap-123|personal|hermes-one|private detail|token/)
    const link = { generation: wire.generation, page: wire.pages[0].id }
    expect(widget.resolve(link)).toBe('roadmap-123')
    expect(widget.resolve({ ...link, generation: 'invalid' })).toBeNull()
    advance(-1)
    expect(widget.resolve(link)).toBeNull()
    advance(macWidgetTTL + 1)
    expect(widget.resolve(link)).toBeNull()
  })

  it('keeps only a previously published generation after a declined or failed refresh, never renews its deadline', async () => {
    const { widget, rows, run, snapshot, advance } = fixture()
    widget.setScope(a)
    await widget.publish(async () => true, async () => rows)
    const wire = snapshot()
    const link = { generation: wire.generation, page: wire.pages[0].id }
    advance(macWidgetTTL - 1)
    expect(await widget.publish(async () => false, async () => { throw Error('unexpected read') })).toBe('cancelled')
    expect(await widget.publish(async () => true, async () => ({ok: false, pages: [{id:'refused',title:'FORBIDDEN'}]}))).toBe('failed')
    expect(run.mock.calls.filter(([command]) => command === 'replace')).toHaveLength(1)
    expect(widget.resolve(link)).toBe('roadmap-123')
    advance(1)
    expect(widget.resolve(link)).toBeNull()
  })

  it('guest or no owner scope cannot read or publish names and cannot follow an old link after scope revocation', async () => {
    const {widget, rows, snapshot, run} = fixture()
    widget.setScope(a)
    await widget.publish(async () => true, async () => rows)
    const wire = snapshot()
    widget.setScope(null)
    const read = vi.fn(async () => rows)
    expect(await widget.publish(async () => true, read)).toBe('unavailable')
    expect(read).not.toHaveBeenCalled()
    expect(widget.resolve({generation:wire.generation,page:wire.pages[0].id})).toBeNull()
    await widget.clear()
    expect(run.mock.calls.at(-1)?.[0]).toBe('clear')
  })

  it('fences a fetch that resolves after a profile or dashboard round-trip', async () => {
    const { widget, rows, run } = fixture()
    widget.setScope(a)
    let finish!: (value: unknown) => void
    let admitted!: () => void
    const started = new Promise<void>(resolve => { admitted = resolve })
    const response = new Promise(resolve => { finish = resolve })
    const pending = widget.publish(async () => true, async () => { admitted(); return response })
    await started
    widget.setScope(b)
    widget.setScope(c)
    widget.setScope(a)
    finish(rows)
    expect(await pending).toBe('unavailable')
    expect(run.mock.calls.map(([command]) => command)).not.toContain('replace')
  })

  it('clears a completed helper write overtaken while it was running, without resolving its tap', async () => {
    let finish!: (success: boolean) => void
    let admitted!: () => void
    const entered = new Promise<void>(resolve => { admitted = resolve })
    const swap = new Promise<boolean>(resolve => { finish = resolve })
    const run = vi.fn(async (cmd: 'clear' | 'replace', _body?: string) => {
      if (cmd === 'clear') return true
      admitted()
      return swap
    })
    const widget = new MacWidgetPages(run)
    widget.setScope(a)
    const pending = widget.publish(async () => true, async () => ({ pages: [{ id: 'page', title: 'Title' }] }))
    await entered
    const wire = JSON.parse(run.mock.calls.find(([cmd]) => cmd === 'replace')![1]!)
    widget.setScope(null)
    finish(true)
    expect(await pending).toBe('unavailable')
    expect(widget.resolve({ generation: wire.generation, page: wire.pages[0].id })).toBeNull()
    expect(run.mock.calls.at(-1)?.[0]).toBe('clear')
  })

  it('bounds Unicode titles by UTF-8 bytes and does not keep duplicate or malformed ids', async () => {
    const { widget, snapshot } = fixture()
    widget.setScope(a)
    const entries = Array.from({ length: 25 }, (_item, index) => ({ id: `name-${index}`, title: '\uD83E\uDD8A'.repeat(150), updated_at: index }))
    expect(await widget.publish(async () => true, async () => ({ pages: [
      { id: 'https://host.example/one', title: 'Bad' }, ...entries, entries[24],
    ] }))).toBe('published')
    expect(snapshot().pages).toHaveLength(20)
    expect(snapshot().pages.every(({ title }: { title: string }) => Buffer.byteLength(title) <= 240)).toBe(true)
  })

  it('admits only open-list and canonical opaque tap links', () => {
    const open = 'conduit://widget/live-pages'
    const ref = '00000000-0000-0000-0000-000000000001'
    const precise = `${open}?generation=${ref}&page=${ref}`
    expect(linkUrl(open)).toBe(open)
    expect(linkUrl(precise)).toBe(precise)
    expect(macWidgetPageLink(precise)).toEqual({ generation: ref, page: ref })
    for (const hostile of [`${open}?approve=true`, `${precise}&host=evil`, `${open}#script`, 'conduit://widget/live-pages/2', 'https://widget/live-pages']) {
      expect(linkUrl(hostile)).toBeNull()
    }
  })
})
