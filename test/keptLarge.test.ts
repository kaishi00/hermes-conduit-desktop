import { beforeEach, describe, expect, it } from 'vitest'
import { setKeptAnswersHost } from '../src/renderer/src/state/keptAnswers'
import { KEPT_LARGE_CHARS, forgetKeptLarge, keptLarge, largeKeeper, memoryLargeStore, setLargeStore } from '../src/renderer/src/state/keptLarge'
import { CATALOG_CAPABILITY_KEYS, CATALOG_ENTRY_KEYS, catalogToKeep, parseCatalog } from '../src/renderer/src/state/plugins'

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
    largeKeeper('/big')('x'.repeat(KEPT_LARGE_CHARS + 1))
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

describe('a large kept answer written while its dashboard is forgotten', () => {
  it('is taken back when the write lands', async () => {
    const values = new Map<string, unknown>()
    let release: () => void = () => undefined
    const held = new Promise<void>(resolve => (release = resolve))
    setLargeStore({
      get: async key => values.get(key),
      put: async (key, value) => {
        await held
        values.set(key, value)
      },
      keys: async () => [...values.keys()],
      remove: async key => void values.delete(key)
    })
    setKeptAnswersHost('https://a')
    await forgetKeptLarge(['https://a', 'https://b'])
    largeKeeper('/api/catalog')({ entries: [] })
    await forgetKeptLarge(['https://b'])
    release()
    await settle()
    await settle()
    expect(values.size).toBe(0)
  })
})

describe('the kept catalog', () => {
  it('keeps every field parseCatalog reads', () => {
    const entry: Record<string, unknown> = {}
    for (const key of CATALOG_ENTRY_KEYS) entry[key] = key === 'installed' || key === 'update_available' ? true : key === 'screenshots' || key === 'known_issues' ? ['https://raw.githubusercontent.com/x/y.png'] : key === 'image' || key === 'docs_url' || key === 'repo' ? 'https://github.com/x/y' : `${key} value`
    entry.capabilities = Object.fromEntries(CATALOG_CAPABILITY_KEYS.map(key => [key, [`${key} item`]]))
    const response = { entries: [entry] }
    expect(parseCatalog(catalogToKeep(response))).toEqual(parseCatalog(response))
    expect(catalogToKeep(response).entries[0]).toEqual(entry)
  })
})
