import { insideGenuiRect, type GenuiRect, type GenuiSlot } from '../../../shared/genuiInline'

const bounds = (e: Element): GenuiRect => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height } }
const intersect = (a: GenuiRect, b: GenuiRect): GenuiRect => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y)
  return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y }
}
const visible = (e: Element): boolean => {
  const s = getComputedStyle(e), r = e.getBoundingClientRect()
  return s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) > 0 && r.width > 0 && r.height > 0
}
/** Fail closed on partial clipping and common host overlays. Hit testing is
 * sampled, not a proof that arbitrary React overlays cannot race the view.
 * Native inline is deliberately opt-in and has NO Hermes action capability. */
export function sampleGenuiSlot(slot: HTMLElement): GenuiSlot | null {
  if (!slot.isConnected || document.hidden || !visible(slot)) return null
  if (Array.from(document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="menu"], [role="listbox"]')).some(visible)) return null
  const viewport = { x: 0, y: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }
  const rect = bounds(slot)
  let clip = viewport
  for (let e = slot.parentElement; e; e = e.parentElement) {
    const s = getComputedStyle(e)
    if (!visible(e) || s.transform !== 'none' || s.clipPath !== 'none') return null
    // Clip to each actual scroll container's client box (exclude its scrollbar).
    if (['hidden', 'clip', 'auto', 'scroll'].some(v => s.overflowX === v || s.overflowY === v)) {
      const r = e.getBoundingClientRect()
      clip = intersect(clip, { x: r.x + e.clientLeft, y: r.y + e.clientTop, width: e.clientWidth, height: e.clientHeight })
    }
  }
  if (!insideGenuiRect(rect, clip) || rect.width < 100 || rect.height < 80) return null
  for (const x of [.01, .25, .5, .75, .99]) for (const y of [.01, .25, .5, .75, .99]) {
    const top = document.elementFromPoint(rect.x + x * rect.width, rect.y + y * rect.height)
    if (!top || !slot.contains(top)) return null
  }
  return { rect, clip, viewport }
}
