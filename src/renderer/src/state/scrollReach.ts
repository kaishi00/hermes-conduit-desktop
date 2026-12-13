import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * Whether a box has more to show than its height (issue 1746): the test the
 * browser makes for a scroller, with a pixel of slack for rounding.
 */
export function overflows(box: { scrollHeight: number; clientHeight: number }): boolean {
  return box.scrollHeight > box.clientHeight + 1
}

/** What a box needs to be a tab stop with a name; nothing while it fits. */
export type ScrollReach = { tabIndex?: 0; role?: 'group'; 'aria-label'?: string }

export const reachProps = (reach: boolean, label: string): ScrollReach => (reach ? { tabIndex: 0, role: 'group', 'aria-label': label } : {})

/**
 * A box that scrolls when its text is taller than it. Chromium doesn't make an
 * `overflow: auto` box focusable, so a reason or a command past the cut could
 * only be read with a wheel or a trackpad (issue 1746). The box becomes a tab
 * stop, a named group a keyboard can scroll, only while it overflows: a tab
 * stop on a short reason would be noise. Measured on mount, again when the text
 * changes, and on every resize, since a narrower box rewraps the text. The box
 * must mount and unmount with `content` (the JSX condition every call site uses),
 * since the element is measured when the text changes, not when the ref changes.
 */
export function useScrollReach<T extends HTMLElement>(
  label: string,
  content: string | null | undefined
): { ref: RefObject<T | null>; reach: ScrollReach } {
  const ref = useRef<T>(null)
  const [reached, setReached] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    const measure = () => setReached(el ? overflows(el) : false)
    measure()
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [content])
  return { ref, reach: reachProps(reached, label) }
}
