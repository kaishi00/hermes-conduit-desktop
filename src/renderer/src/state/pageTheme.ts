import { useSyncExternalStore } from 'react'
import type { PageTheme } from '@shared/pageTheme'
import { ACCENT_CHANGED } from './appearance'

/**
 * Conduit's look as a drawn page is told it (`@shared/pageTheme`): read from
 * the window's own colors, so the accent picked in Appearance and the light or
 * dark the system gives come along. It changes with either, and the pages
 * shown draw again in the new look.
 */

const LIGHT = '(prefers-color-scheme: light)'

let snapshot: PageTheme | null = null
let key = ''

function read(): PageTheme | null {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return null
  const style = getComputedStyle(document.documentElement)
  const value = (name: string) => style.getPropertyValue(name).trim()
  const theme: PageTheme = {
    light: typeof matchMedia === 'function' && matchMedia(LIGHT).matches,
    foreground: value('--text'),
    mutedForeground: value('--text-3'),
    accent: value('--accent'),
    border: value('--line-strong'),
    card: value('--surface'),
    background: value('--backdrop')
  }
  const next = JSON.stringify(theme)
  // The same look keeps the same object, so the frames showing it aren't drawn again.
  if (next !== key) {
    key = next
    snapshot = theme
  }
  return snapshot
}

function subscribe(changed: () => void): () => void {
  const media = typeof matchMedia === 'function' ? matchMedia(LIGHT) : null
  media?.addEventListener?.('change', changed)
  window.addEventListener(ACCENT_CHANGED, changed)
  return () => {
    media?.removeEventListener?.('change', changed)
    window.removeEventListener(ACCENT_CHANGED, changed)
  }
}

export function usePageTheme(): PageTheme | null {
  return useSyncExternalStore(subscribe, read, () => null)
}
