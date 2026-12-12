/**
 * What a window plays of a Cut, shared by the Stage and the Cut: a Working Cut an agent replaces while the person
 * watches never swaps under them (it waits to be shown), and showing it keeps their place by shot, not by time.
 */
import { useEffect, useState } from 'react'
import type { CutState, StudioView } from '@shared/studio'
import { cutOf, host } from './api'

export { carry, placeOf } from './layout'

/**
 * The Cut a window shows for `pick`, and the newer one waiting when the Working Cut changed while the person was
 * watching (`watching`: playing, or anywhere but the first frame). The file shown stays on disk while it's shown.
 */
export function useShownCut(v: StudioView, pick: string, watching: boolean): { c: CutState | undefined; live: CutState | undefined; newer: boolean; show: () => void } {
  const live = cutOf(v, pick)
  const [shown, setShown] = useState<{ pick: string; cut: CutState | undefined } | null>(null)
  useEffect(() => {
    setShown(s => (!s || s.pick !== pick || pick !== 'working' || !live || !s.cut || !s.cut.file || s.cut.key === live.key || !watching ? { pick, cut: live } : s))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, pick])
  const c = shown?.pick === pick ? shown.cut : live
  const newer = pick === 'working' && !!live?.key && !!live.file && !!c?.key && c.key !== live.key
  const file = c?.file ?? null
  useEffect(() => {
    void host().act(v.id, { op: 'showing', file })
    return () => void host().act(v.id, { op: 'showing', file: null })
  }, [v.id, file])
  return { c, live, newer, show: () => setShown({ pick, cut: live }) }
}

/** Tells the window which Working Cut is on screen while this part shows it, and that none is once it's gone. */
export function useReportShown(c: CutState | undefined, onShown: ((c: CutState | undefined) => void) | undefined): void {
  useEffect(() => {
    onShown?.(c)
  }, [c, onShown])
  useEffect(() => () => onShown?.(undefined), [onShown])
}
