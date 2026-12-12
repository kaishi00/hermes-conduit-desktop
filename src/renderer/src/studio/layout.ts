/** Pure helpers for the Studio window's layout and its Bring in an agent sheet. */
import { stripTile, type CutState } from '../../../shared/studio'

/** Where each item sits on the strip: from its start to the next one's (crossfades overlap, so lengths alone overrun the Cut). */
export function stripSpans(c: Pick<CutState, 'items'> & Partial<Pick<CutState, 'starts' | 'frames'>>): { from: number; to: number }[] {
  const starts = c.starts?.length === c.items.length ? c.starts : c.items.reduce<number[]>((acc, it, i) => [...acc, i ? acc[i - 1] + (c.items[i - 1].out - c.items[i - 1].in) - it.xfadeIn : 0], [])
  const end = c.frames || (c.items.length ? starts[starts.length - 1] + c.items[c.items.length - 1].out - c.items[c.items.length - 1].in : 0)
  return starts.map((from, i) => ({ from, to: i + 1 < starts.length ? starts[i + 1] : end }))
}

/** The picture strip's height, px: studio.css's .strip is this tall (test/studioTokens.test.ts holds them together). */
export const STRIP_PX_H = 64

/** Seconds between ruler ticks: about one every 90 px. */
export function tickStep(seconds: number, px: number): number {
  const want = (seconds * 90) / Math.max(1, px)
  return [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => s >= want) ?? 600
}

/**
 * The stills a shot's span on a strip shows, from its render's filmstrip: one per tile-width of the span (at the
 * strip's height, 16:9), each the filmstrip tile nearest the middle of its part of the shot, and where in the
 * filmstrip image that tile sits. Never fewer than one, so a short shot keeps a picture.
 */
export function stripStills(o: { in: number; out: number; width: number; height: number; strip: { every: number; count: number } }): { tile: number; x: number; w: number }[] {
  const tw = (o.height * 16) / 9
  const n = Math.max(1, Math.round(o.width / tw))
  const w = o.width / n
  return Array.from({ length: n }, (_, k) => {
    const frame = o.in + ((k + 0.5) * (o.out - o.in)) / n
    return { tile: stripTile(o.strip, frame), x: k * w, w }
  })
}

/** The add-once config as Codex's ~/.codex/config.toml wants it (TOML; JSON strings are valid TOML basic strings). */
export function codexToml(json: string): string {
  try {
    const e = (JSON.parse(json) as { mcpServers: Record<string, { command: string; args?: string[]; env?: Record<string, string> }> }).mcpServers['conduit-studio']
    const q = (x: string) => JSON.stringify(x)
    const env = Object.entries(e.env ?? {}).map(([k, val]) => `${k} = ${q(val)}`)
    return ['[mcp_servers.conduit-studio]', `command = ${q(e.command)}`, `args = [${(e.args ?? []).map(q).join(', ')}]`, ...(env.length ? [`env = { ${env.join(', ')} }`] : [])].join('\n')
  } catch {
    return ''
  }
}
