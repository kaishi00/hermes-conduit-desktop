import { useEffect, useRef } from 'react'

const onScreen = (el: HTMLElement) =>
  !el.closest('[inert], [aria-hidden="true"]') && (typeof el.checkVisibility === 'function' ? el.checkVisibility({ visibilityProperty: true }) : true)

/** Whether nothing on screen has the keyboard: the page itself has it, or something that is hidden now. */
export const keyboardIsNowhere = (doc: Document = document) => {
  const at = doc.activeElement as HTMLElement | null
  return !at || at === doc.body || !onScreen(at)
}

/** Puts the keyboard on `find()`'s answer once what's changing is drawn, unless something on screen has it by then. */
export function focusIfNowhere(find: () => HTMLElement | null | undefined): void {
  setTimeout(() => {
    if (keyboardIsNowhere()) find()?.focus({ preventScroll: true })
  }, 0)
}

/** The chat's message box, else the section itself, whose name a screen reader then says. */
export function sectionStart(doc: Document = document): HTMLElement | null {
  const main = [...doc.querySelectorAll<HTMLElement>('main')].find(onScreen)
  if (!main) return null
  const box = main.matches('.chat') ? main.querySelector<HTMLElement>('.composer-wrap textarea') : null
  if (box && onScreen(box)) return box
  main.tabIndex = -1
  return main
}

/**
 * Another section by its shortcut hid what had the keyboard, and the next Tab began at the window's start. It goes to
 * the section shown. A press on the rail keeps it on the rail's button, as before.
 */
export function useSectionFocus(section: string): void {
  const shown = useRef(section)
  useEffect(() => {
    if (shown.current === section) return
    shown.current = section
    focusIfNowhere(sectionStart)
  }, [section])
}
