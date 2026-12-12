/**
 * The Board: the film beat by beat. Beside it, the idea in a sentence or two, how far the making is, and who is on
 * what. Each beat's row holds the shots that make it (from its scene up to the next beat's), each saying where it
 * stands; a press on a shot opens it on the Stage, a press on a beat's words picks it to say what should change there.
 * Without beats (an agent laid none) the film shows shot by shot, so a production cut from footage still has a Board.
 * Under it, the shelf: everything the agents made or found. Useful, never required.
 */
import { useMemo, useState } from 'react'
import type { ChangeKind, StudioView } from '@shared/studio'
import { STUDIO_FPS, shownState, slotVersion, studioFileUrl } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { Filmstrip } from './Filmstrip'
import { Ic } from './icons'
import { KindSwitch } from './KindSwitch'
import { faceColor } from './Side'
import { ShotBadge } from './Timeline'
import { boardRows, mmss } from './layout'

const PICTURE = /\.(png|jpe?g|webp|gif)$/i
const MOVING = /\.(mp4|mov|webm|m4v|mkv)$/i
const SOUND = /\.(mp3|wav|m4a|aac|ogg|flac)$/i
/** A shot's tile; a beat of many shots gets smaller ones, in one line that scrolls along. */
const TILE = { w: 176, h: 99 }
const TILE_MANY = { w: 128, h: 72 }


export function Board({ v, to, onScene }: { v: StudioView; to?: string; onScene: (scene: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [kind, setKind] = useState<ChangeKind>('change')
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const beat = v.board.find(b => b.id === picked) ?? null
  const c = v.cuts.working
  const fps = c?.fps ?? STUDIO_FPS
  const rows = useMemo(() => boardRows(v.board, c), [v.board, c])
  const kept = useMemo(() => {
    const k = new Set<string>()
    for (const ch of v.changes) if (ch.kind === 'keep' && ch.status === 'kept') for (const id of [ch.scene, ...(ch.sceneParts ?? []).map(p => p.scene)]) if (id) k.add(id)
    return k
  }, [v.changes])
  const items = c?.items ?? []
  const approved = items.filter(x => v.scenes[x.id]?.approved === x.hash).length
  const live = v.agents.filter(a => a.state !== 'gone')
  const shelf = useMemo(() => {
    // the newest version of each slot, newest first
    const bySlot = new Map<string, (typeof v.shelf)[number]>()
    for (const e of v.shelf) if ((bySlot.get(e.slot)?.version ?? 0) < e.version) bySlot.set(e.slot, e)
    return [...bySlot.values()].sort((a, b) => b.created - a.created)
  }, [v.shelf])

  const add = async (now: boolean) => {
    if (!beat) return setHint(t('Pick a beat first'))
    if (kind === 'change' && !text.trim()) return setHint(t('Write what should change'))
    if (now && !to) return setHint(t('No agent to send it to yet'))
    const r = await host().act(v.id, { op: 'change', where: 'board', beat: beat.id, kind, text, now, to })
    if (r.error) return setHint(r.error)
    setText('')
    setHint('')
  }
  const pick = (id: string) => setPicked(picked === id ? null : id)
  const shelfOf = (slot: string) => slotVersion(v.shelf.filter(x => x.slot === slot))
  // a beat with no shots: its scene isn't in the film yet, or an earlier beat that names it shows it
  const planned = (scene: string | undefined) => {
    if (!scene) return t('not made yet')
    const under = rows.find(x => x.beat?.scene === scene && x.shots.length)?.beat
    return under ? t('{scene}, under {beat}', { scene, beat: under.title }) : t('{scene}, not in the film yet', { scene })
  }

  return (
    <section className="board studio-view">
      <div className="b-main">
        <aside className="b-side">
          <div className="b-block">
            <span className="b-cap">{t('The idea')}</span>
            {v.idea ? <p className="b-idea">{v.idea}</p> : <p className="dim">{t('No idea written yet. An agent puts the film in a sentence or two with studio_board.')}</p>}
          </div>
          <div className="b-block">
            <span className="b-cap">{t('Making')}</span>
            <div className="b-meter">
              <span>{t('Approved')}</span>
              <i>
                <b style={{ width: `${items.length ? (approved / items.length) * 100 : 0}%` }} />
              </i>
              <span className="dim">{t('{n} of {m}', { n: approved, m: items.length })}</span>
            </div>
            {v.rendering ? (
              <div className="b-meter aura">
                <span>{t('Rendering')}</span>
                <i>
                  <b style={{ width: `${Math.round(v.rendering.progress * 100)}%` }} />
                </i>
                <span className="dim">{t('shot {n}', { n: items.findIndex(x => x.id === v.rendering!.id) + 1 || v.rendering.id })}</span>
              </div>
            ) : v.queue.length ? (
              <p className="dim">{t('{n} waiting to render', { n: v.queue.length })}</p>
            ) : null}
          </div>
          <div className="b-block">
            <span className="b-cap">{t('Who is on what')}</span>
            {live.length ? (
              live.map(a => (
                <div key={a.id} className="b-agent">
                  <span className={`face ${shownState(a)}`} style={{ ['--face' as string]: faceColor(a.name) }}>
                    {Array.from(a.name)[0]?.toUpperCase()}
                  </span>
                  <span className="b-who">
                    <b>{a.name}</b>
                    <span className={shownState(a) === 'working' ? 'aura-text' : 'dim'}>{a.status || (shownState(a) === 'working' ? t('Working') : a.state === 'waiting' ? t('Waiting for you') : t('Idle'))}</span>
                  </span>
                </div>
              ))
            ) : (
              <p className="dim">{t('No agent here yet.')}</p>
            )}
          </div>
        </aside>
        <div className="b-film">
          <div className="b-head">
            <span className="b-cap">{v.board.length ? t('The film, beat by beat') : t('The film, shot by shot')}</span>
            <span className="grow" />
            <span className="dim">{items.length ? t('Press a shot to open it on the Stage') : ''}</span>
          </div>
          {!v.board.length ? <p className="dim b-nobeats">{t('No beats yet. Ask an agent to lay them out when you want to plan; until then the Board shows the film shot by shot.')}</p> : null}
          <div className="b-rows">
            {rows.map((r, k) => {
              const first = r.shots[0]
              const last = r.shots[r.shots.length - 1]
              const from = first != null && c?.starts ? c.starts[first] / fps : null
              const to_ = last != null && c?.starts ? (c.starts[last] + items[last].out - items[last].in) / fps : null
              const refs = (r.beat?.refs ?? []).map(shelfOf).filter(e => e && PICTURE.test(e.file))
              const tile = r.shots.length > 4 ? TILE_MANY : TILE
              return (
                <div key={r.beat?.id ?? `r${k}`} className={'b-row' + (r.beat && picked === r.beat.id ? ' on' : '')}>
                  <div
                    className="b-words"
                    role={r.beat ? 'button' : undefined}
                    tabIndex={r.beat ? 0 : undefined}
                    aria-pressed={r.beat ? picked === r.beat.id : undefined}
                    onClick={() => r.beat && pick(r.beat.id)}
                    onKeyDown={e => r.beat && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), pick(r.beat.id))}
                  >
                    <b>{r.beat ? r.beat.title : r.shots[0] === 0 && v.board.length ? t('Before the first beat') : t('Shots {a} to {b}', { a: (r.shots[0] ?? 0) + 1, b: (r.shots[r.shots.length - 1] ?? 0) + 1 })}</b>
                    {r.beat?.what ? <span>{r.beat.what}</span> : null}
                  </div>
                  <div className={'b-shots' + (tile === TILE_MANY ? ' many' : '')}>
                    {r.shots.map(i => {
                      const it = items[i]
                      const s = v.scenes[it.id]
                      const rendering = v.rendering?.id === it.id
                      const behind = !!s && s.hash !== it.hash
                      return (
                        <button key={`${it.id}-${i}`} className={'b-shot' + (rendering ? ' working' : '') + (behind && !rendering ? ' behind' : '')} title={`${t('shot {n}', { n: i + 1 })} · ${it.id} v${it.version}`} onClick={() => onScene(it.id)}>
                          <Filmstrip v={v} item={it} width={tile.w} height={tile.h} />
                          <span className="b-n">{i + 1}</span>
                          <ShotBadge w={tile.w} rendering={rendering ? (v.rendering?.progress ?? 0) : null} broken={behind && s?.error ? s.version : null} approved={s?.approved === it.hash} newer={!!s?.approved && s.approved !== it.hash} kept={kept.has(it.id)} version={it.version} />
                        </button>
                      )
                    })}
                    {!r.shots.length ? (
                      <div className="b-shot planned">
                        {refs.length ? <img src={studioFileUrl(v, refs[0]!.file) ?? ''} alt="" /> : null}
                        <span className="b-plan">{planned(r.beat?.scene)}</span>
                      </div>
                    ) : null}
                  </div>
                  <div className="b-when">{from != null && to_ != null ? t('{a} to {b}', { a: mmss(from), b: mmss(to_) }) : ''}</div>
                </div>
              )
            })}
            {!rows.length ? <p className="dim">{t('Nothing in the film yet.')}</p> : null}
          </div>
        </div>
      </div>
      {shelf.length ? (
        <div className="b-shelf">
          <div className="b-head">
            <span className="b-cap">{t('Shelf')}</span>
            <span className="dim">{t('Everything the agents made or found, versions kept')}</span>
          </div>
          <div className="b-shelf-row">
            {shelf.slice(0, 24).map(e => {
              const url = studioFileUrl(v, e.file)
              return (
                <div key={e.id} className="b-asset" title={e.note || e.title}>
                  <span className="b-thumb">
                    {url && PICTURE.test(e.file) ? <img src={url} alt="" /> : url && MOVING.test(e.file) ? <video src={`${url}#t=0.5`} preload="metadata" muted playsInline /> : <span className="b-sound"><Ic n="wave" s={16} />{SOUND.test(e.file) ? e.title : e.kind}</span>}
                  </span>
                  <b>{e.title}</b>
                  <span className="dim">{[e.by, e.approved ? t('approved') : `v${e.version}`].filter(Boolean).join(' · ')}</span>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
      {v.board.length ? (
        <div className="compose">
          <KindSwitch kind={kind} onKind={setKind} />
          <span className="what">{hint || (beat ? beat.title : t('Pick a beat to say what should change there'))}</span>
          {beat?.scene && v.scenes[beat.scene] ? <button onClick={() => onScene(beat.scene!)}>{t('Open on Stage')}</button> : null}
          <input
            value={text}
            placeholder={t('What should change in this beat? Enter adds it to your changes')}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') void add(e.ctrlKey || e.metaKey)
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
    </section>
  )
}
