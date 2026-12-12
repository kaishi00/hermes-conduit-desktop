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
import { Compose } from './Compose'
import { carry, useReportShown, useShownCut } from './shownCut'
import { Ic } from './icons'
import { Timecode } from './Timecode'
import { Timeline, type Range } from './Timeline'
import { Sources } from './Sources'

export interface CutFocus {
  seq: number
  cut: string
  frames: [number, number]
  track: Track
}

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
  const [busy, setBusy] = useState(false)
  const a = useRef<HTMLVideoElement>(null)
  const b = useRef<HTMLVideoElement>(null)
  const goTo = useRef<number | null>(null)

  const other = cmp ? cutOf(v, cmp) : undefined
  // a Working Cut that changed while the person watches never swaps under them; it offers itself
  const { c, live, newer, show } = useShownCut(v, pick, !paused || frame > 0)
  // Approve cut in the header approves the Working Cut the person is watching, not a newer one waiting
  useReportShown(pick === 'working' ? c : undefined, onShown)
  const total = c?.frames || 1
  // a Cut's frames count at the rate it was assembled at
  const fps = c?.fps ?? STUDIO_FPS
  const fpsB = other?.fps ?? STUDIO_FPS
  const src = fileUrl(v, c)

  useEffect(() => {
    const el = a.current
    if (!el || !src) return
    if (el.dataset.src === src) return
    const keep = goTo.current
    goTo.current = null
    const keepT = el.currentTime
    el.dataset.src = src
    el.src = src
    el.addEventListener('loadedmetadata', () => (el.currentTime = keep != null ? keep / fps + 0.001 : Math.min(keepT, el.duration || 0)), { once: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  const otherSrc = fileUrl(v, other)
  useEffect(() => {
    if (b.current && otherSrc && b.current.dataset.src !== otherSrc) {
      b.current.dataset.src = otherSrc
      b.current.src = otherSrc
    }
  }, [otherSrc])

  const fr = () => Math.round((a.current?.currentTime ?? 0) * fps + 1e-3)
  const seekTo = (f: number) => {
    if (!a.current) return
    a.current.currentTime = Math.max(0, Math.min(total - 1, f)) / fps + 0.001
    setFrame(Math.max(0, Math.min(total - 1, f)))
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
    if (busy) return
    if (kind === 'change' && !text.trim()) return setHint(t('Write what should change'))
    if (now && !to) return setHint(t('No agent to send it to yet'))
    setBusy(true)
    const r = await host()
      .act(v.id, { op: 'change', where: 'cut', cut: pick, cutKey: c?.key, frame: fr(), range: rng ? [rng.a, rng.b] : null, track: rng?.track ?? 'picture', kind, text, now, to })
      .finally(() => setBusy(false))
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
          <button className="newer" onClick={() => ((goTo.current = carry(c, live, fr())), show())}>
            {t('Newer Working Cut ready · Load')}
          </button>
        ) : null}
        {!c?.file ? <div className="cut-empty">{pick === 'approved' ? t('Nothing approved yet. Approve a scene version in the Working Cut.') : v.problem ? v.problem : t('Rendering the first versions…')}</div> : null}
      </div>
      <Timeline
        v={v}
        c={c}
        liveKey={live?.key}
        pick={pick}
        other={other}
        frame={frame}
        playing={!paused}
        rng={rng}
        join={null}
        music="lane"
        onSeek={f => (a.current?.pause(), seekTo(f))}
        onRange={(r, done) => {
          a.current?.pause()
          setRng(r)
          if (done && r) (seekTo(r.a), setComposing(true))
        }}
      />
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
        <Compose
          kind={kind}
          onKind={setKind}
          what={hint || what}
          text={text}
          onText={setText}
          onAdd={now => void add(now)}
          onCancel={() => (setComposing(false), setRng(null))}
          placeholder={t('What should change here? Enter adds it to your changes')}
          busy={busy}
        >
          {rng ? (
            <button onClick={() => (setKind('change'), setText(rng.track === 'music' ? t('Take this part of the song out') : t('Take this out')))}>{t('Remove this')}</button>
          ) : null}
        </Compose>
      ) : null}
      {detail ? <Sources v={v} scene={item?.id ?? null} to={to} /> : null}
      {c?.missing.length ? <div className="missing">{t('Not in this Cut yet: {scenes}', { scenes: c.missing.join(', ') })}</div> : null}
    </section>
  )
}
