/** Pure helpers for the Studio window's layout and its Bring in an agent sheet. */
import type { CutState } from '../../../shared/studio'

/** Where each item sits on the strip: from its start to the next one's (crossfades overlap, so lengths alone overrun the Cut). */
export function stripSpans(c: Pick<CutState, 'items'> & Partial<Pick<CutState, 'starts' | 'frames'>>): { from: number; to: number }[] {
  const starts = c.starts?.length === c.items.length ? c.starts : c.items.reduce<number[]>((acc, it, i) => [...acc, i ? acc[i - 1] + (c.items[i - 1].out - c.items[i - 1].in) - it.xfadeIn : 0], [])
  const end = c.frames || (c.items.length ? starts[starts.length - 1] + c.items[c.items.length - 1].out - c.items[c.items.length - 1].in : 0)
  return starts.map((from, i) => ({ from, to: i + 1 < starts.length ? starts[i + 1] : end }))
}

/** Seconds between ruler ticks: about one every 90 px. */
export function tickStep(seconds: number, px: number): number {
  const want = (seconds * 90) / Math.max(1, px)
  return [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => s >= want) ?? 600
}

/**
 * How many stills a span of the Cut's strip shows: about one per 96 px of the span's own width,
 * and at most about 24 frames across the whole strip (each is a video element seeking the Cut file).
 * Always at least one, never more than eight.
 */
export function stripThumbs(spanWidth: number, stripPx: number): number {
  return Math.max(1, Math.min(8, Math.round(spanWidth / Math.max(96, stripPx / 24))))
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
