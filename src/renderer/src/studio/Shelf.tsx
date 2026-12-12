/**
 * The shelf, to review: everything agents made for the production (stills, clips, sounds), one card per slot,
 * newest version first. Opening one shows it large with its other versions beside it, where it's used in the film,
 * and what was said about it; the person approves it, asks for changes (marked on the picture, or at a moment of a
 * clip) or turns it down, and the agent that made it hears at once.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { MARK_TOOLS, markBox, shelfState, studioFileUrl, type FrameMark, type MarkTool, type Need, type ShelfItem, type StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { Ic, type StudioIcon } from './icons'
import { markPng, Shape } from './Held'
import { Thread } from './Side'
import { addOwnFiles, dropTarget } from './own'

const PICTURE = /^(png|jpe?g|webp|gif)$/
const AUDIO = /^(mp3|wav|m4a|aac|ogg|flac)$/
const VIDEO = /^(mp4|mov|webm|m4v)$/

type Filter = 'all' | 'waiting' | 'approved' | 'declined'
const toolIcon: Record<MarkTool, StudioIcon> = { point: 'pin', circle: 'circle', draw: 'pen', region: 'region' }
const toolWord = (k: MarkTool) => (k === 'point' ? t('Point') : k === 'circle' ? t('Circle') : k === 'draw' ? t('Draw') : t('Region'))

export function stateWord(e: ShelfItem): string {
  const s = shelfState(e)
  if (e.mine && s === 'approved') return t('Yours')
  return s === 'approved' ? t('Approved') : s === 'declined' ? t('Turned down') : s === 'said' ? t('Approved in chat') : t('Waiting for you')
}

/** The shot numbers in the Working Cut that use a slot, as the plan names it (a shelf clip's slot, or its file). */
function shotsUsing(v: StudioView, all: ShelfItem[]): { n: number; scene: string }[] {
  // the plan names a shelf clip by its file, relative with forward slashes; the shelf's are absolute, Windows' with backslashes
  const slash = (f: string) => '/' + f.replace(/\\/g, '/').replace(/^\/+/, '')
  const files = all.map(e => slash(e.file))
  const scenes = v.plan.scenes.filter(s => s.file && files.some(f => f.endsWith(slash(s.file!))))
  const items = v.cuts.working?.items ?? []
  return scenes.map(s => ({ n: items.findIndex(x => x.id === s.id) + 1, scene: s.id })).filter(x => x.n > 0)
}

export function Shelf({ v, focus, onStage }: { v: StudioView; focus: { seq: number; id: string } | null; onStage: (scene: string) => void }) {
  // one card per slot, its newest version first; slots newest first
  const slots = useMemo(() => {
    const by = new Map<string, ShelfItem[]>()
    for (const e of v.shelf) by.set(e.slot, [...(by.get(e.slot) ?? []), e])
    return [...by.values()].map(all => all.sort((a, b) => b.version - a.version)).sort((a, b) => b[0].created - a[0].created)
  }, [v.shelf])
  const [filter, setFilter] = useState<Filter>('all')
  const [pick, setPick] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (focus) (setPick(focus.id), setFilter('all'))
  }, [focus])
  const lead = (all: ShelfItem[]) => all.find(e => e.approved) ?? all[0]
  const shown = slots.filter(all => {
    const s = shelfState(lead(all))
    return filter === 'all' || (filter === 'waiting' ? s === 'new' || s === 'said' : filter === 'approved' ? s === 'approved' : s === 'declined')
  })
  const said = v.shelf.filter(e => shelfState(e) === 'said')
  // one approval a slot: Confirm all approves the newest said version of each
  const saidSlots = new Set(said.map(e => e.slot)).size
  const saidBy = [...new Set(said.map(e => e.by))]
  const current = v.shelf.find(e => e.id === pick) ?? (shown[0] ? lead(shown[0]) : undefined)
  const counts = {
    all: slots.length,
    waiting: slots.filter(all => ['new', 'said'].includes(shelfState(lead(all)))).length,
    approved: slots.filter(all => shelfState(lead(all)) === 'approved').length,
    declined: slots.filter(all => shelfState(lead(all)) === 'declined').length
  }

  const needs = (v.needs ?? []).filter(n => !n.filled && !n.dropped)
  const head = (
    <div className="shelf-head">
      <button onClick={() => void host().act(v.id, { op: 'add-own' }).then(r => r.error ? setError(r.error) : setError(((r.ok as { failed?: string[] } | null)?.failed ?? []).join('\n')))}>
        <Ic n="plus" s={14} />
        {t('Add your own…')}
      </button>
      <button className="ghost" title={t('Files you put in this folder go on the shelf as yours')} onClick={() => void host().act(v.id, { op: 'inbox' })}>
        {t('Inbox folder')}
      </button>
      <span className="dim small grow">{t('Or drop or paste them anywhere in Studio.')}</span>
      {error ? <span className="stale small">{error}</span> : null}
    </div>
  )
  if (!v.shelf.length)
    return (
      <section className="studio-view shelf-view">
        {head}
        {needs.length ? <NeedList v={v} needs={needs} /> : null}
        <div className="dim empty shelf-empty">{t('Nothing on the shelf yet. Stills, clips and sounds an agent makes for this production show here for you to review, with what you add yourself.')}</div>
      </section>
    )

  return (
    <section className="studio-view shelf-view">
      {said.length ? (
        <div className="said-banner" role="status">
          <span className="grow">{t('{who} says you approved {n} of these in chat.', { who: saidBy.join(', '), n: saidSlots })}</span>
          <button className="on" onClick={() => void host().act(v.id, { op: 'confirm-said' })}>
            {t('Confirm all {n}', { n: saidSlots })}
          </button>
        </div>
      ) : null}
      {head}
      {needs.length ? <NeedList v={v} needs={needs} /> : null}
      <div className="shelf-body">
        <div className="shelf-list">
          <div className="seg shelf-filter" role="tablist" aria-label={t('Which to show')}>
            {(['all', 'waiting', 'approved', 'declined'] as const).map(k => (
              <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                {k === 'all' ? t('All') : k === 'waiting' ? t('Waiting') : k === 'approved' ? t('Approved') : t('Turned down')}
                {counts[k] ? <span className="n">{counts[k]}</span> : null}
              </button>
            ))}
          </div>
          <div className="shelf-cards">
            {shown.map(all => {
              const e = lead(all)
              const on = current?.slot === e.slot
              return (
                <button key={e.slot} className={'shelf-card' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setPick(e.id)}>
                  <Thumb v={v} e={e} />
                  <span className="grow">
                    <b>{e.title}</b>
                    <span className="dim small">{[e.mine ? t('By you') : e.by, all.length > 1 ? t('{n} versions', { n: all.length }) : `v${e.version}`].join(' · ')}</span>
                    <span className={`chip st-${shelfState(e)}`}>{stateWord(e)}</span>
                  </span>
                </button>
              )
            })}
            {shown.length ? null : <div className="dim empty">{t('Nothing here.')}</div>}
          </div>
        </div>
        {current ? <Review key={current.id} v={v} e={current} all={slots.find(s => s[0].slot === current.slot) ?? [current]} onPick={setPick} onStage={onStage} /> : null}
      </div>
    </section>
  )
}

/** What agents asked the person to make elsewhere: the prompt to copy, and a place to drop what they made. */
function NeedList({ v, needs }: { v: StudioView; needs: Need[] }) {
  return (
    <div className="needs" role="list" aria-label={t('Needed')}>
      {needs.map(n => (
        <NeedCard key={n.id} v={v} n={n} />
      ))}
    </div>
  )
}

function NeedCard({ v, n }: { v: StudioView; n: Need }) {
  const [over, setOver] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedFor = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copiedFor.current), [])
  const [error, setError] = useState('')
  const by = v.agents.find(a => a.id === n.by)?.name ?? t('An agent')
  const give = (files: File[]) => void addOwnFiles(v.id, files, n.id).then(r => setError(r.error ?? ''), (e: Error) => setError(e.message))
  const kindWord = n.kind === 'video' ? t('A clip') : n.kind === 'audio' ? t('A sound') : t('A still')
  return (
    <div role="listitem" className={'need card' + (over ? ' over' : '')} {...dropTarget(give, setOver)}>
      <div className="need-top">
        <Ic n={n.kind === 'audio' ? 'wave' : n.kind === 'video' ? 'film' : 'shelf'} s={16} />
        <b className="grow">{n.slot}</b>
        <span className="chip st-new">{t('Needed')}</span>
      </div>
      <div className="dim small">{[kindWord, n.shape, n.seconds ? t('{s} s', { s: n.seconds }) : '', t('for {name}', { name: by })].filter(Boolean).join(' · ')}</div>
      <p className="need-prompt">{n.prompt}</p>
      {n.note ? <div className="dim small">{n.note}</div> : null}
      {error ? <div className="stale small">{error}</div> : null}
      <div className="row">
        <button
          className="ghost"
          onClick={() =>
            void navigator.clipboard.writeText(n.prompt).then(
              () => (setCopied(true), clearTimeout(copiedFor.current), (copiedFor.current = setTimeout(() => setCopied(false), 1500))),
              () => {}
            )
          }
        >
          {copied ? t('Copied') : t('Copy prompt')}
        </button>
        <button className="ghost" onClick={() => void host().act(v.id, { op: 'drop-need', id: n.id })}>
          {t('Not needed')}
        </button>
        <span className="grow" />
        <button className="on" onClick={() => void host().act(v.id, { op: 'add-own', need: n.id }).then(r => setError(r.error ?? ''))}>
          {t('Add the file…')}
        </button>
      </div>
      <div className="dim small need-drop">{t('Or drop it here.')}</div>
    </div>
  )
}

function Thumb({ v, e }: { v: StudioView; e: ShelfItem }) {
  const url = studioFileUrl(v, e.file) ?? ''
  if (PICTURE.test(e.kind)) return <img className="thumb" src={url} alt="" loading="lazy" />
  if (VIDEO.test(e.kind)) return <video className="thumb" src={url + '#t=0.5'} muted preload="metadata" />
  return (
    <span className="thumb icon">
      <Ic n={AUDIO.test(e.kind) ? 'wave' : 'shelf'} s={20} />
    </span>
  )
}

/**
 * Use a shelf version in the film: as another take of a shot, after one, or as the music. It goes among Your changes
 * for an agent to make, like every other change; Studio doesn't cut it in itself.
 */
function UseIt({ v, e, audio }: { v: StudioView; e: ShelfItem; audio: boolean }) {
  const [open, setOpen] = useState(false)
  const [shot, setShot] = useState(1)
  const [as, setAs] = useState<'take' | 'after'>('take')
  const [said, setSaid] = useState('')
  const clear = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(clear.current), [])
  const shots = v.cuts.working?.items.length ?? v.plan.scenes.length
  const add = async (text: string) => {
    const r = await host().act(v.id, { op: 'change', where: 'shelf', asset: e.id, text })
    if (r.error) return setSaid(r.error)
    setOpen(false)
    setSaid(t('In Your changes, to send with the rest.'))
    clearTimeout(clear.current)
    clear.current = setTimeout(() => setSaid(''), 3000)
  }
  if (audio)
    return (
      <>
        {said ? <span className="dim small">{said}</span> : null}
        <button className="ghost" title={t('Add a change that uses this')} onClick={() => void add(t('Use this as the music instead'))}>
          {t('Use as the music')}
        </button>
      </>
    )
  return (
    <span className="use-it">
      {said ? <span className="dim small">{said}</span> : null}
      {open && shots ? (
        <>
          <select value={as} aria-label={t('How to use it')} onChange={x => setAs(x.target.value as 'take' | 'after')}>
            <option value="take">{t('as another take of')}</option>
            <option value="after">{t('after')}</option>
          </select>
          <select value={shot} aria-label={t('Which shot')} onChange={x => setShot(+x.target.value)}>
            {Array.from({ length: shots }, (_, i) => (
              <option key={i} value={i + 1}>
                {t('Shot {n}', { n: i + 1 })}
              </option>
            ))}
          </select>
          <button className="on" onClick={() => void add(as === 'take' ? t('Use this as another take of shot {n}', { n: shot }) : t('Put this in after shot {n}', { n: shot }))}>
            {t('Add to Your changes')}
          </button>
          <button className="ghost" onClick={() => setOpen(false)}>
            {t('Cancel')}
          </button>
        </>
      ) : (
        <button className="ghost" title={t('Add a change that uses this')} onClick={() => (shots ? setOpen(true) : void add(t('Use this')))}>
          {t('Use in the film…')}
        </button>
      )}
    </span>
  )
}

/** One version large, the others beside it, and what the person does about it. */
function Review({ v, e, all, onPick, onStage }: { v: StudioView; e: ShelfItem; all: ShelfItem[]; onPick: (id: string) => void; onStage: (scene: string) => void }) {
  const [compare, setCompare] = useState<string | null>(null)
  const [asking, setAsking] = useState<'changes' | 'decline' | null>(null)
  const [text, setText] = useState('')
  const [mark, setMark] = useState<FrameMark | null>(null)
  const [drawing, setDrawing] = useState<FrameMark | null>(null)
  const [tool, setTool] = useState<MarkTool>('circle')
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [at, setAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const vid = useRef<HTMLVideoElement>(null)
  const url = studioFileUrl(v, e.file) ?? ''
  const other = compare && compare !== e.id ? all.find(x => x.id === compare) : undefined
  const used = shotsUsing(v, all)
  const maker = v.agents.find(a => a.id === e.agent) ?? v.agents.find(a => a.name === e.by)
  const notes = v.notes.filter(n => n.asset && all.some(x => x.id === n.asset!.id))
  const picture = PICTURE.test(e.kind)
  const video = VIDEO.test(e.kind)
  const canMark = (picture || (video && at !== null)) && !!size

  const point = (ev: { clientX: number; clientY: number }): [number, number] => {
    const r = box.current!.getBoundingClientRect()
    return [Math.round(((ev.clientX - r.left) / r.width) * size!.w), Math.round(((ev.clientY - r.top) / r.height) * size!.h)]
  }
  const send = async () => {
    if (busy) return
    if (asking === 'changes' && !text.trim()) return setError(t('Write what should change'))
    setBusy(true)
    const r =
      asking === 'decline'
        ? await host().act(v.id, { op: 'decline-asset', id: e.id, why: text })
        : await host().act(v.id, {
            op: 'change',
            where: 'shelf',
            asset: e.id,
            kind: 'change',
            text,
            now: true,
            to: maker?.id,
            ...(mark ? { mark, overlay: markPng(mark) } : {}),
            ...(video && at !== null ? { t: at } : {})
          })
    setBusy(false)
    if (r.error) return setError(r.error)
    setAsking(null)
    setText('')
    setMark(null)
    setError('')
  }

  return (
    <div className="review">
      <div className="bar review-bar">
        <div className="title">
          <b>{e.title}</b>
          <span className="dim">{[`v${e.version}`, e.mine ? t('By you') : e.by, e.note].filter(Boolean).join(' · ')}</span>
        </div>
        <span className="grow" />
        {all.length > 1 ? (
          <label className="cmp">
            <Ic n="compare" s={14} />
            <select value={compare ?? ''} aria-label={t('Compare with')} onChange={x => setCompare(x.target.value || null)}>
              <option value="">{t('Compare with…')}</option>
              {all
                .filter(x => x.id !== e.id)
                .map(x => (
                  <option key={x.id} value={x.id}>
                    {`v${x.version} · ${stateWord(x)}`}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
      </div>
      <div className={'review-media' + (other ? ' two' : '')}>
        <figure>
          {canMark && asking === 'changes' ? (
            <div className="tools" role="toolbar" aria-label={t('Mark the picture')}>
              {MARK_TOOLS.map(k => (
                <button key={k} className={tool === k ? 'on' : ''} aria-pressed={tool === k} onClick={() => setTool(k)}>
                  <Ic n={toolIcon[k]} s={14} />
                  {toolWord(k)}
                </button>
              ))}
            </div>
          ) : null}
          <div className="media-box" ref={box}>
            {picture ? (
              <img src={url} alt={e.title} onLoad={x => setSize({ w: x.currentTarget.naturalWidth, h: x.currentTarget.naturalHeight })} />
            ) : video ? (
              <video
                ref={vid}
                src={url}
                controls
                onLoadedMetadata={x => setSize({ w: x.currentTarget.videoWidth, h: x.currentTarget.videoHeight })}
                onPause={x => setAt(x.currentTarget.currentTime)}
                // a seek while paused moves the moment, and a mark drawn on the frame it left goes
                onSeeked={x => x.currentTarget.paused && (setAt(x.currentTarget.currentTime), setMark(null))}
                onPlay={() => (setAt(null), setMark(null))}
              />
            ) : (
              <div className="audio-box">
                <Ic n="wave" s={28} />
                <audio src={url} controls />
              </div>
            )}
            {size && (mark || drawing || (canMark && asking === 'changes')) ? (
              <div
                className={`marks t-${tool}` + (video ? ' on-video' : '')}
                onPointerDown={x => {
                  if (!canMark || asking !== 'changes' || x.button !== 0) return
                  const p = point(x)
                  if (tool === 'point') return setMark({ tool, pts: [p], w: size.w, h: size.h })
                  x.currentTarget.setPointerCapture(x.pointerId)
                  setDrawing({ tool, pts: [p, p], w: size.w, h: size.h })
                }}
                onPointerMove={x => {
                  if (!drawing) return
                  const p = point(x)
                  setDrawing(drawing.tool === 'draw' ? { ...drawing, pts: drawing.pts.length < 400 ? [...drawing.pts, p] : drawing.pts } : { ...drawing, pts: [drawing.pts[0], p] })
                }}
                onPointerUp={() => {
                  if (!drawing) return
                  const [, , w, h] = markBox(drawing)
                  setDrawing(null)
                  if (Math.max(w, h) > 4) setMark(drawing)
                }}
              >
                <svg viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" aria-hidden="true">
                  {mark ? <Shape m={mark} /> : null}
                  {drawing ? <Shape m={drawing} /> : null}
                </svg>
              </div>
            ) : null}
          </div>
          <figcaption className={`chip st-${shelfState(e)}`}>{`v${e.version} · ${stateWord(e)}`}</figcaption>
        </figure>
        {other ? (
          <figure>
            <div className="media-box">
              {PICTURE.test(other.kind) ? <img src={studioFileUrl(v, other.file) ?? ''} alt={other.title} /> : VIDEO.test(other.kind) ? <video src={studioFileUrl(v, other.file) ?? ''} controls /> : <audio src={studioFileUrl(v, other.file) ?? ''} controls />}
            </div>
            <figcaption className={`chip st-${shelfState(other)}`}>{`v${other.version} · ${stateWord(other)}`}</figcaption>
          </figure>
        ) : null}
      </div>
      {all.length > 1 ? (
        <div className="versions" role="group" aria-label={t('Versions')}>
          {all.map(x => (
            <button key={x.id} aria-pressed={x.id === e.id} className={'version' + (x.id === e.id ? ' on' : '')} onClick={() => onPick(x.id)} title={`v${x.version} · ${stateWord(x)}`}>
              <Thumb v={v} e={x} />
              <span className={`dot st-${shelfState(x)}`} />
              <span className="small">{`v${x.version}`}</span>
            </button>
          ))}
        </div>
      ) : null}
      {used.length ? (
        <div className="used dim small">
          {t('Used in the film:')}
          {used.map(u => (
            <button key={u.scene} className="anchor" onClick={() => onStage(u.scene)}>
              <Ic n="film" s={11} />
              {t('Shot {n}', { n: u.n })}
            </button>
          ))}
        </div>
      ) : null}
      {asking ? (
        <div className="ask card">
          <div className="where">
            {asking === 'decline'
              ? t('Turn down v{v}', { v: e.version })
              : mark
                ? t('Change v{v}, at what you marked', { v: e.version })
                : video && at !== null
                  ? t('Change v{v} at {s} s', { v: e.version, s: at.toFixed(1) })
                  : t('Change v{v}', { v: e.version })}
          </div>
          {asking === 'changes' && canMark && !mark ? <div className="dim small">{t('Mark the picture to point at something (optional).')}</div> : null}
          {asking === 'changes' && video && at === null ? <div className="dim small">{t('Pause the clip to point at a moment (optional).')}</div> : null}
          <textarea
            autoFocus
            rows={2}
            value={text}
            placeholder={asking === 'decline' ? t('Why (optional)') : t('What should change?')}
            onChange={x => (setText(x.target.value), setError(''))}
            onKeyDown={x => {
              if (x.key === 'Enter' && !x.shiftKey) (x.preventDefault(), void send())
              if (x.key === 'Escape') (setAsking(null), setMark(null))
            }}
          />
          {error ? <div className="stale">{error}</div> : null}
          {!maker ? <div className="dim small">{t('{name} isn’t in this production now; it gets this when it joins again.', { name: e.by })}</div> : maker.live ? null : <div className="dim small">{t('{name} only sees this when it next checks Studio.', { name: maker.name })}</div>}
          <div className="row">
            <button className="ghost" onClick={() => (setAsking(null), setMark(null))}>
              {t('Cancel')}
            </button>
            <span className="grow" />
            <button className={asking === 'decline' ? 'danger' : 'on'} disabled={busy} onClick={() => void send()}>
              {asking === 'decline' ? t('Turn it down') : t('Send to {name}', { name: maker?.name ?? e.by })}
            </button>
          </div>
        </div>
      ) : (
        <div className="review-actions">
          <button className="on gold" disabled={e.approved} onClick={() => void host().act(v.id, { op: 'approve-asset', id: e.id })}>
            <Ic n="check" s={14} />
            {e.approved ? t('Approved') : shelfState(e) === 'said' ? t('Confirm approval') : t('Approve')}
          </button>
          {e.mine ? null : (
            <>
              <button onClick={() => setAsking('changes')}>{t('Ask for changes')}</button>
              <button className="ghost" disabled={e.declined} onClick={() => setAsking('decline')}>
                {e.declined ? t('Turned down') : t('Turn down')}
              </button>
            </>
          )}
          <span className="grow" />
          <UseIt v={v} e={e} audio={AUDIO.test(e.kind)} />
        </div>
      )}
      {notes.length ? (
        <div className="feed review-talk">
          {notes.map(n => (
            <Thread key={n.id} v={v} n={n} live={v.agents.filter(a => a.state !== 'gone')} nameOf={id => v.agents.find(a => a.id === id)?.name ?? t('An agent')} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
