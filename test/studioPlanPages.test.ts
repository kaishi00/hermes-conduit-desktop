// The Plan's pages (Eric, 2026-12-13): the film written down in Markdown files a new agent reads to know what's going
// on. Start here is handed to every agent that joins, with where the film stands kept on top by Studio; each page
// keeps its earlier versions, and an edit made against an older page is refused rather than lost.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Production, type AgentReach, type SceneRenderer } from '../src/main/studio/production'
import { FACTS_CLOSE, FACTS_OPEN, PAGE_CHANGED, PLAN_DIR, Pages, pageNameProblem, withFacts, withoutFacts } from '../src/main/studio/pages'
import { StudioServer, type AgentInfo, type StudioHub } from '../src/main/studio/server'

let dirs: string[] = []
let alive: Production[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'studio-plan-'))
  dirs.push(d)
  return d
}

/** Pages with Studio's data folder already there, as a production opens it. */
const pagesIn = (folder: string, now: () => number = () => 1) => {
  mkdirSync(join(folder, '.conduit-studio'), { recursive: true })
  return new Pages(folder, join(folder, '.conduit-studio'), now)
}

afterEach(async () => {
  for (const p of alive) p.close()
  await Promise.all(alive.map(p => p.settled()))
  alive = []
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  dirs = []
})

function production(folder = tmp()) {
  const renderer: SceneRenderer = { render: async () => ({ frames: 1 }), frames: async (_u, times) => times.map(() => Buffer.alloc(0)) }
  const reach: AgentReach = { capabilities: () => ({ live: true, why: '' }), poke: async () => ({ ok: true }) }
  let t = 1_000_000
  const p = new Production({ folder, tools: () => null, renderer, reach, watch: false, now: () => (t += 1000), person: 'Eric' })
  alive.push(p)
  return p
}

describe('Plan pages on disk', () => {
  it('writes a page as a Markdown file in the Plan folder and keeps each new text as a version, newest first', () => {
    let t = 0
    const folder = tmp()
    const pages = pagesIn(folder, () => (t += 10))
    expect(pages.write('Script', '# Script\n\nShot 1: “Wait!”', 'Nahida')).toEqual({ name: 'Script', created: true })
    expect(readFileSync(join(folder, PLAN_DIR, 'Script.md'), 'utf8')).toBe('# Script\n\nShot 1: “Wait!”')
    pages.write('script', '# Script\n\nShot 1: “Wait for me!”', 'you')
    // the same text again is no new version
    pages.write('Script', '# Script\n\nShot 1: “Wait for me!”', 'you')
    expect(pages.versions('Script').map(v => v.by)).toEqual(['you', 'Nahida'])
    expect(pages.names()).toEqual(['Script'])
  })

  it('lists Start here first, then the other starters, then the rest by name', () => {
    const folder = tmp()
    const pages = pagesIn(folder)
    for (const n of ['Song timing', 'Decisions', 'Start here', 'Ark', 'Script']) pages.write(n, `# ${n}`, 'you')
    expect(pages.names()).toEqual(['Start here', 'Script', 'Decisions', 'Ark', 'Song timing'])
  })

  it('refuses a save made against a page that changed since, and keeps an outside edit as a version', () => {
    let t = 0
    const folder = tmp()
    const pages = pagesIn(folder, () => (t += 10))
    pages.write('Decisions', 'one', 'Nahida')
    // an agent on this computer writes the file itself
    writeFileSync(join(folder, PLAN_DIR, 'Decisions.md'), 'two')
    expect(() => pages.write('Decisions', 'mine', 'you', { base: 'one' })).toThrow(PAGE_CHANGED)
    expect(pages.notice()).toEqual(['Decisions'])
    expect(pages.versions('Decisions').map(v => [v.by, v.text])).toEqual([
      ['edited in the folder', 'two'],
      ['Nahida', 'one']
    ])
    pages.write('Decisions', 'three', 'you', { base: 'two' })
    expect(pages.read('Decisions')).toBe('three')
  })

  it('keeps the part Studio writes in Start here between its markers, and never counts it as an edit', () => {
    const folder = tmp()
    const pages = pagesIn(folder)
    pages.write('Start here', '# Beyond the Afterglow\n\nA girl chases the last train.', 'Nahida', { facts: ['57 shots'] })
    const disk = readFileSync(join(folder, PLAN_DIR, 'Start here.md'), 'utf8')
    expect(disk.startsWith(FACTS_OPEN)).toBe(true)
    expect(disk).toContain('- 57 shots\n' + FACTS_CLOSE)
    expect(pages.read('Start here')).toBe('# Beyond the Afterglow\n\nA girl chases the last train.')
    expect(pages.refreshFacts(['57 shots'])).toBe(false)
    expect(pages.refreshFacts(['58 shots'])).toBe(true)
    expect(pages.notice()).toEqual([])
    expect(withoutFacts(withFacts('body', ['a', 'b']))).toBe('body')
    // an agent that wrote the markers into its text gets them replaced, not doubled
    expect(withFacts(withFacts('body', ['a']), ['b']).split(FACTS_OPEN)).toHaveLength(2)
  })

  it('adds to the end of a page with append', () => {
    const folder = tmp()
    const pages = pagesIn(folder)
    pages.append('Decisions', '- Dusk palette until the bridge.', 'Nahida')
    pages.append('Decisions', '- Hana keeps her navy uniform.', 'Nahida')
    expect(pages.read('Decisions')).toBe('- Dusk palette until the bridge.\n\n- Hana keeps her navy uniform.\n')
  })

  it('keeps the markers as written in a page other than Start here', () => {
    const folder = tmp()
    const pages = pagesIn(folder)
    const text = `# How Start here looks\n\n${FACTS_OPEN}\n- a fact\n${FACTS_CLOSE}\n\nand after.`
    pages.write('Notes on pages', text, 'Nahida')
    expect(pages.read('Notes on pages')).toBe(text)
    // an opener with no close, even in Start here, drops nothing
    pages.write('Start here', `# Film\n\n${FACTS_OPEN}\nthe rest`, 'Nahida')
    expect(pages.read('Start here')).toBe(`# Film\n\n${FACTS_OPEN}\nthe rest`)
  })

  it('uses the existing Start here.Md for reading, history, saves and facts refresh', () => {
    const folder = tmp()
    let at = 0
    const pages = pagesIn(folder, () => ++at)
    mkdirSync(pages.folder)
    const file = join(pages.folder, 'Start here.Md')
    const first = 'first\n'
    const next = '\n    second  \n\n'
    writeFileSync(file, first)
    expect(pages.find('START HERE.md')).toBe('Start here')
    expect(pages.view()[0]).toMatchObject({ name: 'Start here', text: first })
    expect(pages.edited('Start here')).toBeGreaterThan(0)
    expect(pages.notice()).toEqual(['Start here'])
    expect(pages.write('start here.MD', next, 'you', { base: first, facts: ['one'] })).toEqual({ name: 'Start here', created: false })
    expect(pages.refreshFacts(['two'])).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe(withFacts(next, ['two']))
    expect(pages.read('Start here')).toBe(next)
    expect(pages.refreshFacts(['two'])).toBe(false)
    expect(pages.notice()).toEqual([])
    expect(pages.versions('Start here').map(v => v.text)).toEqual([next, first])
    expect(readdirSync(pages.folder)).toEqual(['Start here.Md'])
  })

  it('refuses a stale empty base on an existing mixed-case extension and keeps its outside edit', () => {
    const pages = pagesIn(tmp())
    mkdirSync(pages.folder)
    const file = join(pages.folder, 'Script.MD')
    writeFileSync(file, 'outside')
    expect(() => pages.write('script', 'mine', 'you', { base: '' })).toThrow(PAGE_CHANGED)
    expect(readFileSync(file, 'utf8')).toBe('outside')
    expect(readdirSync(pages.folder)).toEqual(['Script.MD'])
    pages.write('Script', 'mine', 'you', { base: 'outside' })
    expect(pages.versions('Script').map(v => v.text)).toEqual(['mine', 'outside'])
    expect(readFileSync(file, 'utf8')).toBe('mine')
    expect(readdirSync(pages.folder)).toEqual(['Script.MD'])
  })

  it.each(['\n', '\r\n'])('removes only the facts block and its own separator (%j)', eol => {
    const body = ['', '', '    first line  ', '\tsecond', '', ''].join(eol)
    const header = withFacts('', ['one']).replace(/\n/g, eol)
    expect(withoutFacts(header + body)).toBe(body)
    expect(withoutFacts('  preface' + eol + header + body)).toBe('  preface' + eol + body)
    expect(withoutFacts(withFacts(body, ['two']))).toBe(body)
  })

  it('preserves authored indentation, hard breaks and blank lines when appending', () => {
    const pages = pagesIn(tmp())
    const first = '    first  \n\n\n'
    const next = '\tmore  \n\n'
    pages.append('Start here', first, 'you', { facts: ['one'] })
    pages.append('Start here', next, 'you', { facts: ['two'] })
    expect(pages.read('Start here')).toBe(first + next)
    expect(pages.versions('Start here').map(v => v.text)).toEqual([first + next, first])
    pages.write('Script', 'ends in a hard break  ', 'you')
    pages.append('Script', '    indented', 'you')
    expect(pages.read('Script')).toBe('ends in a hard break  \n\n    indented\n')
  })

  it('leaves both files alone when two spellings share one history key', () => {
    const pages = pagesIn(tmp())
    mkdirSync(pages.folder)
    const a = join(pages.folder, 'Start here.Md')
    const b = join(pages.folder, 'Start here.md')
    writeFileSync(a, 'first')
    // Only case-sensitive filesystems can have both spellings.
    if (existsSync(b)) return
    writeFileSync(b, 'second')
    expect(() => pages.write('Start here', 'replacement', 'you')).toThrow(PAGE_CHANGED)
    expect(pages.refreshFacts(['update'])).toBe(false)
    expect(pages.notice()).toEqual([])
    expect(readFileSync(a, 'utf8')).toBe('first')
    expect(readFileSync(b, 'utf8')).toBe('second')
    expect(pages.versions('Start here')).toEqual([])
  })

  it('refuses names that can’t be file names', () => {
    for (const bad of ['', 'a/b', 'a\\b', 'CON', 'x'.repeat(61), '.hidden', 'What?', ' Script', 'Script ']) expect(pageNameProblem(bad)).not.toBeNull()
    expect(pageNameProblem('Characters and look')).toBeNull()
  })
})

describe('the Plan in a production', () => {
  it('says where the film stands from what Studio holds', () => {
    const p = production()
    expect(p.facts()).toContain('Nothing is made yet: the plan has no scenes.')
    p.join({ kind: 'hermes', name: 'Nahida', profile: 'nahida', host: 'http://h' })
    const a = Object.keys(p.view('', null).agents.reduce((m, x) => ({ ...m, [x.id]: 1 }), {}))[0]!
    p.need(a, { slot: 'Carriage still', prompt: 'an empty carriage at dusk', kind: 'image' })
    p.writePage('Nahida', 'Script', '# Script', {})
    const facts = p.facts()
    expect(facts).toContain('Waiting for Eric to make: Carriage still.')
    expect(facts).toContain('Agents on this film: Nahida.')
    expect(facts).toContain('Other pages in the Plan: Script.')
  })

  it('never counts the Plan’s pages as a code scene’s source, so writing one leaves every scene as it was', () => {
    const folder = tmp()
    writeFileSync(join(folder, 'intro.js'), 'export const t = 1')
    const p = production(folder)
    const before = (p as unknown as { hashes: (plan: object) => Record<string, string> }).hashes({ scenes: [{ id: 'intro' }], page: 'http://127.0.0.1:1/' })
    expect(Object.keys(before)).toEqual(['intro'])
    p.writePage('Nahida', 'Start here', '# Film', {})
    p.writePage('Nahida', 'Script', '# Script', {})
    expect((p as unknown as { hashes: (plan: object) => Record<string, string> }).hashes({ scenes: [{ id: 'intro' }], page: 'http://127.0.0.1:1/' })).toEqual(before)
  })

  it('reads a length that rounds up to the next minute as that minute', () => {
    const p = production()
    ;(p as unknown as { s: { cuts: { working: object } } }).s.cuts.working = { items: [{ id: 'a', hash: 'h', in: 0, out: 1788 }], fps: 30, frames: 1788 }
    expect(p.facts()[0]).toContain('1:00 long at 30 fps')
  })

  it('hands over Start here on join, or asks for one when there is none', () => {
    const p = production()
    expect(p.handover()).toMatchObject({ no_start_here: expect.stringContaining('studio_page'), plan_pages: [] })
    expect(p.handover(true).no_start_here).toContain('write one with page')
    p.writePage('Nahida', 'Start here', '# Anime\n\nRules: cuts land on the beat.')
    p.writePage('Nahida', 'Decisions', '- Prop sheet is canon.')
    const h = p.handover()
    expect(h.start_here).toBe('# Anime\n\nRules: cuts land on the beat.')
    expect(h.plan_pages).toEqual(['Decisions'])
    expect(h.where_it_stands.length).toBeGreaterThan(0)
  })

  it('brings an earlier version back as a new one, and names the person, not “you”, to agents', () => {
    const p = production()
    p.writePage('Nahida', 'Script', 'first')
    p.writePage('you', 'Script', 'second')
    const first = p.view('', null).pages[0]!.versions[1]!
    expect(p.pageVersion('Script', first.at)).toBe('first')
    p.restorePage('Script', first.at)
    expect(p.pages.read('Script')).toBe('first')
    const read = p.pageFor('Script') as { versions: { by: string }[] }
    expect(read.versions.map(v => v.by)).toEqual(['Eric', 'Eric', 'Nahida'])
    expect(p.view('', null).pages[0]!.by).toBe('you')
  })
})

describe('studio_page', () => {
  it('writes and reads pages, and studio_join hands Start here to the next agent', async () => {
    const folder = tmp()
    const p = production(folder)
    const hub = { byId: () => p, forAgent: () => p, start: () => p, byTitle: () => p, startRemote: () => p } as unknown as StudioHub
    const server = new StudioServer(hub)
    await server.start()
    try {
      const info = (name: string): AgentInfo => ({ kind: 'mcp', name, pid: 1, cwd: folder })
      const call = async (tool: string, args: Record<string, unknown>, who: AgentInfo) => {
        const r = (await server.rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, who)) as { result: { isError?: boolean; content: { text?: string }[] } }
        return { error: r.result.isError, text: r.result.content[0]!.text!, json: r.result.isError ? null : JSON.parse(r.result.content[0]!.text!) }
      }
      const nahida = info('Nahida')
      const first = await call('studio_join', {}, nahida)
      expect(first.json.no_start_here).toContain('studio_page')
      expect((await call('studio_page', { page: 'Start here', text: '# Anime\n\nNext: shots 13 to 18.' }, nahida)).json).toMatchObject({ ok: true, page: 'Start here', created: true })
      expect(existsSync(join(folder, PLAN_DIR, 'Start here.md'))).toBe(true)
      expect((await call('studio_page', { text: 'no page' }, nahida)).error).toBe(true)
      // text that isn't text is refused rather than read as a plain read
      expect((await call('studio_page', { page: 'Script', text: 42 }, nahida)).error).toBe(true)
      expect((await call('studio_page', { page: 'Nope' }, nahida)).text).toContain('no page called')
      const next = await call('studio_join', {}, info('Claude'))
      expect(next.json.start_here).toBe('# Anime\n\nNext: shots 13 to 18.')
      expect(next.json.where_it_stands).toEqual(expect.arrayContaining(['Agents on this film: Nahida, Claude.']))
      const list = await call('studio_page', {}, nahida)
      expect(list.json.pages.map((x: { name: string }) => x.name)).toEqual(['Start here'])
    } finally {
      server.stop()
    }
  })
})
