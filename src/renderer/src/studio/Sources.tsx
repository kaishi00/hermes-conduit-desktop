/**
 * The Cut in detail: the source behind the scene under the playhead (or any
 * footage or song the production has), with the stretches the Cut uses and
 * the ones it leaves out, its transcript, and every unused stretch in the
 * production. A press plays the source there; a Shift-drag on the bar (or a
 * Shift-click on a line of the transcript) picks a stretch, and a pick
 * composes a change: use it instead, add it, or anything in words. Nothing
 * is edited here: the agent makes the change and works out what it moves.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeKind, Segment, SourceInfo, StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host, sourceUrl } from './api'
import { KindSwitch } from './KindSwitch'

type Pick = { a: number; b: number } | null

const s2 = (n: number) => `${n.toFixed(2)} s`
const span = (a: number, b: number) => `${a.toFixed(2)}–${b.toFixed(2)} s`

export function Sources({ v, scene, to }: { v: StudioView; scene: string | null; to: string | undefined }) {
  // the scene under the Cut's playhead names its source, until the person picks another
  const followed = useMemo(() => {
    const file = v.plan.scenes.find(x => x.id === scene)?.file
    return file ? (v.sources.find(x => x.file === file) ?? null) : null
  }, [v.plan.scenes, v.sources, scene])
  const [chosen, setChosen] = useState<string | null>(null)
  const src: SourceInfo | null = (chosen ? v.sources.find(x => x.file === chosen) : null) ?? followed ?? v.sources[0] ?? null
  const [at, setAt] = useState(0)
  const [rng, setRng] = useState<Pick>(null)
  const [segments, setSegments] = useState<Segment[]>([])
  const [kind, setKind] = useState<ChangeKind>('change')
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const [unreadable, setUnreadable] = useState('')
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const dragFrom = useRef<number | null>(null)
  const lastLine = useRef<number | null>(null)
  // a chip's stretch on a source not shown yet: placed once that source is up, so the switch's reset doesn't wipe it
  const pending = useRef<{ file: string; a: number; b: number; seconds: number | null } | null>(null)
  const len = src?.seconds ?? 0

  useEffect(() => {
    setRng(null)
    setAt(0)
    setSegments([])
    setUnreadable('')
    lastLine.current = null
    const p = pending.current
    pending.current = null
    if (p && p.file === src?.file) place(p)
    if (!src?.transcript) return
    let gone = false
    void host()
      .act(v.id, { op: 'transcript', source: src.file })
      .then(r => {
        if (gone) return
        if (r.error) setUnreadable(r.error)
        else setSegments((r.ok as Segment[]) ?? [])
      })
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src?.file, src?.transcript, v.id])

  const seek = (sec: number) => {
    const el = media.current
    const n = Math.max(0, Math.min(len || sec, sec))
    if (el) el.currentTime = n
    setAt(n)
  }
  // a stretch of a source, its playhead at the start; that source's own length bounds the seek
  function place(p: { a: number; b: number; seconds: number | null }) {
    setRng({ a: p.a, b: p.b })
    const sec = Math.max(0, Math.min(p.seconds ?? p.a, p.a))
    if (media.current) media.current.currentTime = sec
    setAt(sec)
  }
  const secAt = (el: HTMLElement, x: number) => {
    const r = el.getBoundingClientRect()
    return Math.max(0, Math.min(len, ((x - r.left) / r.width) * len))
  }
  const pct = (sec: number) => `${(len ? (sec / len) * 100 : 0).toFixed(3)}%`

  // a stretch picked or words typed hold this source, so the Cut's playhead moving on doesn't swap it underneath
  const hold = () => {
    if (!chosen && src) setChosen(src.file)
  }
  const usedHere = (a: number, b: number) => (src?.uses ?? []).filter(u => u.from_s < b && u.to_s > a).map(u => u.scene)
  const forScene = scene && v.plan.scenes.some(x => x.id === scene && x.file) ? scene : null

  const add = async (now: boolean, words = text) => {
    if (!src) return
    if (kind === 'change' && !words.trim()) return setHint(t('Write what should change'))
    if (now && !to) return setHint(t('No agent to send it to yet'))
    // the playhead as the player has it now: a seek while paused can leave the shown time behind
    const here = media.current && Number.isFinite(media.current.currentTime) ? media.current.currentTime : at
    const seconds: [number, number] = rng ? [rng.a, rng.b] : [here, here]
    const r = await host().act(v.id, { op: 'change', where: 'source', source: src.file, seconds, scene: forScene ?? undefined, kind, text: words, now, to })
    if (r.error) return setHint(r.error)
    setText('')
    setHint('')
    setRng(null)
  }

  if (!v.sources.length) return <div className="sources dim empty">{t('No footage or music in this production yet.')}</div>

  const unusedAll = v.sources.flatMap(x => x.unused.map(([a, b]) => ({ src: x, a, b }))).filter(u => u.b - u.a >= 2)
  const what = !src ? '' : rng ? `${src.name} · ${span(rng.a, rng.b)}${usedHere(rng.a, rng.b).length ? ` · ${t('used in {scenes}', { scenes: usedHere(rng.a, rng.b).join(', ') })}` : ` · ${t('not in the Cut')}`}` : `${src.name} · ${s2(at)}`

  return (
    <div className="sources">
      <div className="bar">
        <span className="dim">{t('Source')}</span>
        <select aria-label={t('Source')} value={src?.file ?? ''} onChange={e => setChosen(e.target.value === followed?.file ? null : e.target.value)}>
          {v.sources.map(x => (
            <option key={x.file} value={x.file}>
              {x.name}
              {x.uses.length ? '' : ` · ${t('not in the Cut')}`}
            </option>
          ))}
        </select>
        {chosen ? (
          <button className="link-inline" onClick={() => setChosen(null)}>
            {t('Follow the Cut')}
          </button>
        ) : null}
        <span className="grow" />
        <span className="dim">
          {src?.seconds ? s2(src.seconds) : src?.lengthUnknown ? t('Its length can’t be read') : t('Reading its length…')}
          {src?.rate ? ` · ${t('{fps} fps', { fps: +src.rate.toFixed(3) })}` : ''}
          {src?.copies?.length ? ` · ${src.copies.length === 1 ? t('1 copy') : t('{n} copies', { n: src.copies.length })}` : ''}
          {src?.uses.length ? ` · ${t('used in {scenes}', { scenes: src.uses.map(u => (u.scene === 'music' ? t('Music') : u.scene)).join(', ') })}` : ''}
        </span>
      </div>
      {src ? (
        <div
          className="src-bar"
          onPointerDown={e => {
            if (!len) return
            e.currentTarget.setPointerCapture(e.pointerId)
            media.current?.pause()
            const sec = secAt(e.currentTarget, e.clientX)
            if (e.shiftKey) {
              hold()
              dragFrom.current = sec
              setRng({ a: sec, b: sec })
            } else {
              dragFrom.current = null
              seek(sec)
            }
          }}
          onPointerMove={e => {
            if (!len || !e.buttons) return
            const sec = secAt(e.currentTarget, e.clientX)
            if (dragFrom.current != null) setRng({ a: Math.min(dragFrom.current, sec), b: Math.max(dragFrom.current, sec) })
            else seek(sec)
          }}
          onPointerUp={() => {
            if (dragFrom.current == null) return
            dragFrom.current = null
            const keep = rng && rng.b - rng.a >= 0.2 ? rng : null
            setRng(keep)
            if (keep) seek(keep.a)
          }}
        >
          {src.unused.map(([a, b]) => (
            <div key={`u${a}`} className="unused" style={{ left: pct(a), width: pct(b - a) }} title={`${t('Not in the Cut')} · ${span(a, b)}`} />
          ))}
          {src.uses.map(u => (
            <div key={`${u.scene}-${u.from_s}`} className={`use${u.scene === scene ? ' sel' : ''}`} style={{ left: pct(u.from_s), width: pct(u.to_s - u.from_s) }} title={`${u.scene === 'music' ? t('Music') : u.scene} · ${span(u.from_s, u.to_s)}`}>
              <b>{u.scene === 'music' ? t('Music') : u.scene}</b>
            </div>
          ))}
          {rng ? <div className="rng" style={{ left: pct(rng.a), width: pct(rng.b - rng.a) }} /> : null}
          <div className="head" style={{ left: pct(at) }} />
        </div>
      ) : null}
      {src ? (
        <div className="src-body">
          {src.kind === 'video' ? (
            <video key={src.file} ref={media} src={sourceUrl(v, src.file)} preload="metadata" playsInline controls onTimeUpdate={e => setAt(e.currentTarget.currentTime)} />
          ) : (
            <audio key={src.file} ref={media} src={sourceUrl(v, src.file)} preload="metadata" controls onTimeUpdate={e => setAt(e.currentTarget.currentTime)} />
          )}
          <div className="transcript">
            {segments.length ? (
              segments.map((g, i) => {
                const used = usedHere(g.start, g.end).length > 0
                const picked = rng && g.start < rng.b && g.end > rng.a
                const now = at >= g.start && at < g.end
                return (
                  <button
                    key={i}
                    className={'line' + (used ? '' : ' cut-out') + (picked ? ' picked' : '') + (now ? ' now' : '')}
                    title={used ? t('used in {scenes}', { scenes: usedHere(g.start, g.end).join(', ') }) : t('Not in the Cut')}
                    onClick={e => {
                      if (e.shiftKey && lastLine.current != null && lastLine.current < segments.length) {
                        hold()
                        const from = segments[Math.min(lastLine.current, i)]
                        const until = segments[Math.max(lastLine.current, i)]
                        setRng({ a: from.start, b: until.end })
                        seek(from.start)
                      } else {
                        lastLine.current = i
                        setRng(null)
                        seek(g.start)
                      }
                    }}
                  >
                    <span className="tc">{g.start.toFixed(1)}</span>
                    {g.speaker ? <b>{g.speaker} </b> : null}
                    {g.text}
                  </button>
                )
              })
            ) : (
              <div className="dim">{unreadable ? t('The transcript can’t be read: {why}', { why: unreadable }) : src.transcript ? t('Reading the transcript…') : t('No transcript yet. Ask your agent to write one (studio_transcript) to read along and point at lines.')}</div>
            )}
          </div>
        </div>
      ) : null}
      <div className="compose">
        <KindSwitch kind={kind} onKind={setKind} />
        <span className="what">{hint || what}</span>
        {rng && src?.kind === 'audio' ? <button onClick={() => void add(false, t('Use this part of the song'))}>{t('Use this part of the song')}</button> : null}
        {rng && src?.kind === 'video' && forScene && !usedHere(rng.a, rng.b).includes(forScene) ? (
          <button onClick={() => void add(false, t('Use this instead of {scene}', { scene: forScene }))}>{t('Use instead of {scene}', { scene: forScene })}</button>
        ) : null}
        {rng && src?.kind === 'video' && forScene ? <button onClick={() => void add(false, t('Add this after {scene}', { scene: forScene }))}>{t('Add after {scene}', { scene: forScene })}</button> : null}
        <input
          value={text}
          placeholder={t('What should happen with this? Enter adds it to your changes')}
          onChange={e => (hold(), setText(e.target.value))}
          onKeyDown={e => {
            if (e.key === 'Enter') void add(e.ctrlKey || e.metaKey)
            if (e.key === 'Escape') setRng(null)
          }}
        />
        <button className="on" onClick={() => void add(false)}>
          {t('Add')}
        </button>
        <button title={t('Ctrl+Enter: the agent gets it right away')} onClick={() => void add(true)}>
          {t('Send now')}
        </button>
      </div>
      <div className="dim hint">{t('Press the bar to play the source there; Shift-drag on it, or Shift-click a second line of the transcript, to pick a stretch.')}</div>
      {unusedAll.length ? (
        <div className="unused-list">
          <span className="dim">{t('Not in the Cut')}</span>
          {unusedAll.slice(0, 40).map(u => (
            <button
              key={`${u.src.file}-${u.a}`}
              className="chip"
              onClick={() => {
                const pick = { file: u.src.file, a: u.a, b: u.b, seconds: u.src.seconds ?? null }
                setChosen(u.src.file === followed?.file ? null : u.src.file)
                // the latest click wins: an earlier one still waiting for its source is dropped
                pending.current = u.src.file === src?.file ? null : pick
                if (!pending.current) place(pick)
              }}
            >
              {u.src.name} · {span(u.a, u.b)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
