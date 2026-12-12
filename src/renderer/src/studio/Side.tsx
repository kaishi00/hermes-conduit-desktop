/**
 * Beside the Stage and the Cut: the person's changes, collected anywhere in
 * the production and sent together (or kept as pins agents preserve, or
 * parked as "just looking"); the agents in the production and whether a
 * change reaches them at once; the notes sent and what came back; the shelf;
 * what happened.
 */
import { useState, type ReactNode } from 'react'
import { STUDIO_FPS, studioFileUrl, type Change, type StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { Ic } from './icons'
import { kindWord } from './KindSwitch'
import { timecode } from './Timecode'
import type { Here } from './Film'

const AUDIO = /^(mp3|wav|m4a|aac|ogg|flac)$/
const PICTURE = /^(png|jpe?g|webp|gif)$/

/** A shot as the person knows it: its number in the Working Cut (the scene's id when it isn't in it). */
const shotOf = (v: StudioView, scene: string | undefined): string => {
  const i = scene ? (v.cuts.working?.items.findIndex(x => x.id === scene) ?? -1) : -1
  return i >= 0 ? t('Shot {n}', { n: i + 1 }) : (scene ?? '')
}
const tc = (f: number, fps: number) => {
  const x = timecode(f, fps)
  return `${x.clock}:${x.frames}`
}
const markWord = (k: string) => (k === 'point' ? t('point') : k === 'circle' ? t('circle') : k === 'draw' ? t('drawing') : t('region'))

/** Whether a change is on the frame the film is held at: made there, or on the same frame of the same shot. */
export function onFrame(ch: Change, here: Here): boolean {
  if (ch.film || !ch.cutFrames) return false
  if (ch.cutKey === here.cutKey) return ch.cutFrames[0] <= here.frame && here.frame <= ch.cutFrames[1]
  return !!ch.sceneParts?.some(p => p.scene === here.scene && p.from_frame <= here.sceneFrame && here.sceneFrame <= p.to_frame)
}

function where(v: StudioView, ch: Change): string {
  if (ch.film) return t('The whole film')
  if (ch.beat) return `${ch.beat.title} · ${t('Board@@studio')}`
  if (ch.source) {
    const s = ch.source
    const span = s.to_s > s.from_s ? `${s.from_s.toFixed(2)}–${s.to_s.toFixed(2)} s` : `${s.from_s.toFixed(2)} s`
    return `${s.name} · ${span} · ${t('Source')}`
  }
  if (ch.asset) return t('{title} v{v} · shelf', { title: ch.asset.title, v: ch.asset.version })
  if (ch.cutFrames) {
    const [a, b] = ch.cutFrames
    const fps = ch.fps ?? STUDIO_FPS
    const pass = ch.cut && ch.cut !== 'working' ? ` · ${(ch.seenIn ?? '').replace(/^the /, '')}` : ''
    if (ch.join) return `${t('Join {a} into {b}', { a: shotOf(v, ch.join[0]), b: shotOf(v, ch.join[1]) })} · ${tc(a, fps)}${pass}`
    const parts = ch.sceneParts ?? []
    const shots = [...new Set(parts.map(p => shotOf(v, p.scene)))]
    const shot = shots.length > 2 ? `${shots[0]} → ${shots[shots.length - 1]}` : shots.join(', ')
    const span = a === b ? tc(a, fps) : `${tc(a, fps)}–${tc(b + 1, fps)}`
    return `${ch.track === 'music' ? t('Music') + ' · ' : ''}${shot} · ${span}${ch.mark ? ' · ' + markWord(ch.mark.tool) : ''}${pass}`
  }
  return `${ch.object || (ch.box ? t('region') : t('frame'))} · ${(ch.t ?? 0).toFixed(2)} s · ${ch.scene ?? ''} v${ch.sceneVersion ?? ''} · ${t('Stage@@studio')}`
}

/** The change stays tied to what the person saw; say so when the work has moved on. */
function moved(v: StudioView, ch: Change): string | null {
  const parts = ch.sceneParts?.map(p => ({ scene: p.scene, version: p.version })) ?? (ch.scene ? [{ scene: ch.scene, version: ch.sceneVersion }] : [])
  const m = parts.filter(p => v.scenes[p.scene] && v.scenes[p.scene].version !== p.version)
  return m.length ? t('Seen on {then} · now {now}. The picture is what you saw.', { then: m.map(p => `${p.scene} v${p.version}`).join(', '), now: m.map(p => `v${v.scenes[p.scene].version}`).join(', ') }) : null
}

const ago = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000)
  return s < 60 ? t('{n} s ago', { n: s }) : s < 3600 ? t('{n} min ago', { n: Math.round(s / 60) }) : t('{n} h ago', { n: Math.round(s / 3600) })
}

const FOLDED = 'conduit.studio.folded'

/** A side section that folds; what the person folded stays folded. Empty sections start folded. */
function Section({ id, title, count, empty, children }: { id: string; title: string; count?: number; empty?: boolean; children: ReactNode }) {
  const [folded, setFolded] = useState<boolean | null>(() => {
    const all = JSON.parse(localStorage.getItem(FOLDED) ?? '{}') as Record<string, boolean>
    return id in all ? all[id] : null
  })
  const shut = folded ?? !!empty
  const toggle = () => {
    const all = JSON.parse(localStorage.getItem(FOLDED) ?? '{}') as Record<string, boolean>
    all[id] = !shut
    localStorage.setItem(FOLDED, JSON.stringify(all))
    setFolded(!shut)
  }
  return (
    <section className={'fold' + (shut ? ' shut' : '')}>
      <h3>
        <button className="fold-head" aria-expanded={!shut} onClick={toggle}>
          <span className="caret" aria-hidden="true">
            ›
          </span>
          {title}
          {count ? <span className="count">{count}</span> : null}
        </button>
      </h3>
      {shut ? null : children}
    </section>
  )
}

const TAB = 'conduit.studio.sideTab'

/** What an agent is doing, in the face colour it keeps across the window. */
export function faceColor(name: string): string {
  const palette = ['#e39a78', '#8fd39a', '#e0ab47', '#b9a2f0', '#78c6d9', '#f0a3c0']
  let h = 0
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return palette[h % palette.length]
}

export function Side({ v, to, here, onTo, onJump, onAgents }: { v: StudioView; to: string | undefined; here: Here | null; onTo: (id: string) => void; onJump: (ch: Change) => void; onAgents: () => void }) {
  const act = (a: Parameters<ReturnType<typeof host>['act']>[1]) => void host().act(v.id, a)
  const open = v.changes.filter(c => c.status !== 'sent')
  const drafts = open.filter(c => c.kind === 'change')
  const kept = open.filter(c => c.kind === 'keep')
  const looks = open.filter(c => c.kind === 'look')
  const ready = drafts.filter(c => c.text.trim()).length
  const live = v.agents.filter(a => a.state !== 'gone')
  const gone = v.agents.filter(a => a.state === 'gone')
  const [error, setError] = useState('')
  // the person's pick stays; until they pick, open changes come first
  const [picked, setPicked] = useState<'changes' | 'room' | null>(() => (localStorage.getItem(TAB) as 'changes' | 'room' | null) ?? null)
  const tab = picked ?? (open.length ? 'changes' : 'room')
  const pick = (next: 'changes' | 'room') => {
    localStorage.setItem(TAB, next)
    setPicked(next)
  }
  const target = live.find(a => a.id === to)
  const [filmNote, setFilmNote] = useState<string | null>(null)
  const addFilmNote = async () => {
    if (!filmNote?.trim()) return setFilmNote(null)
    const r = await host().act(v.id, { op: 'change', where: 'film', kind: 'change', text: filmNote })
    if (r.error) return setError(r.error)
    setFilmNote(null)
  }
  // while the film is held, what's on that frame comes first
  const onHere = here ? open.filter(c => onFrame(c, here)) : []
  const rest = (list: Change[]) => list.filter(c => !onHere.includes(c))

  const card = (ch: Change) => (
    <div className={`card ch k-${ch.kind}`} key={ch.id}>
      <div className="row top">
        {ch.frame ? (
          <button className="crop" title={t('Go there')} onClick={() => onJump(ch)}>
            <img src={studioFileUrl(v, ch.frame) ?? ''} alt="" />
          </button>
        ) : null}
        <div className="grow where" title={where(v, ch)}>
          {where(v, ch)}
        </div>
        <button className="x" title={t('Remove')} aria-label={t('Remove')} onClick={() => act({ op: 'change-remove', id: ch.id })}>
          <Ic n="x" s={14} />
        </button>
      </div>
      <div className="kind" role="group" aria-label={t('What it is')}>
        {(['change', 'keep', 'look'] as const).map(k => (
          <button key={k} className={`k-${k}${ch.kind === k ? ' on' : ''}`} aria-pressed={ch.kind === k} onClick={() => act({ op: 'change-edit', id: ch.id, kind: k })}>
            {kindWord(k)}
          </button>
        ))}
      </div>
      <textarea
        defaultValue={ch.text}
        rows={2}
        placeholder={ch.kind === 'change' ? t('What should change?') : ch.kind === 'keep' ? t('Why keep it (optional)') : t('A note to yourself (not sent)')}
        onBlur={e => e.target.value !== ch.text && act({ op: 'change-edit', id: ch.id, text: e.target.value })}
      />
      {moved(v, ch) ? <div className="stale">{moved(v, ch)}</div> : null}
    </div>
  )

  const agentLine = (a: StudioView['agents'][number]) =>
    `${a.kind === 'claude-code' ? 'Claude Code' + (a.version ? ' ' + a.version : '') : a.kind === 'hermes' ? t('Hermes bot') : a.kind === 'codex' ? 'Codex' : t('MCP client')} · ${a.live ? t('changes reach it at once') : a.why}`
  const stateWord = (s: string) => (s === 'working' ? t('working') : s === 'waiting' ? t('has open changes') : s === 'idle' ? t('idle') : t('session ended'))

  return (
    <aside className="side" aria-label={t('Your changes and the room')}>
      <div className="side-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'changes'} className={tab === 'changes' ? 'on' : ''} onClick={() => pick('changes')}>
          {t('Your changes')}
          {open.length ? <span className={'count' + (ready ? ' on' : '')}>{open.length}</span> : null}
        </button>
        <button role="tab" aria-selected={tab === 'room'} className={tab === 'room' ? 'on' : ''} onClick={() => pick('room')}>
          {t('Room')}
          {live.some(a => a.state === 'working') ? <span className="live-dot" title={t('An agent is working')} /> : null}
        </button>
      </div>
      {tab === 'changes' ? (
        <div className="side-scroll" role="tabpanel">
          {open.length ? null : <div className="dim empty">{t('Nothing waiting. Hold a frame on the Stage, select a range on the Cut or the music, or use something on the shelf, and choose Add.')}</div>}
          {onHere.length ? <div className="group">{t('On this frame')}</div> : null}
          {onHere.map(card)}
          {onHere.length && rest(drafts).length ? <div className="group">{t('Elsewhere')}</div> : null}
          {rest(drafts).map(card)}
          {ready < drafts.length ? <div className="dim">{t('{n} still need a line on what to do.', { n: drafts.length - ready })}</div> : null}
          {rest(kept).length ? (
            <div className="group">
              <Ic n="lock" s={12} />
              {t('Pinned · agents keep these')}
            </div>
          ) : null}
          {rest(kept).map(card)}
          {rest(looks).length ? <div className="group">{t('Just looking · not sent')}</div> : null}
          {rest(looks).map(card)}
          {v.cuts.working?.file ? (
            filmNote === null ? (
              <button className="ghost film-note" onClick={() => setFilmNote('')}>
                <Ic n="plus" s={13} />
                {t('Add a note for the whole film')}
              </button>
            ) : (
              <div className="card ch k-change">
                <div className="where">{t('The whole film')}</div>
                <textarea
                  autoFocus
                  rows={2}
                  value={filmNote}
                  placeholder={t('What should change across the film? Enter adds it')}
                  onChange={e => setFilmNote(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), void addFilmNote())
                    if (e.key === 'Escape') setFilmNote(null)
                  }}
                  onBlur={() => void addFilmNote()}
                />
              </div>
            )
          ) : null}
        </div>
      ) : (
        <div className="side-scroll" role="tabpanel">
          {live.length ? (
            live.map(a => (
              <div className={`agent ${a.state}`} key={a.id}>
                <span className={`face ${a.state}`} style={{ ['--face' as string]: faceColor(a.name) }}>
                  {Array.from(a.name)[0]?.toUpperCase()}
                </span>
                <div className="grow">
                  <div className="row">
                    <b className="grow">{a.name}</b>
                    <span className={a.state === 'working' ? 'state blue' : 'state'}>{stateWord(a.state)}</span>
                  </div>
                  {a.status ? <div className="status">{a.status}</div> : null}
                  <div className="dim small">{agentLine(a)}</div>
                </div>
              </div>
            ))
          ) : (
            <div className="agent none">
              <div className="grow dim">{t('No agent is in this production yet.')}</div>
              <button onClick={onAgents}>{t('Bring in an agent')}</button>
            </div>
          )}
          {gone.length ? (
            <div className="ended">
              <span className="dim small">{t('Ended:')}</span>
              {gone.map(a => (
                <span key={a.id} className="chip" title={a.name}>
                  <span className="name">{a.name}</span>
                  <button className="x" title={t('forget')} aria-label={`${t('forget')} ${a.name}`} onClick={() => act({ op: 'forget-agent', agent: a.id })}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          <Section id="sent" title={t('Sent')} count={v.notes.length} empty={!v.notes.length}>
            {v.notes.length ? (
              v.notes.slice(0, 30).map(n => (
                <div className="card note row top" key={n.id}>
                  {n.frame ? (
                    <span className="crop">
                      <img src={studioFileUrl(v, n.frame) ?? ''} alt="" />
                    </span>
                  ) : null}
                  <div className="grow">
                    <div className="row">
                      <b>{n.id}</b>
                      <span className="dim grow">
                        {n.scene ?? ''} {n.t != null ? `${n.t.toFixed(2)} s` : ''}
                        {n.batch ? ` · ${n.batch}` : ''}
                      </span>
                      <span className={`st ${n.status}`}>{n.status === 'done' ? t('done') : n.status === 'opened' ? t('agent is on it') : t('sent')}</span>
                    </div>
                    <div className="text">{n.text}</div>
                    {n.reply ? (
                      <div className="reply">↳ {n.reply}</div>
                    ) : (
                      <div className="dim">
                        {n.delivery ?? ''}
                        {n.status !== 'done' && (!n.to || !live.some(a => a.id === n.to)) && live.length ? (
                          <select defaultValue="" onChange={e => act({ op: 'reassign', note: n.id, to: e.target.value })}>
                            <option value="" disabled>
                              {t('send to…')}
                            </option>
                            {live.map(a => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="dim empty">{t('Nothing sent yet.')}</div>
            )}
          </Section>

          <Section id="shelf" title={t('Shelf')} count={v.shelf.length} empty={!v.shelf.length}>
            {v.shelf.length ? (
              v.shelf.map(e => (
                <div className="card shelf row" key={e.id}>
                  {PICTURE.test(e.kind) ? <img src={studioFileUrl(v, e.file) ?? ''} alt="" /> : e.kind === 'mp4' ? <video src={studioFileUrl(v, e.file) ?? ''} muted /> : <span className="chip">{e.kind}</span>}
                  <div className="grow">
                    <b>{e.title}</b> <span className="dim">v{e.version}</span>
                    <div className="dim">
                      {e.by} · {ago(e.created)}
                      {e.note ? ` · ${e.note}` : ''}
                    </div>
                  </div>
                  <div className="col">
                    {e.approved ? (
                      <span className="st done">{t('approved')}</span>
                    ) : (
                      <button onClick={() => act({ op: 'approve-asset', id: e.id })}>{t('Approve')}</button>
                    )}
                    <button title={t('Add a change that uses this')} onClick={() => act({ op: 'change', where: 'shelf', asset: e.id, text: AUDIO.test(e.kind) ? t('Use this as the music instead') : t('Use this') })}>
                      {t('Use it…')}
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="dim empty">{t('Nothing published yet.')}</div>
            )}
          </Section>

          <Section id="activity" title={t('Activity')} empty={!v.log.length}>
            {v.log.length ? (
              <ol className="log">
                {v.log.slice(0, 30).map((l, i) => (
                  <li key={`${l.t}-${i}`}>
                    <time>{new Date(l.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
                    <span>{l.m}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="dim empty">{t('No activity yet.')}</div>
            )}
          </Section>
        </div>
      )}
      {drafts.length ? (
        <div className="send">
          {error ? <div className="stale">{error}</div> : null}
          {live.length > 1 ? (
            <label className="row to">
              <span className="dim">{t('To')}</span>
              <select value={to ?? ''} title={t('Who gets them')} onChange={e => onTo(e.target.value)}>
                {live.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {live.length ? (
            <button
              className="on send-all"
              disabled={!ready || !to}
              onClick={async () => {
                const r = await host().act(v.id, { op: 'submit', ids: null, to: to ?? null })
                setError(r.error ?? '')
              }}
            >
              {ready === 1 ? t('Send 1 change to {name}', { name: target?.name ?? '' }) : t('Send {n} changes to {name}', { n: ready, name: target?.name ?? '' })}
            </button>
          ) : (
            <button className="on send-all" onClick={onAgents}>
              {t('Bring in an agent')}
            </button>
          )}
        </div>
      ) : null}
    </aside>
  )
}
