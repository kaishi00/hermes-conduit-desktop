import { describe, expect, it } from 'vitest'
import { accountStateText, liveQuota, parseQuotas, providerQuotaLine, quotaFromRow, quotaLine, quotaSummary, type ProviderQuota } from '../src/renderer/src/state/usage'

const quota = (over: Partial<ProviderQuota>): ProviderQuota => ({ slug: 'p', title: 'P', windows: [], accounts: [], limit: null, details: [], ...over })
const NOW = Date.parse('2026-11-20T12:00:00Z')

describe("a model list's provider quota", () => {
  it('reads the tightest account-wide window, a model-scoped one only when there is no other', () => {
    expect(
      quotaSummary(
        quota({
          windows: [
            { label: 'Session', usedPercent: 30, modelScoped: false },
            { label: 'Weekly', usedPercent: 60, modelScoped: false, resetsAt: 5 },
            { label: 'Opus', usedPercent: 95, modelScoped: true }
          ]
        }),
        0
      )
    ).toEqual({ left: 0.4, resetsAt: 5 })
    expect(quotaSummary(quota({ windows: [{ label: 'Opus', usedPercent: 90, modelScoped: true }] }))?.left).toBeCloseTo(0.1)
  })

  it('counts the usable account with the most left, and a pool all limited reads limited until the first frees', () => {
    const accounts = [
      { id: 'a', label: '', state: 'ready' as const, windows: [{ label: 'W', usedPercent: 80, modelScoped: false }] },
      { id: 'b', label: '', state: 'unknown' as const, windows: [{ label: 'W', usedPercent: 20, modelScoped: false }] },
      { id: 'c', label: '', state: 'limited' as const, windows: [{ label: 'W', usedPercent: 0, modelScoped: false }] }
    ]
    expect(quotaSummary(quota({ accounts }))?.left).toBeCloseTo(0.8)
    expect(
      quotaSummary(
        quota({
          accounts: [
            { id: 'a', label: '', state: 'limited', windows: [], resetsAt: 9 },
            { id: 'b', label: '', state: 'limited', windows: [], resetsAt: 7 },
            { id: 'c', label: '', state: 'unavailable', windows: [] }
          ]
        }),
        0
      )
    ).toEqual({ left: null, resetsAt: 7 })
    expect(quotaSummary(quota({ limit: { scope: 'account', resetsAt: 3 } }), 0)).toEqual({ left: null, resetsAt: 3 })
    expect(quotaSummary(quota({}))).toBeNull()
  })

  it('says how much is left, orange under a fifth, red when limited', () => {
    expect(quotaLine({ left: 0.96 }, NOW)).toEqual({ text: '96% left', tone: 'plain' })
    expect(quotaLine({ left: 0.15 }, NOW).tone).toBe('low')
    expect(quotaLine({ left: 0.004 }, NOW).text).toBe('0.4% left')
    expect(quotaLine({ left: null }, NOW)).toEqual({ text: 'Limited', tone: 'out' })
    expect(quotaLine({ left: 0.5, resetsAt: NOW + 3_600_000 }, NOW).text).toMatch(/^50% left · resets /)
  })

  it('reads a catalog row as Hermes sends it, and nothing from a row without usage', () => {
    expect(providerQuotaLine({ slug: 'openai-codex', name: 'ChatGPT', usage: { windows: [{ label: 'Weekly', used_percent: 4 }] } }, NOW)?.text).toBe('96% left')
    expect(providerQuotaLine({ slug: 'zai', name: 'Z.AI', models: ['glm'] }, NOW)).toBeNull()
  })

  it('drops a window and a rate limit whose reset has passed, and keeps one with no time', () => {
    const past = NOW - 13 * 3_600_000
    const future = NOW + 5 * 86_400_000
    const spent = quota({
      windows: [
        { label: 'Session', usedPercent: 100, modelScoped: false, resetsAt: past },
        { label: 'Weekly', usedPercent: 53, modelScoped: false, resetsAt: future }
      ],
      limit: { scope: 'account', resetsAt: past }
    })
    expect(liveQuota(spent, NOW).windows.map(w => w.label)).toEqual(['Weekly'])
    expect(liveQuota(spent, NOW).limit).toBeNull()
    expect(quotaSummary(spent, NOW)).toEqual({ left: 0.47, resetsAt: future })
    expect(quotaSummary(quota({ limit: { scope: 'account' } }), NOW)).toEqual({ left: null, resetsAt: undefined })
    expect(
      liveQuota(quota({ limit: { scope: 'models', models: [{ model: 'old', resetsAt: past }, { model: 'new', resetsAt: future }, { model: 'open' }] } }), NOW).limit
    ).toEqual({ scope: 'models', models: [{ model: 'new', resetsAt: future }, { model: 'open' }] })

    const pool = quota({
      accounts: [
        { id: 'a', label: 'Still', state: 'limited', windows: [], resetsAt: future },
        { id: 'b', label: 'Done', state: 'limited', windows: [{ label: 'Session', usedPercent: 100, modelScoped: false, resetsAt: past }], resetsAt: past }
      ]
    })
    expect(quotaSummary(pool, NOW)).toEqual({ left: null, resetsAt: future })
    expect(quotaSummary(quota({ accounts: [{ id: 'a', label: '', state: 'limited', windows: [], resetsAt: past }] }), NOW)).toBeNull()
    const aged = liveQuota(quota({ accounts: [{ id: 'a', label: 'Work', state: 'limited', windows: [], resetsAt: past }] }), NOW).accounts[0]!
    expect(accountStateText(aged, 'en')).toBeNull()
    expect(accountStateText({ id: 'b', label: '', state: 'unknown', windows: [] }, 'en')).toBe('Not reported yet')
  })
})

describe('provider quota details', () => {
  it("reads a row's usage.details, trimming them and dropping empty, non-string and repeated lines", () => {
    const parsed = quotaFromRow({
      slug: 'vercel-ai-gateway',
      name: 'Vercel AI Gateway',
      usage: {
        details: ['  AI Gateway credits: $4.60  ', '', '   ', 42, null, { line: 'x' }, ['nested'], 'AI Gateway credits: $4.60', 'Top-ups: $10.00']
      }
    })
    expect(parsed).toEqual({
      slug: 'vercel-ai-gateway',
      title: 'Vercel AI Gateway',
      windows: [],
      accounts: [],
      limit: null,
      details: ['AI Gateway credits: $4.60', 'Top-ups: $10.00']
    })
    // Details aren't a quota window: a provider reporting only them has no summary.
    expect(quotaSummary(parsed!, NOW)).toBeNull()
  })

  it('keeps a provider that reports only details, and one that reports details beside windows', () => {
    const quotas = parseQuotas({
      providers: [
        { slug: 'vercel-ai-gateway', name: 'Vercel AI Gateway', usage: { details: ['AI Gateway credits: $4.60'] } },
        {
          slug: 'openai-codex',
          name: 'ChatGPT',
          usage: { windows: [{ label: 'Weekly', used_percent: 4 }], details: ['Credits: $2.00'] }
        },
        { slug: 'plain', name: 'Plain' },
        { slug: 'empty', name: 'Empty', usage: { details: ['', '   ', 7] } }
      ]
    })
    expect(quotas.map(q => q.slug)).toEqual(['vercel-ai-gateway', 'openai-codex'])
    expect(quotas[0]!.details).toEqual(['AI Gateway credits: $4.60'])
    expect(quotas[1]!.details).toEqual(['Credits: $2.00'])
    expect(quotas[1]!.windows.map(w => w.label)).toEqual(['Weekly'])
  })

  it('caps each detail line at 200 characters and keeps at most ten', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`)
    expect(quotaFromRow({ slug: 'many', usage: { details: lines } })?.details).toEqual(lines.slice(0, 10))
    expect(quotaFromRow({ slug: 'long', usage: { details: [`  ${'x'.repeat(250)}  `] } })?.details).toEqual(['x'.repeat(200)])
  })

  it('gives a row without details an empty list, and liveQuota keeps the details', () => {
    const plain = quotaFromRow({ slug: 'plain', usage: { windows: [{ label: 'Weekly', used_percent: 4 }] } })!
    expect(plain.details).toEqual([])
    const described = quota({
      windows: [{ label: 'Session', usedPercent: 100, modelScoped: false, resetsAt: NOW - 1 }],
      details: ['AI Gateway credits: $4.60', 'Top-ups: $10.00']
    })
    const live = liveQuota(described, NOW)
    expect(live.windows).toEqual([])
    expect(live.details).toEqual(['AI Gateway credits: $4.60', 'Top-ups: $10.00'])
    expect(quotaSummary(described, NOW)).toBeNull()
  })
})
