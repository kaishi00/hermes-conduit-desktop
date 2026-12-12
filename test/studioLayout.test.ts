import { describe, expect, it } from 'vitest'
import { codexToml, stripSpans, stripStills, tickStep } from '../src/renderer/src/studio/layout'

const item = (id: string, inF: number, out: number, xfadeIn = 0) => ({ id, hash: id, version: 1, in: inF, out, xfadeIn })

describe('Studio layout', () => {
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
