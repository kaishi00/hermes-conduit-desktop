import { describe, expect, it } from 'vitest'
import { parseHolds, parsePolicy, removeHold, savePolicy, setHoldVisibility } from '../src/renderer/src/state/botDirectory'

const row = (over: Record<string, unknown> = {}) => ({
  id: '0190-a',
  title: 'Router manual',
  summary: 'PDF from the box',
  relation: 'maintains',
  category: 'documents',
  sensitive: false,
  visibility: { level: 'my_bots', bots: [], own: 'category', set_by: 'bot' },
  confirmed_at: 1_700_000_000,
  needs_confirmation: false,
  checked_at: 1_700_100_000,
  check_ok: true,
  flag: null,
  ...over
})

describe('bot directory', () => {
  it('reads a hold: who finds it, its standing and its file check', () => {
    const holds = parseHolds({ ok: true, limit: 60, entries: [row(), { id: 'bad' }], bots: [{ profile: 'furina', name: 'Furina' }, { name: 'none' }] })
    expect(holds.entries).toHaveLength(1)
    expect(holds.bots).toEqual([{ profile: 'furina', name: 'Furina' }])
    const [hold] = holds.entries
    expect(hold).toMatchObject({ relation: 'maintains', level: 'my_bots', own: 'category', standing: { kind: 'confirmed', at: 1_700_000_000_000 } })
    expect(hold!.fileCheck).toEqual({ present: true, at: 1_700_100_000_000 })
    expect(() => parseHolds({ ok: false })).toThrow()
  })

  it("puts the owner's word before age; a file check never confirms", () => {
    const [stale, moved, gone] = parseHolds({
      ok: true,
      entries: [row({ needs_confirmation: true, check_ok: false }), row({ flag: 'moved', flag_detail: 'Zhongli' }), row({ flag: 'no_longer_held', needs_confirmation: true })]
    }).entries
    expect(stale!.standing).toEqual({ kind: 'needsConfirmation', since: 1_700_000_000_000 })
    expect(stale!.fileCheck?.present).toBe(false)
    expect(moved!.standing).toEqual({ kind: 'moved', to: 'Zhongli' })
    expect(gone!.standing).toEqual({ kind: 'noLongerHeld' })
  })

  it('reads the category table; bots count only for Selected bots', () => {
    const policy = parsePolicy({
      ok: true,
      categories: [
        { category: 'health', sensitive: true, level: 'selected', bots: ['nahida'] },
        { category: 'documents', sensitive: false, level: 'my_bots', bots: ['ignored'] }
      ],
      bots: [{ profile: 'nahida', name: 'Nahida' }]
    })
    expect(policy.categories).toEqual([
      { category: 'health', sensitive: true, level: 'selected', bots: ['nahida'] },
      { category: 'documents', sensitive: false, level: 'my_bots', bots: [] }
    ])
  })

  it("writes the user's changes to the bot's routes", async () => {
    const sent: [string, string, unknown][] = []
    const http = async (method: string, path: string, body?: unknown) => {
      sent.push([method, path, body])
      if (path.includes('/visibility')) return { ok: true, entry: row() }
      if (path.includes('/policy')) return { ok: true, category: { category: 'finance', sensitive: true, level: 'my_bots', bots: [] } }
      return { ok: true }
    }
    await removeHold(http, 'nahida', '0190-a')
    await setHoldVisibility(http, 'nahida', '0190-a', 'my_bots', ['x'])
    const rule = await savePolicy(http, 'finance', 'my_bots', ['x'])
    expect(sent.map(s => s[1])).toEqual([
      '/api/plugins/conduit_push/directory/holds/remove?profile=nahida',
      '/api/plugins/conduit_push/directory/holds/visibility?profile=nahida',
      '/api/plugins/conduit_push/directory/policy'
    ])
    expect(sent[1]![2]).toEqual({ id: '0190-a', visibility: 'my_bots', bots: [] })
    expect(sent[2]![2]).toEqual({ category: 'finance', level: 'my_bots', bots: [] })
    expect(rule.level).toBe('my_bots')
  })
})
