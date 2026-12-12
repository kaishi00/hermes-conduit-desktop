import { describe, expect, it } from 'vitest'
import { agoOf, boardRows, codexToml, cutDifferences, isOlder, mmss, stripSpans, stripStills, tickStep } from '../src/renderer/src/studio/layout'
import { slotVersion, type ShelfItem } from '../src/shared/studio'

const item = (id: string, inF: number, out: number, xfadeIn = 0) => ({ id, hash: id, version: 1, in: inF, out, xfadeIn })

describe('Studio layout', () => {
  it('orders passes as they were kept, the Working Cut after them all, the Approved Cut outside the order', () => {
    const v = { passes: [{ id: 'P-1' }, { id: 'P-2' }] }
    expect(isOlder(v, 'P-1', 'P-2')).toBe(true)
    expect(isOlder(v, 'P-2', 'working')).toBe(true)
    expect(isOlder(v, 'working', 'P-1')).toBe(false)
    expect(isOlder(v, 'approved', 'P-1')).toBe(false)
    expect(isOlder(v, 'P-1', 'approved')).toBe(false)
  })

  it('lays the strip out by where each scene starts, so a crossfade does not stretch it past the Cut', () => {
    // a 75-frame scene, then a 75-frame scene crossfading in over 8 frames: the Cut is 142 frames
    const c = { frames: 142, starts: [0, 67], items: [item('c13', 15, 90), item('c14', 0, 75, 8)] }
    expect(stripSpans(c)).toEqual([
      { from: 0, to: 67 },
      { from: 67, to: 142 }
    ])
  })

  it('splits a 4 s and a 3 s clip 4:3 and fills the strip', () => {
    const spans = stripSpans({ frames: 210, starts: [0, 120], items: [item('a', 0, 120), item('b', 0, 90)] })
    expect(spans.map(s => s.to - s.from)).toEqual([120, 90])
    expect(spans[spans.length - 1].to).toBe(210)
  })

  it('works the starts out from the lengths when a Cut has none', () => {
    expect(stripSpans({ items: [item('a', 0, 60), item('b', 10, 70, 6)] })).toEqual([
      { from: 0, to: 54 },
      { from: 54, to: 114 }
    ])
  })

  it('spaces ruler ticks about 90 px apart', () => {
    expect(tickStep(4.73, 1000)).toBe(0.5)
    expect(tickStep(45, 900)).toBe(5)
    expect(tickStep(3600, 900)).toBe(600)
  })

  it('writes the same config as TOML for Codex, Windows paths escaped', () => {
    const json = JSON.stringify({
      mcpServers: { 'conduit-studio': { command: 'C:\\Users\\Me\\AppData\\Local\\Programs\\conduit-desktop\\Conduit.exe', args: ['C:\\x\\studio-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } } }
    })
    expect(codexToml(json)).toBe(
      ['[mcp_servers.conduit-studio]', 'command = "C:\\\\Users\\\\Me\\\\AppData\\\\Local\\\\Programs\\\\conduit-desktop\\\\Conduit.exe"', 'args = ["C:\\\\x\\\\studio-mcp.js"]', 'env = { ELECTRON_RUN_AS_NODE = "1" }'].join('\n')
    )
    expect(codexToml('not json')).toBe('')
  })

  it('draws a span of the strip from its render filmstrip, one still per tile width, each from its own part of the shot', () => {
    // a 64 px strip shows 16:9 stills about 114 px wide; a 340 px span holds three
    const strip = { every: 8, count: 15 }
    const st = stripStills({ in: 0, out: 120, width: 340, height: 64, strip })
    expect(st.map(s => s.tile)).toEqual([3, 8, 13])
    expect(st[1].x).toBeCloseTo(340 / 3)
    expect(st[2].w).toBeCloseTo(340 / 3)
  })

  it('keeps one still on a span narrower than a tile, and never reads past the filmstrip', () => {
    expect(stripStills({ in: 30, out: 40, width: 20, height: 64, strip: { every: 8, count: 15 } })).toEqual([{ tile: 4, x: 0, w: 20 }])
    // a trimmed shot from deep in a render: tiles stop at the last one made
    expect(stripStills({ in: 100, out: 200, width: 120, height: 64, strip: { every: 8, count: 15 } })[0].tile).toBe(14)
  })
})

describe('what changed between two Cuts', () => {
  const item = (id: string, version: number, len: number) => ({ id, hash: `${id}${version}`, version, in: 0, out: len, xfadeIn: 0 })
  it('names shots added and taken out, other versions and shots held longer or shorter, in the film\'s order', () => {
    const a = { fps: 30, starts: [0, 90, 150, 240], items: [item('open', 1, 90), item('wet', 2, 60), item('talk', 3, 90), item('card', 1, 60)] }
    const b = { fps: 30, items: [item('open', 1, 90), item('wet', 1, 36), item('cut', 1, 30), item('talk', 3, 120)] }
    expect(cutDifferences(a, b)).toEqual([
      { scene: 'wet', frame: 90, kind: 'version', version: [2, 1] },
      { scene: 'wet', frame: 90, kind: 'longer', seconds: 0.8 },
      { scene: 'talk', frame: 150, kind: 'shorter', seconds: 1 },
      { scene: 'cut', frame: 150, kind: 'removed' },
      { scene: 'card', frame: 240, kind: 'added' }
    ])
  })
  it('compares lengths at each Cut\'s own rate', () => {
    expect(cutDifferences({ fps: 24, starts: [0], items: [item('x', 1, 48)] }, { fps: 30, items: [item('x', 1, 60)] })).toEqual([])
  })
})

describe('the Board\'s rows', () => {
  const cut = { items: ['s1', 's2', 's3', 's4', 's5', 's6'].map(id => ({ id, hash: id, version: 1, in: 0, out: 30, xfadeIn: 0 })) }
  it('gives each beat the shots from its scene up to the next beat\'s, and a row to shots before the first', () => {
    const board = [
      { id: 'b1', title: 'Arrival', scene: 's3' },
      { id: 'b2', title: 'Reveal', scene: 's5' },
      { id: 'b3', title: 'End card' }
    ]
    expect(boardRows(board, cut).map(r => [r.beat?.id ?? null, r.shots])).toEqual([
      [null, [0, 1]],
      ['b1', [2, 3]],
      ['b2', [4, 5]],
      ['b3', []]
    ])
  })
  it('shows a scene two beats name once, under the first of them', () => {
    const board = [
      { id: 'b1', title: 'Arrival', scene: 's1' },
      { id: 'b2', title: 'Still arriving', scene: 's1' },
      { id: 'b3', title: 'Reveal', scene: 's4' }
    ]
    expect(boardRows(board, cut).map(r => [r.beat?.id ?? null, r.shots])).toEqual([
      ['b1', [0, 1, 2]],
      ['b2', []],
      ['b3', [3, 4, 5]]
    ])
  })
  it('shows the film shot by shot when no beats were laid', () => {
    expect(boardRows([], cut, 4).map(r => r.shots)).toEqual([[0, 1, 2, 3], [4, 5]])
  })

  it('says how long ago in the unit a person would, and film lengths as minutes and seconds', () => {
    const now = 10 * 86_400_000
    expect(agoOf(now - 20_000, now)).toEqual([0, 'now'])
    expect(agoOf(now - 2 * 60_000, now)).toEqual([2, 'min'])
    expect(agoOf(now - 3 * 3_600_000, now)).toEqual([3, 'h'])
    expect(agoOf(now - 86_400_000, now)).toEqual([1, 'day'])
    expect(agoOf(now + 5_000, now)).toEqual([0, 'now'])
    expect(mmss(244.6)).toBe('4:04')
    expect(mmss(59)).toBe('0:59')
  })
})

describe('a shelf slot', () => {
  const item = (version: number, approved = false): ShelfItem => ({ id: `v${version}`, sha: '', slot: 'logo', title: 'Logo', kind: 'image', note: '', by: 'a', version, approved, created: version, file: `logo-v${version}.png`, bytes: 1 })
  it('stands for its approved version, else its newest, in whatever order the shelf keeps them', () => {
    expect(slotVersion([item(3), item(2), item(1)])?.version).toBe(3)
    expect(slotVersion([item(1), item(3), item(2)])?.version).toBe(3)
    expect(slotVersion([item(3), item(2, true), item(1)])?.version).toBe(2)
    expect(slotVersion([])).toBeUndefined()
  })
})
