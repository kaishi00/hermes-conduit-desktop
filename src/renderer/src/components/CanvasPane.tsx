/**
 * Conduit Canvas live interactive vector panel for Conduit for Desktop.
 *
 * Mounts the shared zero-dependency ELK-compatible SVG runtime (`canvas/runtime.js`),
 * polls/syncs live host revisions while open, supports user drag-to-pin, undo/redo,
 * named snapshots, auto-enrich background toggle, and 2x PNG raster upload.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReadableAtom } from 'nanostores'
import ConduitCanvasRuntime, { type CanvasController } from '../canvas/runtime'
import {
  $activeCanvasDoc,
  $activeCanvasId,
  $canvasLastActor,
  $canvasOpen,
  commitCanvasUserOp,
  fetchCanvas,
  redoCanvas,
  saveCanvasSnapshot,
  undoCanvas,
  uploadCanvasRaster
} from '../state/conduitCanvas'

function useAtom<T>(store: ReadableAtom<T>): T {
  return useSyncExternalStore(
    cb => store.listen(() => cb()),
    () => store.get()
  )
}

export interface CanvasPaneProps {
  profile?: string
  onClose?: () => void
}

export function CanvasPane({ profile, onClose }: CanvasPaneProps) {
  const open = useAtom($canvasOpen)
  const canvasId = useAtom($activeCanvasId)
  const doc = useAtom($activeCanvasDoc)
  const lastActor = useAtom($canvasLastActor)

  const stageRef = useRef<HTMLDivElement | null>(null)
  const ctrlRef = useRef<CanvasController | null>(null)
  const lastAppliedKeyRef = useRef<string | null>(null)
  const [statusNote, setStatusNote] = useState<{ text: string; error?: boolean } | null>(null)

  useEffect(() => {
    if (!open || !stageRef.current) return
    const ctrl = ConduitCanvasRuntime.mount(stageRef.current, {
      light: false,
      onPin: (id, x, y) => {
        const cid = $activeCanvasId.get()
        if (!cid) return
        void commitCanvasUserOp(cid, [{ op: 'pin', id, pin: { x, y } }], { profile, summary: `pinned ${id}` })
      }
    })
    ctrlRef.current = ctrl
    const current = $activeCanvasDoc.get()
    if (current) {
      ctrl.update(current)
      lastAppliedKeyRef.current = `${current.id}:${current.rev}`
    }
    return () => {
      ctrl.destroy()
      ctrlRef.current = null
      lastAppliedKeyRef.current = null
    }
  }, [open, profile])

  useEffect(() => {
    if (!open || !doc || !ctrlRef.current) return
    const key = `${doc.id}:${doc.rev}`
    if (lastAppliedKeyRef.current === key) return
    lastAppliedKeyRef.current = key
    ctrlRef.current.update(doc)
  }, [open, doc])

  // Keep canvas synced with concurrent Hermes commits while panel is visible
  useEffect(() => {
    if (!open || !canvasId) return
    let live = true
    const poll = () => {
      if (!live) return
      void fetchCanvas(canvasId, profile)
    }
    const timer = window.setInterval(poll, 1200)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [open, canvasId, profile])

  if (!open || !doc) return null

  const handleSavePng = async () => {
    if (!ctrlRef.current) return
    try {
      const png = await ctrlRef.current.exportPng(2)
      const res = await uploadCanvasRaster(doc.id, png, profile)
      setStatusNote(res ? { text: `Saved PNG (${Math.round(res.bytes / 1024)} KB)` } : { text: 'Raster upload failed', error: true })
      window.setTimeout(() => setStatusNote(null), 2600)
    } catch {
      setStatusNote({ text: 'Could not rasterize canvas', error: true })
      window.setTimeout(() => setStatusNote(null), 2600)
    }
  }

  const handleSnapshot = async () => {
    const name = `snap-rev-${doc.rev}`
    const saved = await saveCanvasSnapshot(doc.id, name, profile)
    setStatusNote(saved ? { text: `Bookmarked ${name}` } : { text: 'Snapshot failed', error: true })
    window.setTimeout(() => setStatusNote(null), 2200)
  }

  const handleToggleAutoEnrich = () => {
    void commitCanvasUserOp(doc.id, [], {
      profile,
      auto_enrich: !doc.auto_enrich,
      summary: doc.auto_enrich ? 'auto-enrich off' : 'auto-enrich on'
    })
  }

  const actorBadge =
    lastActor === 'hermes'
      ? { text: 'Hermes enriching', color: '#F59E0B' }
      : lastActor === 'live'
        ? { text: 'Voice sketching', color: '#06B6D4' }
        : { text: 'Interactive', color: '#94A3B8' }

  return (
    <section
      aria-label={`Conduit Canvas: ${doc.title}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        minHeight: 340,
        background: '#0B0F17',
        borderRadius: 12,
        border: '1px solid rgba(148,163,184,0.22)',
        overflow: 'hidden'
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '8px 12px',
          background: 'rgba(15,23,42,0.92)',
          borderBottom: '1px solid rgba(148,163,184,0.18)',
          fontSize: 12,
          color: '#E2E8F0'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{doc.title}</strong>
          <span style={{ opacity: 0.7 }}>rev {doc.rev}</span>
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 600,
              color: actorBadge.color,
              border: `1px solid ${actorBadge.color}`
            }}
          >
            {actorBadge.text}
          </span>
          {statusNote ? (
            <span
              role={statusNote.error ? 'alert' : 'status'}
              aria-live={statusNote.error ? 'assertive' : 'polite'}
              style={{ color: statusNote.error ? '#FCA5A5' : '#6EE7B7' }}
            >
              {statusNote.text}
            </span>
          ) : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="secondary" onClick={handleToggleAutoEnrich} title="Toggle optional background auto-enrich by Hermes">
            {doc.auto_enrich ? 'Auto-enrich: On' : 'Auto-enrich: Off'}
          </button>
          <button type="button" className="secondary" disabled={!doc.can_undo} onClick={() => void undoCanvas(doc.id, profile)}>
            Undo
          </button>
          <button type="button" className="secondary" disabled={!doc.can_redo} onClick={() => void redoCanvas(doc.id, profile)}>
            Redo
          </button>
          <button type="button" className="secondary" onClick={() => ctrlRef.current?.applyCamera({ mode: 'fit' })}>
            Fit
          </button>
          <button type="button" className="secondary" onClick={() => void handleSnapshot()}>
            Snapshot
          </button>
          <button type="button" className="secondary" onClick={() => void handleSavePng()}>
            Save PNG
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              $canvasOpen.set(false)
              onClose?.()
            }}
          >
            Close
          </button>
        </div>
      </header>
      <div ref={stageRef} style={{ flex: 1, width: '100%', minHeight: 280 }} />
    </section>
  )
}
