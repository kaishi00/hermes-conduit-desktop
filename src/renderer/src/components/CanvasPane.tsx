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

const POLL_MS = 1200
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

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
  const noteTimerRef = useRef<number | null>(null)
  const [statusNote, setStatusNote] = useState<{ text: string; error?: boolean } | null>(null)
  // A poll failure stays up while the polls keep failing; a transient action note never hides it for long.
  const [syncError, setSyncError] = useState<string | null>(null)

  const clearNoteTimer = () => {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current)
      noteTimerRef.current = null
    }
  }

  // A note in the header, for an action's result.
  const showNote = (text: string, error = false) => {
    clearNoteTimer()
    setStatusNote({ text, error })
    noteTimerRef.current = window.setTimeout(() => {
      noteTimerRef.current = null
      setStatusNote(null)
    }, error ? 4000 : 2200)
  }

  useEffect(
    () => () => {
      if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current)
    },
    []
  )

  useEffect(() => {
    if (!open || !stageRef.current) return
    const ctrl = ConduitCanvasRuntime.mount(stageRef.current, {
      light: false,
      onPin: (id, x, y) => {
        const cid = $activeCanvasId.get()
        if (!cid) return
        void commitCanvasUserOp(cid, [{ op: 'pin', id, pin: { x, y } }], { profile, summary: `pinned ${id}` })
          .then(saved => {
            if (!saved) showNote(`Could not pin ${id}`, true)
          })
          .catch(err => showNote(`Could not pin ${id}: ${reason(err)}`, true))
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
    let inFlight = false
    let failing = false
    const stop = new AbortController()
    const syncFailed = 'Canvas sync failed'
    const poll = async () => {
      if (!live || inFlight) return
      inFlight = true
      try {
        const fresh = await fetchCanvas(canvasId, profile, stop.signal)
        if (!live || stop.signal.aborted) return
        if (fresh) {
          failing = false
          setSyncError(null)
        } else if (!failing) {
          failing = true
          setSyncError(syncFailed)
        }
      } catch (err) {
        if (!live || stop.signal.aborted) return
        if (!failing) {
          failing = true
          setSyncError(`${syncFailed}: ${reason(err)}`)
        }
      } finally {
        inFlight = false
      }
    }
    const timer = window.setInterval(() => void poll(), POLL_MS)
    return () => {
      live = false
      stop.abort()
      window.clearInterval(timer)
      // This canvas is no longer on screen: its sync error goes with it.
      setSyncError(null)
    }
  }, [open, canvasId, profile])

  if (!open || !doc) return null

  const handleSavePng = async () => {
    if (!ctrlRef.current) return
    try {
      const png = await ctrlRef.current.exportPng(2)
      const res = await uploadCanvasRaster(doc.id, png, profile)
      if (res) showNote(`Saved PNG (${Math.round(res.bytes / 1024)} KB)`)
      else showNote('Raster upload failed', true)
    } catch {
      showNote('Could not rasterize canvas', true)
    }
  }

  const handleSnapshot = async () => {
    const name = `snap-rev-${doc.rev}`
    try {
      const saved = await saveCanvasSnapshot(doc.id, name, profile)
      if (saved) showNote(`Bookmarked ${name}`)
      else showNote('Snapshot failed', true)
    } catch (err) {
      showNote(`Snapshot failed: ${reason(err)}`, true)
    }
  }

  const handleToggleAutoEnrich = async () => {
    try {
      const saved = await commitCanvasUserOp(doc.id, [], {
        profile,
        auto_enrich: !doc.auto_enrich,
        summary: doc.auto_enrich ? 'auto-enrich off' : 'auto-enrich on'
      })
      if (!saved) showNote('Could not change auto-enrich', true)
    } catch (err) {
      showNote(`Could not change auto-enrich: ${reason(err)}`, true)
    }
  }

  const handleUndo = async () => {
    try {
      const saved = await undoCanvas(doc.id, profile)
      if (!saved) showNote('Undo failed', true)
    } catch (err) {
      showNote(`Undo failed: ${reason(err)}`, true)
    }
  }

  const handleRedo = async () => {
    try {
      const saved = await redoCanvas(doc.id, profile)
      if (!saved) showNote('Redo failed', true)
    } catch (err) {
      showNote(`Redo failed: ${reason(err)}`, true)
    }
  }

  const actorBadge =
    lastActor === 'hermes'
      ? { text: 'Hermes enriching', color: '#F59E0B' }
      : lastActor === 'live'
        ? { text: 'Voice sketching', color: '#06B6D4' }
        : { text: 'Interactive', color: '#94A3B8' }

  const note = statusNote ?? (syncError ? { text: syncError, error: true } : null)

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
          {note ? (
            <span
              role={note.error ? 'alert' : 'status'}
              aria-live={note.error ? 'assertive' : 'polite'}
              style={{ color: note.error ? '#FCA5A5' : '#6EE7B7' }}
            >
              {note.text}
            </span>
          ) : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="secondary" onClick={() => void handleToggleAutoEnrich()} title="Toggle optional background auto-enrich by Hermes">
            {doc.auto_enrich ? 'Auto-enrich: On' : 'Auto-enrich: Off'}
          </button>
          <button type="button" className="secondary" disabled={!doc.can_undo} onClick={() => void handleUndo()}>
            Undo
          </button>
          <button type="button" className="secondary" disabled={!doc.can_redo} onClick={() => void handleRedo()}>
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
