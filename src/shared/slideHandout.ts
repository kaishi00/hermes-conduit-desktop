import { pageColor } from './pageTheme'

/** The printable copy contains only the lines reviewed in Conduit. No page markup, assets or storage. */
export type SlideHandout = { slides: string[][]; accent: string; dark: boolean }
export type HandoutResult = 'saved' | 'cancelled' | 'exists' | 'too-large' | 'failed'

export function validHandout(value: unknown): value is SlideHandout {
  if (!value || typeof value !== 'object') return false
  const { slides, accent, dark } = value as SlideHandout
  if (typeof dark !== 'boolean' || typeof accent !== 'string' || accent.length > 80) return false
  if (!Array.isArray(slides) || !slides.length || slides.length > 100) return false
  let size = 0
  for (const slide of slides) {
    if (!Array.isArray(slide) || !slide.length || slide.length > 60) return false
    for (const line of slide) {
      if (typeof line !== 'string' || line.length > 4096 || !line.trim()) return false
      size += line.length
      if (size > 120000) return false
    }
  }
  return true
}

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Fixed 12 × 9 inch paper. The print renderer checks each page for overflow before saving. */
export function handoutHtml({ slides, accent, dark }: SlideHandout): string {
  const pages = slides.map(([heading, ...body], i) =>
    `<section><header>${i + 1} / ${slides.length}</header><article><h1 dir="auto">${escapeText(heading!)}</h1>` +
    body.map(line => `<p dir="auto">${escapeText(line)}</p>`).join('') + '</article></section>'
  )
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
@page{size:12in 9in;margin:0}
body{margin:0;font:26px/1.38 system-ui,sans-serif;color:${dark ? '#f6f7fb' : '#192338'};-webkit-print-color-adjust:exact}
section{box-sizing:border-box;width:12in;height:9in;padding:62px 76px;background:${dark ? '#151d2c' : '#fff'};display:flex;flex-direction:column}
section+section{break-before:page}
header{font:600 18px system-ui,sans-serif;font-variant-numeric:tabular-nums;border-top:6px solid ${pageColor(accent) ?? '#6275cd'};padding:16px 0 32px}
article{margin:auto 0;overflow-wrap:anywhere}
h1{font-size:1.85em;line-height:1.14;margin:0;letter-spacing:-.025em}
p{margin:.55em 0 0}
</style><body>${pages.join('')}</body>`
}
