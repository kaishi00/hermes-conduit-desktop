// A film whose folder was removed outside Studio (desktop#1865): its writers refuse rather than make the folder again,
// and the film says once in its Activity that changes are no longer saved.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
