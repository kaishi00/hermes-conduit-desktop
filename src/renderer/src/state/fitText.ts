import { useLayoutEffect, useRef } from 'react'

/**
 * How much to shrink text whose widest unbreakable run (`scrollWidth`) is wider than its box (`clientWidth`),
 * never below `min`: 1 when it fits (issue 4023, a pinned tile's "Archimedes" cut to "Archim…").
 */
export function fitScale(clientWidth: number, scrollWidth: number, min: number): number {
  if (clientWidth <= 0 || scrollWidth <= clientWidth + 0.5) return 1
  return Math.max(min, Math.floor((clientWidth / scrollWidth) * 100) / 100)
}

/**
 * Shrinks the element's font until its widest word fits its width, down to `min` of its size, measured again
 * when `text` changes or the element is resized. The CSS decides where lines may break: a name wraps between
 * words, a state stays on one line.
 */
export function useFitWidth<T extends HTMLElement>(text: string, min: number) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.fontSize = ''
      el.classList.remove('fit-cut')
      const scale = fitScale(el.clientWidth, el.scrollWidth, min)
      if (scale < 1) el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * scale}px`
      // Still too wide at its least size: one line ending in "…", never a word cut mid-letter.
      if (el.scrollWidth > el.clientWidth + 0.5) el.classList.add('fit-cut')
    }
    fit()
    let width = el.clientWidth
    const watch = new ResizeObserver(() => {
      // Only the box's width decides; a font change of our own changes its height.
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit()
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [text, min])
  return ref
}
