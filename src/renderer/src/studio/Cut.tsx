/**
 * The Cut: the whole film, assembled from the scenes' renders. The Working
 * Cut is the newest render of every scene (a scene striped when its files
 * are newer than its render), the Approved Cut only approved versions, and
 * saved passes never change. The strip and the music lane are for seeing
 * and saying: a press seeks, a Shift-drag (or I and O) selects a range of
 * the picture, a drag on the music selects part of the song, and a
 * selection composes a change. Nothing is edited here.
 */
import { useEffect, useRef, useState } from 'react'
import { STUDIO_FPS, cutFileUrl, itemAt, type ChangeKind, type CutState, type StudioView, type Track } from '@shared/studio'
import { t } from '@shared/i18n'
import { cutOf, host } from './api'
import { KindSwitch } from './KindSwitch'
import { Filmstrip } from './Filmstrip'
import { Ic } from './icons'
import { Timecode } from './Timecode'
import { STRIP_PX_H, stripSpans, tickStep } from './layout'
import { Sources } from './Sources'


export interface CutFocus {
  seq: number
  cut: string
  frames: [number, number]
  track: Track
}

type Range = { a: number; b: number; track: Track } | null

const cutName = (v: StudioView, id: string) => (id === 'working' ? t('Working Cut') : id === 'approved' ? t('Approved Cut') : (v.passes.find(p => p.id === id)?.name ?? id))
const fileUrl = cutFileUrl

export function Cut({ v, to, detail, focus, onStage, onShown }: { v: StudioView; to: string | undefined; detail: boolean; focus: CutFocus | null; onStage: (scene: string, t: number) => void; onShown?: (c: CutState | undefined) => void }) {
  const [pick, setPick] = useState('working')
  const [cmp, setCmp] = useState('')
  const [frame, setFrame] = useState(0)
  const [paused, setPaused] = useState(true)
  const [rng, setRng] = useState<Range>(null)
  const [composing, setComposing] = useState(false)
  const [kind, setKind] = useState<ChangeKind>('change')
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const [peaks, setPeaks] = useState<{ key: string; data: number[] } | null>(null)
  // the music's beats and hits as Cut frames: ticks on the music lane, and where a range snaps to
  const [rhythm, setRhythm] = useState<{ key: string; beats: number[]; hits: number[] } | null>(null)
  const [stripPx, setStripPx] = useState(800)
  const stripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setStripPx(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const a = useRef<HTMLVideoElement>(null)
  const b = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const dragFrom = useRef<number | null>(null)
  const scrubbing = useRef(false)

  const live = cutOf(v, pick)
  const other = cmp ? cutOf(v, cmp) : undefined
  // a Working Cut that changed while the person watches never swaps under them; it offers itself
  const [shown, setShown] = useState<{ pick: string; cut: CutState | undefined } | null>(null)
  const watching = !paused || frame > 0
  useEffect(() => {
    setShown(s => (!s || s.pick !== pick || pick !== 'working' || !live || !s.cut || s.cut.key === live.key || !watching ? { pick, cut: live } : s))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, pick])
  const c = shown?.pick === pick ? shown.cut : live
  const newer = pick === 'working' && !!live?.key && !!c?.key && c.key !== live.key
  // Approve cut in the header approves the Working Cut the person is watching, not a newer one waiting
  const shownWorking = pick === 'working' ? c : undefined
  useEffect(() => {
    onShown?.(shownWorking)
  }, [shownWorking, onShown])
  useEffect(() => () => onShown?.(undefined), [onShown])
  const total = c?.frames || 1
  // a Cut's frames count at the rate it was assembled at
  const fps = c?.fps ?? STUDIO_FPS
  const fpsB = other?.fps ?? STUDIO_FPS
  const src = fileUrl(v, c)
  // the Cut file the person is watching stays on disk until the window lets it go, even once a newer one is made
  const held = c?.file ?? null
  useEffect(() => {
    void host().act(v.id, { op: 'showing', file: held })
    return () => void host().act(v.id, { op: 'showing', file: null })
  }, [v.id, held])

  useEffect(() => {
    const el = a.current
    if (!el || !src) return
    if (el.dataset.src === src) return
    const keep = el.currentTime
    el.dataset.src = src
    el.src = src
    el.addEventListener('loadedmetadata', () => (el.currentTime = Math.min(keep, el.duration || 0)), { once: true })
  }, [src])

  const otherSrc = fileUrl(v, other)
  useEffect(() => {
    if (b.current && otherSrc && b.current.dataset.src !== otherSrc) {
      b.current.dataset.src = otherSrc
      b.current.src = otherSrc
    }
  }, [otherSrc])

  // the music lane: loudness per frame of the Cut, on the same clock as the strip
  useEffect(() => {
    // while a newer Working Cut waits, the main process would answer for that one: wait for Load
    if (!c?.key || peaks?.key === c.key || c.key !== live?.key) return
    const key = c.key
    void host()
      .act(v.id, { op: 'peaks', cut: pick })
      .then(r => setPeaks({ key, data: (r.ok as number[]) ?? [] }))
  }, [c?.key, live?.key, pick, peaks?.key, v.id])
  // the beats of the Cut shown, in its own frames: its key changes with its song, cut-in point and rate, and like
  // the loudness above it waits for Load while a newer Working Cut is offered
  const rhythmKey = c?.key ?? ''
  useEffect(() => {
    if (!c?.key || rhythm?.key === c.key || c.key !== live?.key) return
    const key = c.key
    void host()
      .act(v.id, { op: 'rhythm', cut: pick })
      .then(r => {
        const got = r.ok as { beats?: number[]; hits?: number[] } | null
        setRhythm({ key, beats: got?.beats ?? [], hits: got?.hits ?? [] })
      })
  }, [c?.key, live?.key, pick, rhythm?.key, v.id])
  const marks_ = rhythm?.key === rhythmKey ? rhythm : null

  useEffect(() => {
    const cv = canvas.current
    if (!cv) return
    const draw = () => {
      const W = cv.clientWidth
      const H = cv.clientHeight
      cv.width = W * devicePixelRatio
      cv.height = H * devicePixelRatio
      const g = cv.getContext('2d')
      if (!g) return
      g.scale(devicePixelRatio, devicePixelRatio)
      g.clearRect(0, 0, W, H)
      g.fillStyle = getComputedStyle(cv).color
      const data = peaks?.key === c?.key ? (peaks?.data ?? []) : []
      const n = data.length
      for (let x = 0; n && x < W; x++) {
        const i0 = Math.floor((x / W) * n)
        const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / W) * n))
        let m = 0
        for (let i = i0; i < i1; i++) m = Math.max(m, data[i] || 0)
        const h = Math.max(1, m * (H - 6))
        g.fillRect(x, (H - h) / 2, 1, h)
      }
      // beats as faint lines across the lane, hits as short marks along its top
      if (marks_ && total > 1) {
        g.globalAlpha = 0.35
        for (const f of marks_.beats) if (f < total) g.fillRect(Math.round((f / total) * W), 0, 1, H)
        g.globalAlpha = 0.9
        for (const f of marks_.hits) if (f < total) g.fillRect(Math.round((f / total) * W) - 1, 0, 3, 4)
        g.globalAlpha = 1
      }
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(cv)
    return () => ro.disconnect()
  }, [peaks, c?.key, marks_, total])

  const fr = () => Math.round((a.current?.currentTime ?? 0) * fps + 1e-3)
  const seekTo = (f: number) => {
    if (!a.current) return
    a.current.currentTime = Math.max(0, Math.min(total - 1, f)) / fps + 0.001
    setFrame(Math.max(0, Math.min(total - 1, f)))
  }
  const frameAt = (el: HTMLElement, x: number) => {
    const r = el.getBoundingClientRect()
    return Math.max(0, Math.min(total - 1, Math.round(((x - r.left) / r.width) * total)))
  }
  // a range's ends snap to a beat or hit within a few pixels; Alt held leaves them where the pointer is
  const snapAt = (el: HTMLElement, x: number, free: boolean) => {
    const f = frameAt(el, x)
    if (free || !marks_) return f
    const reach = (6 / Math.max(1, el.getBoundingClientRect().width)) * total
    let best: number | null = null
    for (const m of [...marks_.beats, ...marks_.hits]) if (Math.abs(m - f) <= reach && (best === null || Math.abs(m - f) < Math.abs(best - f))) best = m
    return best === null ? f : Math.max(0, Math.min(total - 1, best))
  }

  // the comparison follows by scene: same scene, same frame within it, even when lengths differ
  const syncB = (hard: boolean) => {
    const vb = b.current
    if (!vb || !other?.starts || !c) return
    const p = itemAt(c, fr())
    const j = other.items.findIndex(x => x.id === p?.item.id)
    if (!p || j < 0) return vb.pause()
    const want = (other.starts[j] + Math.min(p.offset, other.items[j].out - other.items[j].in - 1)) / fpsB
    if (hard || Math.abs(vb.currentTime - want) > 0.08) vb.currentTime = want + 0.001
    if (a.current && a.current.paused !== vb.paused) (a.current.paused ? vb.pause() : void vb.play().catch(() => {}))
  }

  useEffect(() => {
    if (!focus) return
    setPick(focus.cut)
    setTimeout(() => {
      a.current?.pause()
      // clamp to the cut being jumped to: this render's total is the one shown before
      const n = cutOf(v, focus.cut)?.frames ?? total
      const f = Math.max(0, Math.min(n - 1, focus.frames[0]))
      if (a.current) a.current.currentTime = f / (cutOf(v, focus.cut)?.fps ?? fps) + 0.001
      setFrame(f)
      setRng(focus.frames[1] > focus.frames[0] ? { a: focus.frames[0], b: focus.frames[1], track: focus.track } : null)
    }, 50)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  const here = c ? itemAt(c, frame) : null
  const spans = c ? stripSpans(c) : []
  const step = tickStep(total / fps, stripPx)
  const item = here?.item
  const sc = item ? v.scenes[item.id] : undefined

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return
      const el = a.current
      if (!el) return
      if (e.key === ' ') {
        e.preventDefault()
        if (el.paused) void el.play()
        else el.pause()
      }
      if (e.key === 'ArrowLeft') (el.pause(), seekTo(fr() - (e.shiftKey ? Math.round(fps) : 1)))
      if (e.key === 'ArrowRight') (el.pause(), seekTo(fr() + (e.shiftKey ? Math.round(fps) : 1)))
      if (e.key === 'n') (el.pause(), setRng(null), setComposing(true))
      if (e.key === 'i' || e.key === 'o') {
        const f = fr()
        const track = rng?.track ?? 'picture'
        const next = e.key === 'i' ? { a: f, b: Math.max(f, rng?.b ?? f), track } : { a: Math.min(f, rng?.a ?? f), b: f, track }
        setRng(next)
        if (next.b > next.a) setComposing(true)
      }
      if (e.key === 'Escape') (setComposing(false), setRng(null))
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const add = async (now: boolean) => {
    if (kind === 'change' && !text.trim()) return setHint(t('Write what should change'))
    if (now && !to) return setHint(t('No agent to send it to yet'))
    const r = await host().act(v.id, { op: 'change', where: 'cut', cut: pick, frame: fr(), range: rng ? [rng.a, rng.b] : null, track: rng?.track ?? 'picture', kind, text, now, to })
    if (r.error) return setHint(r.error)
    setText('')
    setHint('')
    setComposing(false)
    setRng(null)
  }

  const cuts: [string, string][] = [
    ['working', t('Working Cut')],
    ['approved', t('Approved Cut')],
    ...v.passes.map(p => [p.id, p.name] as [string, string])
  ]
  const marks = v.changes.filter(ch => ch.cutFrames && ch.cut === pick && ch.kind !== 'look' && ch.status !== 'sent')
  const pa = c && rng ? itemAt(c, rng.a) : here
  const pb = c && rng ? itemAt(c, rng.b) : null
  const what = !c
    ? ''
    : rng
      ? `${rng.track === 'music' ? t('Music') + ' ' : ''}${(rng.a / fps).toFixed(2)}–${((rng.b + 1) / fps).toFixed(2)} s · ${pa?.item.id ?? ''}${pb && pb.item.id !== pa?.item.id ? ' → ' + pb.item.id : ''}`
      : `${cutName(v, pick)} · ${pa?.item.id ?? ''} v${pa?.item.version ?? ''} · ${t('frame {f}', { f: (pa?.item.in ?? 0) + (pa?.offset ?? 0) })}`
  const info =
    pick === 'working'
      ? v.rendering
        ? t('Rendering {scene} {pct}%', { scene: v.rendering.id, pct: Math.round(v.rendering.progress * 100) })
        : v.queue.length
          ? t('{n} waiting to render', { n: v.queue.length })
          : t('Up to date with the Stage')
      : pick === 'approved'
        ? t('Only approved versions')
        : t('Saved {when} · never changes', { when: new Date(c?.at ?? 0).toLocaleString() })

  return (
    <section className="studio-view">
      <div className="bar">
        <select value={pick} title={t('Which Cut')} onChange={e => (setPick(e.target.value), setRng(null))}>
          {cuts.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button
          title={t('Keep the Working Cut exactly as it is now')}
          disabled={!v.cuts.working?.items.length}
          onClick={() => void host().act(v.id, { op: 'save-pass', name: t('Pass {n}', { n: v.passes.length + 1 }) })}
        >
          {t('Save pass')}
        </button>
        <span className="dim">{t('Compare with')}</span>
        <select value={cmp} onChange={e => setCmp(e.target.value)}>
          <option value="">{t('nothing')}</option>
          {cuts
            .filter(([id]) => id !== pick)
            .map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
        <span className="grow" />
        <span className="dim">{info}</span>
      </div>
      <div className="cut-wrap">
        <div className="player">
          <video
            ref={a}
            playsInline
            onTimeUpdate={() => (setFrame(fr()), syncB(false))}
            onPlay={() => (setPaused(false), syncB(true))}
            onPause={() => (setPaused(true), syncB(true))}
            onSeeked={() => (setFrame(fr()), syncB(true))}
          />
          <span className="lbl">
            {cutName(v, pick)}
            {c?.frames ? ` · ${(c.frames / fps).toFixed(2)} s` : ''}
          </span>
        </div>
        {other ? (
          <div className="player">
            <video ref={b} playsInline muted />
            <span className="lbl">
              {cutName(v, cmp)}
              {other.frames ? ` · ${(other.frames / fpsB).toFixed(2)} s` : ''}
            </span>
          </div>
        ) : null}
        {newer ? (
          <button className="newer" onClick={() => setShown({ pick, cut: live })}>
            {t('Newer Working Cut ready · Load')}
          </button>
        ) : null}
        {!c?.file ? <div className="cut-empty">{pick === 'approved' ? t('Nothing approved yet. Approve a scene version in the Working Cut.') : v.problem ? v.problem : t('Rendering the first versions…')}</div> : null}
      </div>
      <div className="tracks">
        <span className="track-name">{t('Picture')}</span>
        <div
          className="strip"
          ref={stripRef}
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            a.current?.pause()
            const f = frameAt(e.currentTarget, e.clientX)
            if (e.shiftKey) {
              const at = snapAt(e.currentTarget, e.clientX, e.altKey)
              dragFrom.current = at
              setRng({ a: at, b: at, track: 'picture' })
              return
            }
            scrubbing.current = true
            seekTo(f)
          }}
          onPointerMove={e => {
            const f = frameAt(e.currentTarget, e.clientX)
            if (scrubbing.current) seekTo(f)
            else if (dragFrom.current != null) {
              const at = snapAt(e.currentTarget, e.clientX, e.altKey)
              setRng({ a: Math.min(dragFrom.current, at), b: Math.max(dragFrom.current, at), track: 'picture' })
              seekTo(at)
            }
          }}
          onPointerUp={() => {
            scrubbing.current = false
            if (dragFrom.current == null) return
            dragFrom.current = null
            setRng(r => {
              if (!r || r.b - r.a < 2) return null
              seekTo(r.a)
              setComposing(true)
              return r
            })
          }}
        >
          {(c?.items ?? []).map((it, i) => {
            const span = spans[i]
            const w = ((span.to - span.from) / total) * stripPx
            const s = v.scenes[it.id]
            const behind = pick === 'working' && !!s && s.hash !== it.hash
            const broken = behind && !!s?.error
            const changed = other && !other.items.some(x => x.id === it.id && x.hash === it.hash)
            const rendering = v.rendering?.id === it.id
            const state = broken
              ? t('behind the Stage · v{v} is broken', { v: s!.version })
              : behind
                ? rendering
                  ? t('behind the Stage · rendering v{v} {pct}%', { v: s!.version, pct: Math.round((v.rendering?.progress ?? 0) * 100) })
                  : t('behind the Stage')
                : s?.approved === it.hash
                  ? t('approved')
                  : t('not approved yet')
            return (
              <div
                key={`${it.id}-${i}`}
                className={'sc' + (behind ? (broken ? ' broken' : ' behind') : '') + (here?.i === i ? ' sel' : '') + (changed ? ' changed' : '')}
                style={{ left: `${(span.from / total) * 100}%`, width: `${((span.to - span.from) / total) * 100}%` }}
                title={`${it.id} v${it.version} · ${((it.out - it.in) / fps).toFixed(2)} s · ${state}${broken ? '\n' + s!.error : ''}`}
              >
                <Filmstrip v={v} item={it} width={w} height={STRIP_PX_H} />
                <span className="tag">
                  <b>
                    {it.id} v{it.version}
                    {s?.approved === it.hash ? ' ✓' : ''}
                  </b>
                  {w > 120 ? <span>{state}</span> : null}
                </span>
              </div>
            )
          })}
          {marks
            .filter(m => m.track !== 'music')
            .map(m => (
              <div key={m.id} className={`mark ${m.kind}`} style={{ left: `${(m.cutFrames![0] / total) * 100}%`, width: `${Math.max(0.3, ((m.cutFrames![1] - m.cutFrames![0] + 1) / total) * 100)}%` }} title={`${m.id}: ${m.text}`} />
            ))}
          {rng?.track === 'picture' ? <div className="rng" style={{ left: `${(rng.a / total) * 100}%`, width: `${((rng.b - rng.a + 1) / total) * 100}%` }} /> : null}
          <div className="head" style={{ left: `${(frame / total) * 100}%` }} />
        </div>
        <span className="track-name">{t('Music')}</span>
        <div
          className="music"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            a.current?.pause()
            const f = snapAt(e.currentTarget, e.clientX, e.altKey)
            dragFrom.current = f
            setRng({ a: f, b: f, track: 'music' })
            seekTo(f)
          }}
          onPointerMove={e => {
            if (dragFrom.current == null) return
            const f = snapAt(e.currentTarget, e.clientX, e.altKey)
            setRng({ a: Math.min(dragFrom.current, f), b: Math.max(dragFrom.current, f), track: 'music' })
          }}
          onPointerUp={() => {
            if (dragFrom.current == null) return
            dragFrom.current = null
            setRng(r => {
              if (!r || r.b - r.a < 3) return null
              seekTo(r.a)
              setComposing(true)
              return r
            })
          }}
        >
          <canvas ref={canvas} />
          <span className="lab">{v.plan.music ? t('Music · drag to select a range (snaps to beats; Alt to place freely)') : t('No music in the Cut yet')}</span>
          {marks
            .filter(m => m.track === 'music')
            .map(m => (
              <div key={m.id} className={`mark ${m.kind}`} style={{ left: `${(m.cutFrames![0] / total) * 100}%`, width: `${((m.cutFrames![1] - m.cutFrames![0] + 1) / total) * 100}%` }} title={`${m.id}: ${m.text}`} />
            ))}
          {rng?.track === 'music' ? <div className="rng" style={{ left: `${(rng.a / total) * 100}%`, width: `${((rng.b - rng.a + 1) / total) * 100}%` }} /> : null}
          <div className="head" style={{ left: `${(frame / total) * 100}%` }} />
        </div>
        <span />
        <div className="ruler" aria-hidden="true">
          {Array.from({ length: Math.floor(total / fps / step) + 1 }, (_, k) => k * step).map(sec => (
            <span key={sec} style={{ left: `${((sec * fps) / total) * 100}%` }}>
              {step < 1 ? sec.toFixed(1) : `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`}
            </span>
          ))}
        </div>
      </div>
      <div className="bar">
        <div className="transport">
          <button className="round ghost" title={t('Previous frame')} aria-label={t('Previous frame')} onClick={() => (a.current?.pause(), seekTo(fr() - 1))}>
            <Ic n="back" s={15} />
          </button>
          <button className="round play" title={paused ? t('Play') : t('Pause')} aria-label={paused ? t('Play') : t('Pause')} onClick={() => (a.current?.paused ? void a.current.play() : a.current?.pause())}>
            <Ic n={paused ? 'play' : 'pause'} s={17} />
          </button>
          <button className="round ghost" title={t('Next frame')} aria-label={t('Next frame')} onClick={() => (a.current?.pause(), seekTo(fr() + 1))}>
            <Ic n="fwd" s={15} />
          </button>
        </div>
        <Timecode frame={frame} fps={fps} of={total} />
        {here ? <span className="dim tn">{`${here.item.id} v${here.item.version} · ${t('frame {f}', { f: here.item.in + here.offset })}`}</span> : null}
        <span className="grow" />
        <button disabled={!item} onClick={() => item && here && onStage(item.id, (item.in + here.offset) / fps)}>
          {t('Open on Stage')}
        </button>
        <button disabled={!item || sc?.approved === item.hash} onClick={() => item && void host().act(v.id, { op: 'approve-scene', id: item.id, hash: item.hash })}>
          {item && sc?.approved === item.hash ? t('v{v} approved', { v: item.version }) : t('Approve this version')}
        </button>
        <button title="n" disabled={!c?.file} onClick={() => (a.current?.pause(), setRng(null), setComposing(true))}>
          {t('Note this frame')}
        </button>
      </div>
      <div className="dim hint">{t('Shift-drag on the strip, or press I and O, to select a range of the picture. Drag on the music to select part of the song.')}</div>
      {composing && c?.file ? (
        <div className="compose">
          <KindSwitch kind={kind} onKind={setKind} />
          <span className="what">{hint || what}</span>
          {rng ? (
            <button onClick={() => (setKind('change'), setText(rng.track === 'music' ? t('Take this part of the song out') : t('Take this out')))}>{t('Remove this')}</button>
          ) : null}
          <input
            value={text}
            autoFocus
            placeholder={t('What should change here? Enter adds it to your changes')}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') void add(e.ctrlKey || e.metaKey)
              if (e.key === 'Escape') (setComposing(false), setRng(null))
            }}
          />
          <button className="on" onClick={() => void add(false)}>
            {t('Add')}
          </button>
          <button title={t('Ctrl+Enter: the agent gets it right away')} onClick={() => void add(true)}>
            {t('Send now')}
          </button>
        </div>
      ) : null}
      {detail ? <Sources v={v} scene={item?.id ?? null} to={to} /> : null}
      {c?.missing.length ? <div className="missing">{t('Not in this Cut yet: {scenes}', { scenes: c.missing.join(', ') })}</div> : null}
    </section>
  )
}
