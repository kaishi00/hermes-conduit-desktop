/**
 * Where the shot under the Cut's playhead comes from: the take behind it, the stretch the film uses and the
 * stretches it leaves out, which can be played here and offered to the agent ("Use 4.9 to 6.6 s…"), and the shots
 * either side of it. A shot written in code says so. Nothing is edited here: a pick composes a change.
 */
import { useEffect, useRef, useState } from 'react'
import { STILL, STUDIO_FPS, type CutState, type StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { sourceUrl } from './api'
import { Filmstrip } from './Filmstrip'
import { Ic } from './icons'

export interface SourcePick {
  file: string
  name: string
  a: number
  b: number
  scene: string
}

const base = (file: string) => file.split(/[\\/]/).pop() ?? file
const n1 = (s: number) => (Math.round(s * 10) / 10).toString()
/** Shots either side of the one under the playhead in the strip at the bottom. */
const AROUND = 2

export function Origin({ v, c, at, onSeek, onUse, onSource }: { v: StudioView; c: CutState | undefined; at: number | null; onSeek: (frame: number) => void; onUse: (p: SourcePick) => void; onSource: () => void }) {
  const fps = c?.fps ?? STUDIO_FPS
  const it = at != null ? c?.items[at] : undefined
  const scene = it ? v.plan.scenes.find(x => x.id === it.id) : undefined
  const src = scene?.file ? v.sources.find(x => x.file === scene.file) : undefined
  const uses = src?.uses.filter(u => u.scene === it?.id) ?? []
  const elsewhere = src ? [...new Set(src.uses.filter(u => u.scene !== it?.id && u.scene !== 'music').map(u => u.scene))] : []
  const shotOf = (id: string) => (c ? c.items.findIndex(x => x.id === id) + 1 : 0)
  const unused = (src?.unused ?? []).filter(([a, b]) => b - a >= 0.5)
  const [pickI, setPickI] = useState(0)
  const stretch = unused[Math.min(pickI, unused.length - 1)] ?? null
  const preview = useRef<HTMLVideoElement>(null)
  const stopAt = useRef<number | null>(null)
  const [playing, setPlaying] = useState(false)

  // another shot (or another take behind it) starts on its first stretch left out
  useEffect(() => setPickI(0), [src?.file, it?.id])
  const showAt = stretch ? stretch[0] : (uses[0]?.from_s ?? 0)
  // keyed on the file, not the source: every production update brings a fresh one, and must not stop a playing preview
  const videoFile = src?.kind === 'video' ? src.file : null
  useEffect(() => {
    const el = preview.current
    if (!el || !videoFile) return
    // a preview put away mid-play said no pause: the new one starts paused
    setPlaying(false)
    el.pause()
    stopAt.current = null
    const go = () => (el.currentTime = showAt + 0.05)
    if (el.readyState >= 1) go()
    else el.addEventListener('loadedmetadata', go, { once: true })
  }, [videoFile, showAt])

  const playUnused = () => {
    const el = preview.current
    if (!el || !stretch) return
    if (!el.paused) return el.pause()
    el.currentTime = stretch[0]
    stopAt.current = stretch[1]
    void el.play().catch(() => {})
  }

  if (!c?.items.length || at == null || !it) return null
  const n = at + 1
  const unusedTotal = (src?.unused ?? []).reduce((s, [a, b]) => s + (b - a), 0)
  const around = c.items.map((x, i) => ({ x, i })).slice(Math.max(0, at - AROUND), at + AROUND + 1)

  return (
    <aside className="origin" aria-label={t('Where shot {n} comes from', { n })}>
      <div className="o-head">
        <b>{t('Where shot {n} comes from', { n })}</b>
        <span className="dim">{src ? `${src.name}${src.seconds ? ` · ${n1(src.seconds)} s` : ''}` : scene?.file ? scene.file.split(/[\\/]/).pop() : it.id}</span>
        <span className="grow" />
        {src ? (
          <button className="ghost small" title={t('The film with its sources: what it uses and what it leaves out')} onClick={onSource}>
            {t('Source')}
          </button>
        ) : null}
      </div>
      {src && src.kind === 'video' ? (
        <div className="o-body">
          <div className="o-take">
            <video
              key={src.file}
              ref={preview}
              src={sourceUrl(v, src.file)}
              preload="metadata"
              muted={false}
              playsInline
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={e => {
                if (stopAt.current != null && e.currentTarget.currentTime >= stopAt.current) {
                  stopAt.current = null
                  e.currentTarget.pause()
                }
              }}
            />
            {stretch ? <span className="o-tag">{t('Unused · {s} s', { s: n1(unusedTotal) })}</span> : null}
          </div>
          <div className="o-words">
            {src.seconds == null ? (
              <p className="dim">{src.lengthUnknown ? t('Its length can’t be read') : t('Reading its length…')}</p>
            ) : uses.length ? (
              <p>
                {t('Shot {n} uses', { n })}{' '}
                {uses.map((u, k) => (
                  <b key={k} className="aura">
                    {k ? ', ' : ''}
                    {t('{a} to {b} s', { a: n1(u.from_s), b: n1(u.to_s) })}
                  </b>
                ))}
                .
              </p>
            ) : (
              <p>{t('Shot {n} uses all of it.', { n })}</p>
            )}
            {src.seconds == null ? null : unused.length ? (
              <p className="dim">
                {t('Not in the film:')}{' '}
                {unused.slice(0, 4).map(([a, b], k) => (
                  <button key={a} className={'o-stretch' + (k === pickI ? ' on' : '')} onClick={() => setPickI(k)}>
                    {t('{a} to {b} s', { a: n1(a), b: n1(b) })}
                  </button>
                ))}
                {unused.length > 4 ? ` ${t('and {n} more', { n: unused.length - 4 })}` : ''}
              </p>
            ) : (
              <p className="dim">{t('The film uses all of this take.')}</p>
            )}
            {elsewhere.length ? <p className="dim">{t('Also in {shots}', { shots: elsewhere.map(id => (shotOf(id) ? t('shot {n}', { n: shotOf(id) }) : id)).join(', ') })}</p> : null}
            {stretch ? (
              <div className="o-acts">
                <button className="ghost small" onClick={playUnused}>
                  <Ic n={playing ? 'pause' : 'play'} s={12} />
                  {playing ? t('Pause') : t('Play unused')}
                </button>
                <button className="gold-soft small" onClick={() => onUse({ file: src.file, name: src.name, a: stretch[0], b: stretch[1], scene: it.id })}>
                  {t('Use {a} to {b} s…', { a: n1(stretch[0]), b: n1(stretch[1]) })}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="o-body code">
          <p>
            {!scene?.file
              ? t('Shot {n} is made by the scene {scene}, not from footage.', { n, scene: it.id })
              : STILL.test(scene.file)
                ? t('Shot {n} is the still {file}, held as long as the shot runs.', { n, file: base(scene.file) })
                : t('Shot {n} is {file}, which isn’t among the folder’s videos.', { n, file: base(scene.file) })}
          </p>
          <p className="dim">{t('v{v} · {s} s in the film', { v: it.version, s: ((it.out - it.in) / fps).toFixed(2) })}</p>
        </div>
      )}
      <div className="o-around">
        {around.map(({ x, i }) => {
          const w = 92
          return (
            <button key={`${x.id}-${i}`} className={'o-shot' + (i === at ? ' here' : '')} title={`${t('shot {n}', { n: i + 1 })} · ${x.id}`} onClick={() => onSeek(c.starts?.[i] ?? 0)}>
              <span className="o-lab">{t('Shot {n}', { n: i + 1 })}</span>
              <span className="o-film" style={{ width: w }}>
                <Filmstrip v={v} item={x} width={w} height={52} />
              </span>
            </button>
          )
        })}
      </div>
    </aside>
  )
}
