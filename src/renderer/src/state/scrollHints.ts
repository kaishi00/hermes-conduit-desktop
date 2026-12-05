import { useEffect, useState, type RefObject } from 'react'
import { motionStill } from './panelMotion'

/** Which ends of a scroller have more past them. Half a pixel of rounding is not "more". */
export type ScrollHints = { up: boolean; down: boolean }

export function scrollHintsOf(box: { scrollTop: number; clientHeight: number; scrollHeight: number }): ScrollHints {
  const room = box.scrollHeight - box.clientHeight
  if (room <= 1) return { up: false, down: false }
  return { up: box.scrollTop > 1, down: box.scrollTop < room - 1 }
}

/** A click on a hint: one page (most of what shows) toward that end, gliding unless Reduce Motion is on. */
export function pageScroller(box: HTMLElement, direction: -1 | 1): void {
  box.scrollBy({ top: direction * Math.max(box.clientHeight * 0.8, 40), behavior: motionStill() ? 'auto' : 'smooth' })
}

/**
 * Whether a scroller has more above and below it, re-read on scroll, on a resize of the box or of what it
 * holds, and when its children change (a bot added, the window made shorter).
 */
export function useScrollHints(scroller: RefObject<HTMLElement | null>): ScrollHints {
  const [hints, setHints] = useState<ScrollHints>({ up: false, down: false })
  useEffect(() => {
    const box = scroller.current
    if (!box) return
    const read = () => {
      const next = scrollHintsOf(box)
      setHints(now => (now.up === next.up && now.down === next.down ? now : next))
    }
    read()
    box.addEventListener('scroll', read, { passive: true })
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    const watch = () => {
      resize?.disconnect()
      resize?.observe(box)
      for (const child of Array.from(box.children)) resize?.observe(child)
    }
    watch()
    const change = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      watch()
      read()
    })
    change?.observe(box, { childList: true })
    return () => {
      box.removeEventListener('scroll', read)
      resize?.disconnect()
      change?.disconnect()
    }
  }, [scroller])
  return hints
}
