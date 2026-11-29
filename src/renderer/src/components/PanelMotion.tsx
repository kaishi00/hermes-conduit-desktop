import { useRef, type ReactNode } from 'react'
import { usePanelPresence, type PanelEdge } from '../state/panelMotion'

/**
 * A panel that slides in and out: what it's given shows, and when that
 * becomes null the last panel stays, inert, until it has slid away.
 */
export function PanelPresence({ edge, children }: { edge: PanelEdge; children: ReactNode }) {
  const shown = children !== null && children !== undefined && children !== false
  const last = useRef<ReactNode>(children)
  if (shown) last.current = children
  const { holder, present, leaving } = usePanelPresence(shown, edge)
  if (!present) last.current = null
  return (
    <div className="panel-motion" ref={holder} inert={leaving || undefined} aria-hidden={leaving || undefined}>
      {shown ? children : present ? last.current : null}
    </div>
  )
}
