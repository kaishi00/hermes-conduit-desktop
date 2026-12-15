// A film whose folder was removed outside Studio (desktop#1865): its writers refuse rather than make the folder again,
// and the film says once in its Activity that changes are no longer saved.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Production, type AgentReach, type SceneRenderer } from '../src/main/studio/production'
import { FOLDER_GONE, PLAN_DIR } from '../src/main/studio/pages'

let dirs: string[] = []
let alive: Production[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'studio-gone-'))
  dirs.push(d)
  return d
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

describe('a film whose folder went', () => {
  it('refuses the Board, page and copies writes instead of making the folder again, and says so once in Activity', async () => {
    const folder = tmp()
    const p = production(folder)
    p.writePage('you', 'Script', '# Script')
    rmSync(folder, { recursive: true, force: true })
    expect(() => p.setBoardFrom([], 'you')).toThrow(FOLDER_GONE)
    expect(() => p.writePage('you', 'Script', '# Script again')).toThrow(FOLDER_GONE)
    expect(() => p.writePage('you', 'Script', 'more', { append: true })).toThrow(FOLDER_GONE)
    expect(() => p.markCopies([{ file: 'a.mp4', of: null }], { files: true, by: 'you' })).toThrow(FOLDER_GONE)
    expect(existsSync(folder)).toBe(false)
    // the save from the 30 ms timer skips silently: the film says so once, in its Activity log
    p.changed()
    await new Promise(r => setTimeout(r, 80))
    p.changed()
    await new Promise(r => setTimeout(r, 80))
    expect(p.view('', null).log.filter(l => l.m.includes('folder is gone'))).toHaveLength(1)
    expect(existsSync(folder)).toBe(false)
  })

  it('says once per gone episode: a save that works again lets the next gone folder say its line', async () => {
    const folder = tmp()
    const p = production(folder)
    p.writePage('you', 'Script', '# Script')
    const gone = () => p.view('', null).log.filter(l => l.m.includes('folder is gone'))
    rmSync(folder, { recursive: true, force: true })
    p.changed()
    await new Promise(r => setTimeout(r, 80))
    expect(gone()).toHaveLength(1)
    // the folder is back (mounted again): saves work silently
    mkdirSync(p.data, { recursive: true })
    p.changed()
    await new Promise(r => setTimeout(r, 80))
    expect(gone()).toHaveLength(1)
    expect(existsSync(join(p.data, 'state.json'))).toBe(true)
    // gone a second time: the film is told again
    rmSync(folder, { recursive: true, force: true })
    p.changed()
    await new Promise(r => setTimeout(r, 80))
    expect(gone()).toHaveLength(2)
  })

  it('refuses a plan write into a gone folder with FOLDER_GONE, not a raw missing-file error', () => {
    const folder = tmp()
    const p = production(folder)
    writeFileSync(join(folder, 'a.mp4'), 'x')
    p.setPlan({ page: null, scenes: [{ id: 'a', file: 'a.mp4' }], music: null })
    rmSync(folder, { recursive: true, force: true })
    expect(() => p.setPlan({ page: null, scenes: [], music: null })).toThrow(FOLDER_GONE)
    // a refused plan change from an agent leaves no Activity line behind
    expect(() => p.setPlanFrom({ rate: 24 }, { files: false, by: 'Eric' })).toThrow(FOLDER_GONE)
    expect(() => p.setMusic(null)).toThrow(FOLDER_GONE)
    expect(() => p.addClips([join(folder, 'a.mp4')])).toThrow(FOLDER_GONE)
    expect(p.view('', null).log.some(l => l.m.includes("changed the Cut's plan") || l.m.includes('no music') || l.m.includes('added 1 clip'))).toBe(false)
    expect(existsSync(folder)).toBe(false)
  })

  it('refuses to try a suggestion in a gone folder and keeps no pass behind', async () => {
    const folder = tmp()
    const p = production(folder)
    for (const f of ['a.mp4', 'b.mp4']) writeFileSync(join(folder, f), 'x')
    p.setPlan({ page: null, scenes: [{ id: 'a', file: 'a.mp4' }, { id: 'b', file: 'b.mp4' }], music: null })
    const a = p.join({ kind: 'hermes', name: 'Nahida', profile: 'nahida' })
    const s = await p.suggest(a.id, { text: 'Drop the second shot', plan: { remove: ['b'] } }, { files: false })
    const passes = p.view('', null).passes.length
    rmSync(folder, { recursive: true, force: true })
    expect(() => p.trySuggestion(s.id)).toThrow(FOLDER_GONE)
    expect(p.view('', null).passes).toHaveLength(passes)
    expect(p.view('', null).notes.find(n => n.id === s.id)?.suggest?.state).toBe('open')
    expect(existsSync(folder)).toBe(false)
  })

  it('refuses to dismiss a tried suggestion while the folder is gone, and still undoes it once the folder is back', async () => {
    const folder = tmp()
    const p = production(folder)
    for (const f of ['a.mp4', 'b.mp4']) writeFileSync(join(folder, f), 'x')
    p.setPlan({ page: null, scenes: [{ id: 'a', file: 'a.mp4' }, { id: 'b', file: 'b.mp4' }], music: null })
    const a = p.join({ kind: 'hermes', name: 'Nahida', profile: 'nahida' })
    const s = await p.suggest(a.id, { text: 'Drop the second shot', plan: { remove: ['b'] } }, { files: false })
    p.trySuggestion(s.id)
    expect(p.plan().scenes.map(x => x.id)).toEqual(['a'])
    const cut = readFileSync(join(p.data, 'cut.json'), 'utf8')
    rmSync(folder, { recursive: true, force: true })
    // the folder is gone: the undo is refused, not taken as "the plan changed", and the suggestion stays trying
    await expect(p.dismissSuggestion(s.id)).rejects.toThrow(FOLDER_GONE)
    expect(p.view('', null).notes.find(n => n.id === s.id)?.suggest?.state).toBe('trying')
    // the folder comes back with what it held: the undo goes through and the plan is as it was
    mkdirSync(p.data, { recursive: true })
    writeFileSync(join(p.data, 'cut.json'), cut)
    await p.dismissSuggestion(s.id)
    expect(p.view('', null).notes.find(n => n.id === s.id)?.suggest?.state).toBe('dismissed')
    expect(p.plan().scenes.map(x => x.id)).toEqual(['a', 'b'])
  })

  it('does not keep a page version in a data folder that went', () => {
    const folder = tmp()
    const p = production(folder)
    p.writePage('you', 'Script', '# Script')
    rmSync(p.data, { recursive: true, force: true })
    writeFileSync(join(folder, PLAN_DIR, 'Script.md'), '# Changed outside Studio')
    expect(() => p.pages.notice()).toThrow(FOLDER_GONE)
    expect(existsSync(p.data)).toBe(false)
    // the page itself is still readable in the folder
    expect(readFileSync(join(folder, PLAN_DIR, 'Script.md'), 'utf8')).toBe('# Changed outside Studio')
  })
})
