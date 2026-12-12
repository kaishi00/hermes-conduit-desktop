import { describe, expect, it } from 'vitest'
import {
  browseCatalog,
  catalogImage,
  featured,
  filterCatalog,
  managePlugins,
  parseCatalog,
  parseInstall,
  parseInstalled,
  parseUpdate,
  profileCatalog,
  sourceEntry,
  updateAvailable
} from '../src/renderer/src/state/plugins'

describe('plugins', () => {
  it('lists installed plugins as Hermes Desktop does: bundled ones and provider plumbing left out', () => {
    const list = parseInstalled({
      plugins: [
        { name: 'zeta', source: 'git', runtime_status: 'enabled', can_update_git: true, path: '/h/plugins/zeta-repo' },
        { name: 'browser-x', source: 'bundled', runtime_status: 'enabled' },
        { name: 'disk-cleanup', source: 'bundled', runtime_status: 'disabled' },
        { name: 'platforms/slack', source: 'user' },
        { name: 'Alpha', source: 'user', can_remove: true, auth_required: true, auth_command: 'hermes alpha login' }
      ]
    })
    expect(list.map(p => p.name)).toEqual(['Alpha', 'disk-cleanup', 'zeta'])
    expect(list[0]).toMatchObject({ canRemove: true, canUpdate: true, authCommand: 'hermes alpha login', status: 'inactive' })
    expect(list[2]).toMatchObject({ folder: 'zeta-repo', canUpdate: true, canRemove: false })
    expect(() => parseInstalled({})).toThrow()
  })

  it('reads the catalog: tiers, GitHub pictures only, what it adds', () => {
    const [entry] = parseCatalog({
      entries: [
        {
          name: 'cool',
          title: '',
          tier: 'bundled',
          image: 'https://raw.githubusercontent.com/a/b/c.png',
          screenshots: ['https://evil.example/x.png', 'https://github.com/a/b.png'],
          repo: 'https://github.com/a/b',
          docs_url: 'javascript:alert(1)',
          capabilities: { provides_tools: ['t1'], requires_env: ['KEY'] }
        }
      ]
    })
    expect(entry).toMatchObject({ title: 'cool', tier: 'official', tools: ['t1'], requiresEnv: ['KEY'], repo: 'https://github.com/a/b', docs: undefined })
    expect(entry.screenshots).toEqual(['https://github.com/a/b.png'])
    expect(catalogImage('http://github.com/x.png')).toBeUndefined()
  })

  it('offers the ones not installed, official first, then A-Z, matching the search', () => {
    const catalog = parseCatalog({
      entries: [
        { name: 'b', tier: 'community' },
        { name: 'a', tier: 'community', description: 'mail' },
        { name: 'z', tier: 'official' },
        { name: 'v', tier: 'verified', installed: true }
      ]
    })
    expect(filterCatalog(catalog, '').map(e => e.name)).toEqual(['z', 'a', 'b'])
    expect(filterCatalog(catalog, 'MAIL').map(e => e.name)).toEqual(['a'])
    const installed = parseInstalled({ plugins: [{ name: 'other', source: 'git', path: '/p/v' }] })[0]
    expect(sourceEntry(installed, catalog)?.name).toBe('v')
  })

  it("names a plugin by its folder on a Windows host's path too", () => {
    const [plugin] = parseInstalled({ plugins: [{ name: 'claude_sdk', source: 'user', path: 'C:\\h\\profiles\\nahida\\plugins\\claude-sdk' }] })
    expect(plugin!.folder).toBe('claude-sdk')
  })

  it('reads install and update answers', () => {
    const entry = parseCatalog({ entries: [{ name: 'x', title: 'X' }] })[0]
    expect(parseInstall({ missing_env: ['A', { name: 'B' }], restart_required: true }, entry)).toEqual({ name: 'X', missingEnv: ['A', 'B'], restart: true })
    expect(parseUpdate({ consent_required: true, delta_lines: ['+ tool'] })).toEqual({ kind: 'consent', lines: ['+ tool'] })
    expect(parseUpdate({ unchanged: true })).toEqual({ kind: 'upToDate' })
    expect(parseUpdate({})).toEqual({ kind: 'updated', restart: true })
  })

  it("reads what each bot has from its own plugins, not the catalog's marks for the default profile (Furina/Nahida, 2026-12-12)", () => {
    // The catalog says what the dashboard's own profile has: claude-sdk installed there, memory-wiki not.
    const catalog = parseCatalog({
      entries: [
        { name: 'claude-subscription-directsdk', tier: 'verified', installed: true, update_available: true },
        { name: 'hermes-memory-wiki', tier: 'official' }
      ]
    })
    // Nahida has neither: both are on offer to her, whatever the default profile has.
    const nahida = profileCatalog([], { plugins: [] }, 'nahida')
    expect(filterCatalog(catalog, '', nahida).map(e => e.name)).toEqual(['hermes-memory-wiki', 'claude-subscription-directsdk'])
    // Once installed for her, Hermes' list names the catalog entry by its install record, under another folder name.
    const installed = parseInstalled({ plugins: [{ name: 'claude_sdk', source: 'user', can_remove: true, path: '/h/profiles/nahida/plugins/claude_sdk' }] })
    const hers = profileCatalog(
      installed,
      { plugins: [{ name: 'claude_sdk', key: 'claude_sdk', install_dir: '/h/profiles/nahida/plugins/claude_sdk', catalog_name: 'claude-subscription-directsdk', update_available: false }] },
      'nahida'
    )
    expect(filterCatalog(catalog, '', hers).map(e => e.name)).toEqual(['hermes-memory-wiki'])
    const entry = sourceEntry(installed[0]!, catalog, hers)!
    expect(entry.name).toBe('claude-subscription-directsdk')
    // Her copy is at the pin even though the default profile's isn't.
    expect(updateAvailable(entry, hers)).toBe(false)
    // Before Hermes' list answers, the default profile reads the catalog's own marks.
    const before = profileCatalog(null, null, 'default')
    expect(filterCatalog(catalog, '', before).map(e => e.name)).toEqual(['hermes-memory-wiki'])
    expect(updateAvailable(entry, before)).toBe(true)
  })

  it('sends every change to the gateway for the profile on screen', async () => {
    const calls: unknown[] = []
    const rpc = async (method: string, params: Record<string, unknown>) => {
      calls.push([method, params])
      return { ok: true }
    }
    await managePlugins(rpc, 'nahida', 'install', { catalog_name: 'x', enable: true })
    await managePlugins(rpc, 'nahida', 'toggle', { key: 'x', enable: false })
    expect(calls).toEqual([
      ['plugins.manage', { catalog_name: 'x', enable: true, action: 'install', profile: 'nahida' }],
      ['plugins.manage', { key: 'x', enable: false, action: 'toggle', profile: 'nahida' }]
    ])
  })

  it('opens the catalog on a shelf of picks, never the whole catalog, and narrows Browse All by tier and category', () => {
    const many = parseCatalog({
      entries: [
        ...Array.from({ length: 3000 }, (_, i) => ({ name: `p${i}`, tier: i % 3 ? 'community' : 'verified', category: i % 2 ? 'Tools' : 'Media' })),
        { name: 'blender', tier: 'official' },
        { name: 'shiny', tier: 'official', image: 'https://raw.githubusercontent.com/a/b/c.png' },
        { name: 'claude-subscription-directsdk', tier: 'verified' }
      ]
    })
    const available = filterCatalog(many, '')
    const shelf = featured(available)
    expect(shelf).toHaveLength(8)
    expect(shelf.slice(0, 3).map(e => e.name)).toEqual(['claude-subscription-directsdk', 'blender', 'shiny'])
    expect(browseCatalog(available, 'official', '').map(e => e.name)).toEqual(['blender', 'shiny'])
    expect(browseCatalog(available, 'verified', 'Media').every(e => e.tier === 'verified' && e.category === 'Media')).toBe(true)
  })
})
