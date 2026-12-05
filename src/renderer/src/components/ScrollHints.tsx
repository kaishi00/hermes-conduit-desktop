import type { RefObject, WheelEvent } from 'react'
import { t } from '@shared/i18n'
import { pageScroller, useScrollHints } from '../state/scrollHints'
import { Icon } from './icons'

/**
 * A chevron over the top and over the bottom of a scrolling strip of faces, only while there is more past
 * that end: a click scrolls a page, and the chevron is gone at the end. The strip's parent is position: relative
 * and the strip has no scrollbar, so without this nothing says it goes on.
 */
export function ScrollHints({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const { up, down } = useScrollHints(scroller)
  const page = (direction: -1 | 1) => () => scroller.current && pageScroller(scroller.current, direction)
  // The chip sits beside the scroller, not in it, so the wheel over it is handed on to the strip.
  const wheel = (e: WheelEvent<HTMLButtonElement>) => scroller.current?.scrollBy({ top: e.deltaY })
  return (
    <>
      {up ? (
        <button type="button" className="scroll-hint up" aria-label={t('Scroll up')} title={t('Scroll up')} onClick={page(-1)} onWheel={wheel}>
          <Icon name="chevronUp" />
        </button>
      ) : null}
      {down ? (
        <button type="button" className="scroll-hint down" aria-label={t('Scroll down')} title={t('Scroll down')} onClick={page(1)} onWheel={wheel}>
          <Icon name="chevronDown" />
        </button>
      ) : null}
    </>
  )
}
