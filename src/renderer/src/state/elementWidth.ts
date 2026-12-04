import { useCallback, useEffect, useState } from 'react'

/**
 * The room inside an element (its width less its padding) as it's laid out,
 * kept as it changes (a window resized, a panel opened beside it): for a
 * control that draws differently when it has less room, as the chat header
 * and the side panel's filters do (desktop issue 1155). Null until the
 * element is drawn. Rounded to a whole pixel, so a resize that moves it by
 * less draws nothing again.
 */
export function useElementWidth<T extends HTMLElement>(): [(element: T | null) => void, number | null] {
  const [element, setElement] = useState<T | null>(null)
  const [width, setWidth] = useState<number | null>(null)
  const ref = useCallback((next: T | null) => setElement(next), [])
  useEffect(() => {
    if (!element) {
      setWidth(null)
      return
    }
    const style = getComputedStyle(element)
    setWidth(Math.round(element.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0')))
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const box = entries[entries.length - 1]?.contentRect
      if (box) setWidth(Math.round(box.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [ref, width]
}
