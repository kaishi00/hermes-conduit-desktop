import { beforeEach, describe, expect, it } from 'vitest'
import { setKeptAnswersHost } from '../src/renderer/src/state/keptAnswers'
import { KEPT_LARGE_BYTES, forgetKeptLarge, keptLarge, largeKeeper, memoryLargeStore, setLargeStore } from '../src/renderer/src/state/keptLarge'
import { catalogToKeep, parseCatalog } from '../src/renderer/src/state/plugins'

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

beforeEach(() => {
  setLargeStore(memoryLargeStore())
  setKeptAnswersHost('')
  setKeptAnswersHost('https://a')
})

describe('large kept answers (the plugin catalog, Eric 2026-11-29)', () => {
  it('keep an answer per dashboard and route', async () => {
    largeKeeper('/api/catalog')({ entries: [{ name: 'web' }] })
    await settle()
    expect(await keptLarge('/api/catalog')).toEqual({ entries: [{ name: 'web' }] })
    setKeptAnswersHost('https://b')
    expect(await keptLarge('/api/catalog')).toBeUndefined()
  })

  it('drop an answer that lands after a switch to another dashboard', async () => {
    const keep = largeKeeper('/api/catalog')
    setKeptAnswersHost('https://b')
    keep({ entries: [] })
    await settle()
    expect(await keptLarge('/api/catalog')).toBeUndefined()
    setKeptAnswersHost('https://a')
    expect(await keptLarge('/api/catalog')).toBeUndefined()
  })

  it('leave credentials out and skip answers over the cap', async () => {
    largeKeeper('/x')({ token: 'secret', name: 'ok' })
    largeKeeper('/big')('x'.repeat(KEPT_LARGE_BYTES + 1))
    await settle()
    expect(await keptLarge('/x')).toEqual({ name: 'ok' })
    expect(await keptLarge('/big')).toBeUndefined()
  })

  it('forget a dashboard no longer saved', async () => {
    largeKeeper('/x')(1)
    await settle()
    await forgetKeptLarge(['https://b'])
    expect(await keptLarge('/x')).toBeUndefined()
  })

  it('keep a catalog that still parses the same, without what the tab never reads', () => {
    const response = {
      entries: [
        {
          name: 'web',
          title: 'Web',
          description: 'Searches',
          tier: 'verified',
          installed: false,
          version: '1.0',
          capabilities: { provides_tools: ['search'], provides_hooks: [], summary: 'long text' },
          readme: 'x'.repeat(1000)
        }
      ]
    }
    const kept = catalogToKeep(response)
    expect(JSON.stringify(kept)).not.toContain('readme')
    expect(JSON.stringify(kept)).not.toContain('summary')
    expect(parseCatalog(kept)).toEqual(parseCatalog(response))
  })
})
