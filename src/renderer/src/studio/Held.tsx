/**
 * A held frame of the film, to mark up: point at something, circle it, draw over it or drag a region, then say what
 * should change there. Each mark is numbered and gets its own words, which become one change anchored to this exact
 * frame of the exact Cut shown. Words written on a mark are never lost: leaving the frame (playing on, stepping,
 * showing a newer Cut) adds every mark that has words to Your changes, still on the frame they were drawn on.
 */
import { useEffect, useRef, useState } from 'react'
import { MARK_TOOLS, markBox, type ChangeKind, type CutState, type FrameMark, type MarkTool, type StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { Ic, type StudioIcon } from './icons'
import { KindSwitch } from './KindSwitch'
import { timecode } from './Timecode'

const TOOL = 'conduit.studio.tool'

interface Draft {
  id: number
  mark: FrameMark
  text: string
  kind: ChangeKind
  cutKey: string
  frame: number
  hint?: string
}

const toolIcon: Record<MarkTool, StudioIcon> = { point: 'pin', circle: 'circle', draw: 'pen', region: 'region' }
export const toolWord = (k: MarkTool) => (k === 'point' ? t('Point') : k === 'circle' ? t('Circle') : k === 'draw' ? t('Draw') : t('Region'))

/** The mark as a picture the size of the frame, transparent but for the mark: what the agent sees drawn on the frame. */
export function markPng(m: FrameMark): string | undefined {
  return marksPng([{ m }])
}

/** Marks on one frame as one picture, each with its number beside it when it has one (a note's several marks). */
export function marksPng(ms: { m: FrameMark; n?: number }[]): string | undefined {
  const first = ms[0]?.m
  if (!first) return undefined
  const cv = document.createElement('canvas')
  cv.width = first.w
  cv.height = first.h
  const g = cv.getContext('2d')
  if (!g) return undefined
  for (const { m, n } of ms) drawMark(g, scaled(m, first), n)
  return cv.toDataURL('image/png').split(',')[1]
}

function drawMark(g: CanvasRenderingContext2D, m: FrameMark, n?: number): void {
  const lw = Math.max(3, Math.round(m.w / 320))
  g.save()
  g.strokeStyle = '#e0ab47'
  g.fillStyle = '#e0ab47'
  g.lineWidth = lw
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.shadowColor = 'rgba(0,0,0,0.6)'
  g.shadowBlur = lw * 2
  const [x, y, w, h] = markBox(m)
  if (m.tool === 'point') {
    const r = Math.max(12, Math.round(m.w / 70))
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.stroke()
    g.beginPath()
    g.arc(x, y, lw, 0, Math.PI * 2)
    g.fill()
  } else if (m.tool === 'circle') {
    g.beginPath()
    g.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2)
    g.stroke()
  } else if (m.tool === 'region') {
    g.setLineDash([lw * 3, lw * 2])
    g.strokeRect(x, y, w, h)
  } else {
    g.beginPath()
    m.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])))
    g.stroke()
  }
  if (n !== undefined) {
    // the number in a gold disc where the window draws its pin, so the words can say "1" and "2"
    const [px, py] = pinOf(m)
    const r = Math.max(11, Math.round(m.w / 90))
    g.setLineDash([])
    g.beginPath()
    g.arc(px, py, r, 0, Math.PI * 2)
    g.fill()
    g.shadowBlur = 0
    g.fillStyle = '#1a1408'
    g.font = `700 ${Math.round(r * 1.25)}px system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(String(n), px, py + 1)
  }
  g.restore()
}

/** A mark drawn on a frame of another size, at this one. */
export const scaled = (m: FrameMark, to: { w: number; h: number }): FrameMark =>
  m.w === to.w && m.h === to.h ? m : { ...m, pts: m.pts.map(([x, y]) => [(x * to.w) / m.w, (y * to.h) / m.h]), w: to.w, h: to.h }

/** Where a mark's number sits: the point itself, else the top right of what was marked. */
export const pinOf = (m: FrameMark): [number, number] => {
  const [x, y, w] = markBox(m)
  return m.tool === 'point' ? [x, y] : [x + w, y]
}

export function Shape({ m, faint, agent }: { m: FrameMark; faint?: boolean; agent?: boolean }) {
  const [x, y, w, h] = markBox(m)
  const cls = 'shape' + (faint ? ' faint' : '') + (agent ? ' agent' : '')
  if (m.tool === 'point') return <circle className={cls} cx={x} cy={y} r={Math.max(12, m.w / 70)} />
  if (m.tool === 'circle') return <ellipse className={cls} cx={x + w / 2} cy={y + h / 2} rx={Math.max(1, w / 2)} ry={Math.max(1, h / 2)} />
  if (m.tool === 'region') return <rect className={cls + ' dashed'} x={x} y={y} width={w} height={h} rx={4} />
  return <polyline className={cls} points={m.pts.map(p => p.join(',')).join(' ')} />
}

export function Held({ v, c, frame, size, to, label }: { v: StudioView; c: CutState; frame: number; size: { w: number; h: number }; to: string | undefined; label: string }) {
  const [tool, setTool] = useState<MarkTool>(() => (MARK_TOOLS as readonly string[]).includes(localStorage.getItem(TOOL) ?? '') ? (localStorage.getItem(TOOL) as MarkTool) : 'point')
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [drawing, setDrawing] = useState<FrameMark | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const sending = useRef(new Set<number>())
  const box = useRef<HTMLDivElement>(null)
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const key = c.key ?? ''

  const pick = (k: MarkTool) => {
    localStorage.setItem(TOOL, k)
    setTool(k)
  }

  const add = async (d: Draft, now: boolean): Promise<boolean> => {
    // a second Enter while the first is still on its way adds nothing twice
    if (sending.current.has(d.id)) return false
    if (d.kind === 'change' && !d.text.trim()) return (setDrafts(ds => ds.map(x => (x.id === d.id ? { ...x, hint: t('Write what should change') } : x))), false)
    if (now && !to) return (setDrafts(ds => ds.map(x => (x.id === d.id ? { ...x, hint: t('No agent to send it to yet') } : x))), false)
    sending.current.add(d.id)
    const r = await host()
      .act(v.id, { op: 'change', where: 'cut', cut: 'working', cutKey: d.cutKey, frame: d.frame, kind: d.kind, text: d.text, mark: d.mark, overlay: markPng(d.mark), now, to })
      .finally(() => sending.current.delete(d.id))
    if (r.error) return (setDrafts(ds => ds.map(x => (x.id === d.id ? { ...x, hint: r.error } : x))), false)
    setDrafts(ds => ds.filter(x => x.id !== d.id))
    setOpen(o => (o === d.id ? null : o))
    return true
  }

  // leaving this frame adds every mark with words to Your changes, on the frame and Cut it was drawn on
  useEffect(() => {
    return () => {
      const keep = draftsRef.current.filter(d => !sending.current.has(d.id) && (d.text.trim() || d.kind !== 'change'))
      for (const d of keep) void host().act(v.id, { op: 'change', where: 'cut', cut: 'working', cutKey: d.cutKey, frame: d.frame, kind: d.kind, text: d.text, mark: d.mark, overlay: markPng(d.mark), now: false })
      setDrafts([])
      setOpen(null)
    }
  }, [key, frame, v.id])

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = box.current!.getBoundingClientRect()
    return [Math.round(((e.clientX - r.left) / r.width) * size.w), Math.round(((e.clientY - r.top) / r.height) * size.h)]
  }
  const pxPerUnit = () => (box.current ? box.current.getBoundingClientRect().width / size.w : 1)

  const saved = v.changes
    .filter(ch => ch.mark && ch.cut === 'working' && ch.cutKey === key && ch.cutFrames?.[0] === frame && ch.status !== 'sent')
    .sort((a, b) => a.created - b.created)
  // what agents suggest on this frame, in blue: theirs to propose, the person's to decide in the Room
  // (an agent's mark is in the production's frame size; the film draws in the Cut's own pixels)
  const theirs = v.notes
    .filter(n => n.suggest && (n.suggest.state === 'open' || n.suggest.state === 'trying') && n.mark && n.cut === 'working' && n.cutKey === key && n.cutFrames?.[0] === frame)
    .map(n => ({ ...n, mark: scaled(n.mark!, size) }))
  const shotTime = timecode(frame, c.fps ?? 30)
  const where = `${label} · ${shotTime.clock}:${shotTime.frames}`

  return (
    <>
      <div className="tools" role="toolbar" aria-label={t('Mark the frame')}>
        {MARK_TOOLS.map(k => (
          <button key={k} className={tool === k ? 'on' : ''} aria-pressed={tool === k} onClick={() => pick(k)}>
            <Ic n={toolIcon[k]} s={14} />
            {toolWord(k)}
          </button>
        ))}
      </div>
      <div
        className={`marks t-${tool}`}
        ref={box}
        onPointerDown={e => {
          if (e.button !== 0 || (e.target as HTMLElement).closest('.pin, .pop')) return
          const p = at(e)
          if (tool === 'point') {
            const id = ++seq.current
            setDrafts(ds => [...ds, { id, mark: { tool, pts: [p], w: size.w, h: size.h }, text: '', kind: 'change', cutKey: key, frame }])
            setOpen(id)
            return
          }
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrawing({ tool, pts: [p, p], w: size.w, h: size.h })
        }}
        onPointerMove={e => {
          if (!drawing) return
          const p = at(e)
          if (drawing.tool === 'draw') {
            const last = drawing.pts[drawing.pts.length - 1]
            if (Math.hypot(p[0] - last[0], p[1] - last[1]) * pxPerUnit() >= 3 && drawing.pts.length < 400) setDrawing({ ...drawing, pts: [...drawing.pts, p] })
          } else setDrawing({ ...drawing, pts: [drawing.pts[0], p] })
        }}
        onPointerUp={() => {
          if (!drawing) return
          const [, , w, h] = markBox(drawing)
          setDrawing(null)
          // a press without a drag marks nothing (a point is the tool for that)
          if (Math.max(w, h) * pxPerUnit() < 8) return
          const id = ++seq.current
          setDrafts(ds => [...ds, { id, mark: drawing, text: '', kind: 'change', cutKey: key, frame }])
          setOpen(id)
        }}
      >
        <svg viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" aria-hidden="true">
          {theirs.map(n => (
            <Shape key={n.id} m={n.mark} agent />
          ))}
          {saved.map(ch => (
            <Shape key={ch.id} m={ch.mark!} faint />
          ))}
          {drafts.map(d => (
            <Shape key={d.id} m={d.mark} />
          ))}
          {drawing ? <Shape m={drawing} /> : null}
        </svg>
        {theirs.map(n => {
          // its words sit under what it points at while there's room below for three lines, else over it, else (a
          // region about as tall as the picture) inside its top
          const [bx, by, , bh] = markBox(n.mark)
          const bottom = (by + bh) / size.h
          const top = by / size.h
          const place = bottom <= 0.6 ? 'below' : top >= 0.25 ? 'above' : 'inside'
          const left = bx / size.w
          const name = v.agents.find(a => a.id === n.by)?.name ?? ''
          return (
            <div
              key={n.id}
              className={'sg-label' + (left > 0.7 ? ' to-left' : '') + (place === 'below' ? '' : ' ' + place)}
              style={{ left: `${left * 100}%`, top: `${(place === 'below' ? bottom : top) * 100}%` }}
              title={n.text}
            >
              <span className="sg-words">
                <b>{name}</b> {n.text}
              </span>
            </div>
          )
        })}
        {saved.map((ch, i) => {
          const [px, py] = pinOf(ch.mark!)
          return (
            <span key={ch.id} className={'pin saved k-' + ch.kind} style={{ left: `${(px / size.w) * 100}%`, top: `${(py / size.h) * 100}%` }} title={ch.text || undefined}>
              {i + 1}
            </span>
          )
        })}
        {drafts.map((d, i) => {
          const [px, py] = pinOf(d.mark)
          const n = saved.length + i + 1
          const left = px / size.w
          const top = py / size.h
          return (
            <div key={d.id}>
              <button className="pin" style={{ left: `${left * 100}%`, top: `${top * 100}%` }} onClick={() => setOpen(open === d.id ? null : d.id)} aria-label={t('Mark {n}', { n })}>
                {n}
              </button>
              {open === d.id ? (
                <div
                  className={'pop' + (left > 0.55 ? ' to-left' : '') + (top > 0.6 ? ' above' : '')}
                  style={{ left: `${left * 100}%`, top: `${top * 100}%` }}
                  role="dialog"
                  aria-label={t('Mark {n}', { n })}
                >
                  <div className="pop-head">
                    <span className="num">{n}</span>
                    <span>{where}</span>
                    <span className="grow" />
                    <button
                      className="x"
                      title={t('Remove this mark')}
                      aria-label={t('Remove this mark')}
                      onClick={() => (setDrafts(ds => ds.filter(x => x.id !== d.id)), setOpen(null))}
                    >
                      <Ic n="x" s={14} />
                    </button>
                  </div>
                  <textarea
                    autoFocus
                    rows={2}
                    value={d.text}
                    placeholder={t('What should change here?')}
                    onChange={e => setDrafts(ds => ds.map(x => (x.id === d.id ? { ...x, text: e.target.value, hint: undefined } : x)))}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        if (busy) return
                        setBusy(true)
                        void add(d, e.ctrlKey || e.metaKey).finally(() => setBusy(false))
                      }
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        if (!d.text.trim()) setDrafts(ds => ds.filter(x => x.id !== d.id))
                        setOpen(null)
                      }
                    }}
                  />
                  {d.hint ? <div className="pop-hint">{d.hint}</div> : null}
                  <div className="pop-row">
                    <KindSwitch kind={d.kind} onKind={k => setDrafts(ds => ds.map(x => (x.id === d.id ? { ...x, kind: k, hint: undefined } : x)))} />
                    <span className="grow" />
                    <button className="on" disabled={busy} onClick={() => (setBusy(true), void add(d, false).finally(() => setBusy(false)))}>
                      {t('Add to changes')}
                    </button>
                    <button disabled={busy} title={t('Ctrl+Enter: the agent gets it right away')} onClick={() => (setBusy(true), void add(d, true).finally(() => setBusy(false)))}>
                      {t('Send now')}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </>
  )
}
